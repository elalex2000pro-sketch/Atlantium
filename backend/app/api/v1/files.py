"""Endpoints de archivos: subida, listado, descarga y borrado.

Ademas de la subida en una sola peticion (archivos pequenos), existe la
subida por trozos en `/files/uploads` (archivos grandes, reanudable).
La lectura y borrado resuelven el backend por documento (`local` o `s3`),
manteniendo accesibles los objetos S3 incluso tras una reversion a `local`.
"""
from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, File, Form, HTTPException, UploadFile, status
from sqlalchemy import select

from app.api import storage
from app.api.deps import CurrentUser, DbSession
from app.core.config import settings
from app.core.text import normalize_filename
from app.models.course import Course
from app.models.document import Document
from app.models.shared_class import ClassMembership
from app.schemas.file import DocumentRead, StorageModuleUsage, StorageUsageRead
from app.services import class_service, object_lifecycle, quota_service, storage_service, upload_service
from app.services.realtime import notify

from app.models.workspace import visible

router = APIRouter(prefix="/files", tags=["files"])

@router.get("", response_model=list[DocumentRead])
async def list_files(
    current_user: CurrentUser,
    db: DbSession,
    course_id: uuid.UUID | None = None,
    class_id: uuid.UUID | None = None,
) -> list[Document]:
    """Lista los documentos del usuario (o los de una clase compartida)."""
    if class_id is not None:
        await _ensure_class_member(db, current_user.id, class_id)
        stmt = select(Document).where(Document.class_id == class_id)
    else:
        stmt = select(Document).where(
            Document.user_id == current_user.id,
            Document.class_id.is_(None),
        )
        if course_id is not None:
            stmt = stmt.where(Document.course_id == course_id)
    stmt = stmt.where(visible(Document, "file")).order_by(Document.created_at.desc())
    result = await db.execute(stmt)
    return list(result.scalars().all())


@router.get("/usage", response_model=StorageUsageRead)
async def storage_usage(current_user: CurrentUser, db: DbSession) -> StorageUsageRead:
    """Cuota efectiva y consumo de la cuenta autenticada (solo lectura)."""
    limits = quota_service.get_storage_limits()
    # Una sola sentencia: total y desglose proceden del mismo estado de la base de datos.
    snapshot, breakdown = await quota_service.get_usage_report(db, current_user.id)
    total = snapshot.user_total_bytes
    project_room = max(0, limits.max_project_bytes - snapshot.project_total_bytes)
    # El espacio global puede reducir lo que la cuenta puede usar de verdad.
    project_limits = total + project_room < limits.max_user_bytes
    limit = total + project_room if project_limits else limits.max_user_bytes
    return StorageUsageRead(
        used_bytes=snapshot.user_committed_bytes,
        reserved_bytes=snapshot.user_reserved_bytes,
        available_bytes=max(0, limit - total),
        limit_bytes=limit,
        max_file_bytes=limits.max_file_bytes,
        limiting_scope="project" if project_limits else "user",
        over_quota=total > limit,
        modules=StorageModuleUsage(
            documents_bytes=breakdown.documents_bytes,
            chat_bytes=breakdown.chat_bytes,
            classes_bytes=breakdown.classes_bytes,
        ),
    )


@router.post("", response_model=DocumentRead, status_code=status.HTTP_201_CREATED)
async def upload_file(
    current_user: CurrentUser,
    db: DbSession,
    file: Annotated[UploadFile, File()],
    course_id: Annotated[uuid.UUID | None, Form()] = None,
) -> Document:
    """Sube un archivo en una sola peticion mediante streaming y control de cuota."""
    user_id = current_user.id
    if course_id is not None:
        await _ensure_owned_course(db, user_id, course_id)

    original = normalize_filename(file.filename or "archivo")
    extension = original.rsplit(".", 1)[-1].lower() if "." in original else ""
    if extension not in settings.allowed_extensions:
        await file.close()
        allowed = ", ".join(sorted(settings.allowed_extensions))
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Extension no permitida. Permitidas: {allowed}",
        )

    document_id = uuid.uuid4()
    key = upload_service.build_storage_path(user_id, course_id, None, document_id, extension)
    content_type = file.content_type or "application/octet-stream"
    async with storage.store_upload(
        db, user_id, key, file, content_type=content_type, size=await storage.upload_size(file)
    ) as stored:
        document = Document(
            id=document_id,
            user_id=user_id,
            course_id=course_id,
            filename=original,
            content_type=content_type,
            size_bytes=stored.size_bytes,
            storage_path=stored.key,
            storage_backend=stored.backend,
            storage_bucket=stored.bucket,
            storage_key=stored.key,
            etag=stored.etag,
        )
        db.add(document)
        await db.flush()

    await db.refresh(document)
    notify(user_id, "files", {"action": "created", "id": str(document.id)})
    return document


@router.get("/{document_id}/download")
async def download_file(
    document_id: uuid.UUID, current_user: CurrentUser, db: DbSession
):
    """Descarga un documento propio o compartido en una clase a la que perteneces."""
    document = await _get_readable_document(db, current_user.id, document_id)
    return await storage.download(
        storage_service.document_location(document),
        filename=normalize_filename(document.filename),
        media_type=document.content_type or "application/octet-stream",
        missing="El archivo no existe en el almacenamiento",
        fallback="archivo" if document.storage_backend == "s3" else None,
    )


@router.delete("/{document_id}", status_code=status.HTTP_204_NO_CONTENT, response_model=None)
async def delete_file(
    document_id: uuid.UUID, current_user: CurrentUser, db: DbSession
) -> None:
    """Borra un documento: autor o gestor del aula."""
    document = await _get_readable_document(db, current_user.id, document_id)
    if document.user_id != current_user.id:
        can_manage = (
            document.class_id is not None
            and await _can_manage_documents(db, current_user.id, document.class_id)
        )
        if not can_manage:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Solo autor o gestor del aula pueden borrarlo",
            )

    owner_id = document.user_id
    class_id = document.class_id
    await db.delete(document)
    await db.commit()
    await object_lifecycle.retry_cleanup(db)

    notify(owner_id, "files", {"action": "deleted", "id": str(document_id)})
    if current_user.id != owner_id:
        notify(current_user.id, "files", {"action": "deleted", "id": str(document_id)})
    if class_id is not None:
        await class_service.notify_class(db, class_id, "file", id=str(document_id))


# --------------------------------------------------------------------------- #
# Helpers
# --------------------------------------------------------------------------- #
async def _ensure_owned_course(
    db: DbSession, user_id: uuid.UUID, course_id: uuid.UUID
) -> None:
    result = await db.execute(
        select(Course.id).where(Course.id == course_id, Course.user_id == user_id)
    )
    if result.scalar_one_or_none() is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Asignatura no encontrada"
        )


async def _ensure_class_member(
    db: DbSession, user_id: uuid.UUID, class_id: uuid.UUID
) -> None:
    result = await db.execute(
        select(ClassMembership.id).where(
            ClassMembership.class_id == class_id,
            ClassMembership.user_id == user_id,
        )
    )
    if result.scalar_one_or_none() is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="No eres miembro de esta clase",
        )


async def _can_manage_documents(
    db: DbSession, user_id: uuid.UUID, class_id: uuid.UUID
) -> bool:
    membership = await db.scalar(select(ClassMembership).where(
        ClassMembership.class_id == class_id, ClassMembership.user_id == user_id
    ))
    return membership is not None and membership.allows("documents")


async def _get_readable_document(
    db: DbSession, user_id: uuid.UUID, document_id: uuid.UUID
) -> Document:
    """Devuelve el documento si es del usuario o si es miembro de su clase."""
    result = await db.execute(select(Document).where(Document.id == document_id, visible(Document, "file")))
    document = result.scalar_one_or_none()
    if document is not None:
        if document.class_id is None and document.user_id == user_id:
            return document
        if document.class_id is not None:
            membership = await db.execute(
                select(ClassMembership.id).where(
                    ClassMembership.class_id == document.class_id,
                    ClassMembership.user_id == user_id,
                )
            )
            if membership.scalar_one_or_none() is not None:
                return document
    raise HTTPException(
        status_code=status.HTTP_404_NOT_FOUND, detail="Archivo no encontrado"
    )
