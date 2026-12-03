"""Subidas por trozos: crear sesion, enviar trozos, completar y abortar.

Soporta tanto almacenamiento local (`.part`) como Neon Object Storage S3
mediante sesiones multipart persistentes en PostgreSQL, reanudacion,
idempotencia y cuotas configurables.
"""
from __future__ import annotations

import uuid

from fastapi import APIRouter, Header, HTTPException, Request, status
from sqlalchemy import select

from app.api.deps import CurrentUser, DbSession
from app.core.config import settings
from app.core.logging import get_logger
from app.core.text import normalize_filename
from app.models.course import Course
from app.models.document import Document
from app.models.shared_class import ClassMembership
from app.models.upload_session import UploadSession
from app.schemas.file import DocumentRead
from app.schemas.upload import ChunkRead, UploadCreate, UploadRead
from app.services import class_service, quota_service, upload_service
from app.services.realtime import notify
from app.services.storage_service import (
    StorageBackendUnavailableError,
    StorageError,
    StorageNotFoundError,
    StorageSizeLimitError,
)

logger = get_logger(__name__)

router = APIRouter(prefix="/files/uploads", tags=["files"])


@router.post("", response_model=UploadRead, status_code=status.HTTP_201_CREATED)
async def create_upload(
    payload: UploadCreate,
    current_user: CurrentUser,
    db: DbSession,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
) -> UploadSession:
    """Crea una sesion de subida (o devuelve la existente si Idempotency-Key coincide)."""
    await upload_service.purge_stale_sessions(db)

    original = normalize_filename(payload.filename)
    extension = original.rsplit(".", 1)[-1].lower() if "." in original else ""
    if extension not in settings.allowed_extensions:
        allowed = ", ".join(sorted(settings.allowed_extensions))
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Extension no permitida. Permitidas: {allowed}",
        )

    if payload.course_id is not None:
        course = await db.execute(
            select(Course.id).where(
                Course.id == payload.course_id, Course.user_id == current_user.id
            )
        )
        if course.scalar_one_or_none() is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Asignatura no encontrada"
            )

    if payload.class_id is not None:
        membership = await db.execute(
            select(ClassMembership.id).where(
                ClassMembership.class_id == payload.class_id,
                ClassMembership.user_id == current_user.id,
            )
        )
        if membership.scalar_one_or_none() is None:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="No eres miembro de esta clase",
            )

    try:
        return await upload_service.create_upload_session(
            db,
            user_id=current_user.id,
            filename=original,
            size_bytes=payload.size_bytes,
            content_type=payload.content_type or "application/octet-stream",
            course_id=payload.course_id,
            class_id=payload.class_id,
            idempotency_key=idempotency_key,
        )
    except quota_service.QuotaExceededError as exc:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=exc.detail,
        ) from exc
    except upload_service.IdempotencyConflictError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc
    except StorageBackendUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc
    except StorageError as exc:
        logger.error("No se pudo iniciar la sesion de subida: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="No se pudo iniciar la subida",
        ) from exc


@router.get("/{upload_id}", response_model=UploadRead)
async def upload_status(
    upload_id: uuid.UUID, current_user: CurrentUser, db: DbSession
) -> UploadSession:
    """Estado actual de una subida (para reanudarla desde el ultimo trozo)."""
    session = await _get_own_session(db, current_user.id, upload_id)
    try:
        return await upload_service.reconcile_upload_session(db, session)
    except upload_service.UploadStateError as exc:
        raise HTTPException(404, "Subida no encontrada") from exc
    except StorageBackendUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc


@router.put("/{upload_id}/chunk", response_model=ChunkRead)
async def upload_chunk(
    upload_id: uuid.UUID,
    request: Request,
    index: int,
    current_user: CurrentUser,
    db: DbSession,
) -> ChunkRead:
    """Recibe un trozo del archivo por streaming y lo persiste sin bloquear."""
    session = await _get_own_session(db, current_user.id, upload_id)
    try:
        updated = await upload_service.append_local_or_s3_chunk(
            db,
            session,
            index=index,
            data=request.stream(),
        )
    except upload_service.UploadStateError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc
    except upload_service.ChunkOrderError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "message": "Indice de trozo fuera de orden",
                "expected_index": exc.expected_index,
                "received_bytes": exc.received_bytes,
            },
        ) from exc
    except upload_service.IncompleteChunkError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={
                "message": "Trozo incompleto; reintenta el mismo indice",
                "expected_bytes": exc.expected_bytes,
                "received_bytes": exc.received_bytes,
            },
        ) from exc
    except StorageSizeLimitError as exc:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="El trozo supera el tamano permitido",
        ) from exc
    except StorageBackendUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc
    except (OSError, StorageError) as exc:
        logger.error("No se pudo escribir el trozo de %s: %s", upload_id, exc)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="No se pudo escribir el archivo",
        ) from exc

    return ChunkRead(
        received_bytes=updated.received_bytes,
        next_index=index + 1,
        chunk_size=updated.chunk_size,
    )


@router.post(
    "/{upload_id}/complete",
    response_model=DocumentRead,
    status_code=status.HTTP_201_CREATED,
)
async def complete_upload(
    upload_id: uuid.UUID, current_user: CurrentUser, db: DbSession
) -> Document:
    """Cierra la subida de forma idempotente y crea el Document definitivo."""
    session = await _get_own_session(db, current_user.id, upload_id)
    try:
        document, newly_created = await upload_service.complete_upload_session(db, session)
    except upload_service.IncompleteUploadError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "message": "Faltan trozos por subir",
                "received_bytes": exc.received_bytes,
                "size_bytes": exc.size_bytes,
            },
        ) from exc
    except upload_service.UploadPermissionError as exc:
        raise HTTPException(403, str(exc)) from exc
    except upload_service.UploadStateError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc
    except StorageNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="La subida no tiene datos en el almacenamiento",
        ) from exc
    except StorageBackendUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc
    except (OSError, StorageError) as exc:
        logger.error("No se pudo finalizar la subida %s: %s", upload_id, exc)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="No se pudo finalizar la subida",
        ) from exc

    if newly_created:
        logger.info(
            "Subida completada: %s (%d bytes, %s) para %s",
            document.filename,
            document.size_bytes,
            document.storage_backend,
            current_user.email,
        )
        notify(current_user.id, "files", {"action": "created", "id": str(document.id)})
        if session.class_id is not None:
            await class_service.notify_class(
                db, session.class_id, "file", id=str(document.id)
            )
    return document


@router.delete("/{upload_id}", status_code=status.HTTP_204_NO_CONTENT, response_model=None)
async def abort_upload(
    upload_id: uuid.UUID, current_user: CurrentUser, db: DbSession
) -> None:
    """Cancela una subida, borra los datos temporales y libera la reserva."""
    session = await _get_own_session(db, current_user.id, upload_id)
    await upload_service.abort_upload_session(db, session)


async def _get_own_session(
    db: DbSession, user_id: uuid.UUID, upload_id: uuid.UUID
) -> UploadSession:
    result = await db.execute(
        select(UploadSession).where(
            UploadSession.id == upload_id, UploadSession.user_id == user_id
        )
    )
    session = result.scalar_one_or_none()
    if session is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Subida no encontrada"
        )
    return session
