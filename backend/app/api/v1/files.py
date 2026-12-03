"""Endpoints de archivos: subida, listado, descarga y borrado.

Ademas de la subida en una sola peticion (archivos pequenos), existe la
subida por trozos en `/files/uploads` (archivos grandes, reanudable).
La lectura y borrado resuelven el backend por documento (`local` o `s3`),
manteniendo accesibles los objetos S3 incluso tras una reversion a `local`.
"""
from __future__ import annotations

import uuid
from collections.abc import AsyncIterator
from typing import Annotated
from urllib.parse import quote

from fastapi import APIRouter, File, Form, HTTPException, UploadFile, status
from fastapi.responses import FileResponse, StreamingResponse
from sqlalchemy import select

from app.api.deps import CurrentUser, DbSession
from app.core.config import settings
from app.core.logging import get_logger
from app.core.text import normalize_filename
from app.models.course import Course
from app.models.document import Document
from app.models.shared_class import ClassMembership, SharedClass
from app.schemas.file import DocumentRead
from app.services import class_service, quota_service, storage_service, upload_service
from app.services.realtime import notify
from app.services.storage_service import (
    LocalStorageBackend,
    StorageBackendUnavailableError,
    StorageError,
    StorageNotFoundError,
    StorageSizeLimitError,
)

logger = get_logger(__name__)

router = APIRouter(prefix="/files", tags=["files"])

_CHUNK_SIZE = 1024 * 1024  # 1 MB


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
    stmt = stmt.order_by(Document.created_at.desc())
    result = await db.execute(stmt)
    return list(result.scalars().all())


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

    try:
        backend = storage_service.get_storage_backend()
    except StorageBackendUnavailableError as exc:
        await file.close()
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)
        ) from exc

    limits = quota_service.get_storage_limits()
    if file.size is not None:
        try:
            await quota_service.ensure_quota_available(
                db, user_id, file.size, limits=limits
            )
        except quota_service.QuotaExceededError as exc:
            await file.close()
            raise HTTPException(
                status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                detail=exc.detail,
            ) from exc

    document_id = uuid.uuid4()
    storage_key = upload_service.build_storage_path(
        user_id, course_id, None, document_id, extension
    )
    content_type = file.content_type or "application/octet-stream"

    async def _upload_chunks() -> AsyncIterator[bytes]:
        while chunk := await file.read(_CHUNK_SIZE):
            yield chunk

    try:
        stored = await backend.write_stream(
            storage_key,
            _upload_chunks(),
            content_type=content_type,
            max_bytes=limits.max_file_bytes,
        )
    except StorageSizeLimitError as exc:
        max_mb = max(1, limits.max_file_bytes // (1024 * 1024))
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=f"El archivo supera el limite de {max_mb} MB",
        ) from exc
    except (OSError, StorageError) as exc:
        logger.error("No se pudo guardar el archivo: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="No se pudo guardar el archivo",
        ) from exc
    finally:
        await file.close()

    committed = False
    try:
        async with quota_service.quota_lock(db, user_id):
            await quota_service.ensure_quota_available(
                db, user_id, stored.size_bytes, limits=limits
            )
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
            await db.commit()
            committed = True
    except quota_service.QuotaExceededError as exc:
        await db.rollback()
        await _cleanup_object_quietly(backend, stored.key)
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=exc.detail,
        ) from exc
    except Exception:
        if not committed:
            await db.rollback()
            await _cleanup_object_quietly(backend, stored.key)
        raise

    await db.refresh(document)
    notify(user_id, "files", {"action": "created", "id": str(document.id)})
    return document


@router.get("/{document_id}/download")
async def download_file(
    document_id: uuid.UUID, current_user: CurrentUser, db: DbSession
):
    """Descarga un documento propio o compartido en una clase a la que perteneces."""
    document = await _get_readable_document(db, current_user.id, document_id)
    safe_name = normalize_filename(document.filename)
    media_type = document.content_type or "application/octet-stream"

    try:
        backend = storage_service.resolve_backend_for_document(document)
    except StorageBackendUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc

    loc = storage_service.document_location(document)
    if isinstance(backend, LocalStorageBackend):
        abs_path = backend.resolve_path(loc.key)
        if not abs_path.is_file():
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="El archivo no existe en el almacenamiento",
            )
        return FileResponse(
            abs_path,
            filename=safe_name,
            media_type=media_type,
        )

    try:
        meta = await backend.head(loc.key)
    except StorageError as exc:
        logger.error("Error al consultar objeto S3 %s: %s", loc.key, exc)
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="No se pudo leer el archivo del almacenamiento remoto",
        ) from exc
    if meta is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="El archivo no existe en el almacenamiento",
        )

    async def _stream_s3() -> AsyncIterator[bytes]:
        try:
            async for chunk in backend.open_stream(loc.key, chunk_size=_CHUNK_SIZE):
                yield chunk
        except StorageNotFoundError:
            return

    headers = {
        "Content-Disposition": (
            f'attachment; filename="archivo"; filename*=UTF-8\'\'{quote(safe_name)}'
        ),
        "Content-Length": str(meta.size_bytes),
    }
    return StreamingResponse(
        _stream_s3(),
        media_type=media_type,
        headers=headers,
    )


@router.delete("/{document_id}", status_code=status.HTTP_204_NO_CONTENT, response_model=None)
async def delete_file(
    document_id: uuid.UUID, current_user: CurrentUser, db: DbSession
) -> None:
    """Borra un documento: quien lo subio o el propietario de la clase."""
    document = await _get_readable_document(db, current_user.id, document_id)
    if document.user_id != current_user.id:
        is_owner = (
            document.class_id is not None
            and await _is_class_owner(db, current_user.id, document.class_id)
        )
        if not is_owner:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Solo quien lo subio o el propietario de la clase pueden borrarlo",
            )

    loc = storage_service.document_location(document)
    try:
        backend = storage_service.resolve_backend_for_document(document)
    except StorageBackendUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc

    owner_id = document.user_id
    class_id = document.class_id
    await db.delete(document)
    await db.commit()
    await _cleanup_object_quietly(backend, loc.key)

    notify(owner_id, "files", {"action": "deleted", "id": str(document_id)})
    if current_user.id != owner_id:
        notify(current_user.id, "files", {"action": "deleted", "id": str(document_id)})
    if class_id is not None:
        await class_service.notify_class(db, class_id, "file", id=str(document_id))


# --------------------------------------------------------------------------- #
# Helpers
# --------------------------------------------------------------------------- #
async def _cleanup_object_quietly(backend: storage_service.StorageBackend, key: str) -> None:
    try:
        await backend.delete(key)
    except Exception as exc:  # noqa: BLE001 - best effort tras commit o fallo
        logger.warning("No se pudo borrar objeto %s (%s): %s", key, backend.name, exc)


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


async def _is_class_owner(
    db: DbSession, user_id: uuid.UUID, class_id: uuid.UUID
) -> bool:
    result = await db.execute(
        select(SharedClass.id).where(
            SharedClass.id == class_id, SharedClass.owner_id == user_id
        )
    )
    return result.scalar_one_or_none() is not None


async def _get_readable_document(
    db: DbSession, user_id: uuid.UUID, document_id: uuid.UUID
) -> Document:
    """Devuelve el documento si es del usuario o si es miembro de su clase."""
    result = await db.execute(select(Document).where(Document.id == document_id))
    document = result.scalar_one_or_none()
    if document is not None:
        if document.user_id == user_id:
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
