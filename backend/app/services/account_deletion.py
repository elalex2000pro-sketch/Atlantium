"""Reutilización segura del borrado definitivo de cuenta y sus archivos."""
from __future__ import annotations

import uuid
from dataclasses import dataclass

from sqlalchemy import delete, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.logging import get_logger
from app.models.chat import ChatConversation, ChatMessage
from app.models.classwork import ClassAssignment, ClassAssignmentCompletion, ClassWorkFile
from app.models.document import Document
from app.models.shared_class import ClassMembership, SharedClass
from app.models.upload_session import UploadSession
from app.models.user import User
from app.services import object_lifecycle, storage_service
from app.services.realtime import manager

logger = get_logger(__name__)


@dataclass(frozen=True, slots=True)
class StorageCleanupTarget:
    backend: str
    bucket: str | None
    key: str
    multipart_id: str | None = None
    incomplete: bool = False


async def transfer_or_collect_owned_classes(
    db: AsyncSession, user_id: uuid.UUID
) -> list[uuid.UUID]:
    """Transfiere la propiedad de clases compartidas al miembro más antiguo o marca las exclusivas."""
    owned_classes = (
        await db.execute(
            select(SharedClass)
            .where(SharedClass.owner_id == user_id)
            .order_by(SharedClass.created_at.asc(), SharedClass.id.asc())
        )
    ).scalars().all()

    sole_owned_class_ids: list[uuid.UUID] = []
    for shared_class in owned_classes:
        next_owner = (
            await db.execute(
                select(ClassMembership)
                .where(
                    ClassMembership.class_id == shared_class.id,
                    ClassMembership.user_id != user_id,
                )
                .order_by(ClassMembership.created_at.asc(), ClassMembership.id.asc())
                .limit(1)
            )
        ).scalar_one_or_none()
        if next_owner is not None:
            shared_class.owner_id = next_owner.user_id
            next_owner.role = "owner"
        else:
            sole_owned_class_ids.append(shared_class.id)
    return sole_owned_class_ids


async def collect_user_storage_targets(
    db: AsyncSession,
    user_id: uuid.UUID,
    sole_owned_class_ids: list[uuid.UUID],
) -> list[StorageCleanupTarget]:
    """Recolecta rutas de almacenamiento de los registros que desaparecerán con la cuenta."""
    targets: set[StorageCleanupTarget] = set()

    def _add_target(
        backend: str | None,
        bucket: str | None,
        raw_key: str | None,
        *,
        multipart_id: str | None = None,
        incomplete: bool = False,
    ) -> None:
        if not raw_key:
            return
        try:
            normalized = storage_service.normalize_storage_key(raw_key)
        except storage_service.StorageValidationError:
            return
        targets.add(
            StorageCleanupTarget(
                backend=(backend or "local").strip().lower(),
                bucket=bucket,
                key=normalized,
                multipart_id=multipart_id,
                incomplete=incomplete,
            )
        )

    doc_condition = Document.user_id == user_id
    if sole_owned_class_ids:
        doc_condition = or_(doc_condition, Document.class_id.in_(sole_owned_class_ids))
    doc_rows = (
        await db.execute(
            select(
                Document.storage_backend,
                Document.storage_bucket,
                Document.storage_key,
                Document.storage_path,
            ).where(doc_condition)
        )
    ).all()
    for backend, bucket, storage_key, storage_path in doc_rows:
        _add_target(backend, bucket, storage_key or storage_path)

    assignment_condition = ClassAssignment.created_by == user_id
    if sole_owned_class_ids:
        assignment_condition = or_(
            assignment_condition, ClassAssignment.class_id.in_(sole_owned_class_ids)
        )
    deleted_assignments = select(ClassAssignment.id).where(assignment_condition)
    classwork_rows = (
        await db.execute(
            select(
                ClassWorkFile.storage_backend,
                ClassWorkFile.storage_bucket,
                ClassWorkFile.storage_path,
            )
            .join(
                ClassAssignmentCompletion,
                ClassWorkFile.work_id == ClassAssignmentCompletion.id,
            )
            .where(
                or_(
                    ClassAssignmentCompletion.user_id == user_id,
                    ClassAssignmentCompletion.assignment_id.in_(deleted_assignments),
                )
            )
        )
    ).all()
    for backend, bucket, storage_path in classwork_rows:
        _add_target(backend, bucket, storage_path)

    chat_rows = (
        await db.execute(
            select(
                ChatMessage.storage_backend,
                ChatMessage.storage_bucket,
                ChatMessage.attachment_path,
            ).where(
                ChatMessage.sender_id == user_id,
                ChatMessage.attachment_path.is_not(None),
            )
        )
    ).all()
    for backend, bucket, attachment_path in chat_rows:
        _add_target(backend, bucket, attachment_path)

    upload_rows = (
        await db.execute(
            select(
                UploadSession.storage_backend,
                UploadSession.storage_bucket,
                UploadSession.storage_key,
                UploadSession.storage_path,
                UploadSession.multipart_upload_id,
                UploadSession.status,
            ).where(UploadSession.user_id == user_id)
        )
    ).all()
    for backend, bucket, storage_key, storage_path, multipart_id, upload_status in upload_rows:
        _add_target(
            backend,
            bucket,
            storage_key or storage_path,
            multipart_id=multipart_id,
            incomplete=upload_status != "completed",
        )

    return list(targets)


async def cleanup_deleted_storage_targets(
    db: AsyncSession, targets: list[StorageCleanupTarget]
) -> None:
    """Elimina de forma best-effort los objetos físicos no referenciados tras el commit."""
    await object_lifecycle.retry_cleanup(db)
    for target in targets:
        try:
            backend = storage_service.get_storage_backend(target.backend, bucket=target.bucket)
            location = storage_service.StorageLocation(
                backend.name,
                target.key,
                getattr(backend, "bucket", None),
            )
            if await object_lifecycle._is_referenced(db, location):
                continue
            if target.incomplete and (location.backend == "local" or target.multipart_id):
                await backend.abort_multipart_upload(
                    location.key, target.multipart_id or "local"
                )
            await backend.delete(location.key)
        except (OSError, storage_service.StorageError):
            logger.warning("Limpieza best-effort de objeto omitida tras borrado de cuenta")


async def delete_user_account_by_id(
    db: AsyncSession,
    user: User,
    *,
    commit: bool = True,
) -> tuple[uuid.UUID, int, list[StorageCleanupTarget]]:
    """Prepara, elimina la cuenta y limpia sus objetos físicos y WebSockets."""
    user_id = user.id
    next_token_version = int(user.token_version or 0) + 1
    sole_owned_class_ids = await transfer_or_collect_owned_classes(db, user_id)
    storage_targets = await collect_user_storage_targets(db, user_id, sole_owned_class_ids)

    await db.flush()
    await db.execute(
        update(ChatConversation)
        .where(ChatConversation.owner_id == user_id)
        .values(owner_id=None)
    )
    if sole_owned_class_ids:
        await db.execute(
            delete(SharedClass).where(SharedClass.id.in_(sole_owned_class_ids))
        )
    await db.execute(delete(User).where(User.id == user_id))
    if commit:
        await db.commit()
        manager.revoke_older(user_id, next_token_version)
        await cleanup_deleted_storage_targets(db, storage_targets)
    return user_id, next_token_version, storage_targets
