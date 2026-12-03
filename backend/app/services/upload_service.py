"""Gestion de subidas por trozos: sesiones, cuotas, multipart S3/local y limpieza."""
from __future__ import annotations

import os
import uuid
from collections.abc import AsyncIterator
from datetime import UTC, datetime, timedelta

from sqlalchemy import delete, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.logging import get_logger
from app.core.text import normalize_filename
from app.db.base import utcnow
from app.models.document import Document
from app.models.upload_session import UploadSession
from app.services import quota_service, storage_service
from app.services.storage_service import (
    S3_MIN_PART_BYTES,
    StorageError,
    StorageNotFoundError,
    StorageSizeLimitError,
    UploadedPartInfo,
    normalize_storage_key,
)

logger = get_logger(__name__)


class UploadError(Exception):
    """Error base de subidas por trozos."""


class IdempotencyConflictError(UploadError):
    """La clave de idempotencia ya se uso con parametros distintos."""


class UploadStateError(UploadError):
    """Estado de sesion invalido para la operacion solicitada."""


class ChunkOrderError(UploadError):
    """Trozo fuera de secuencia."""

    def __init__(self, expected_index: int, received_bytes: int) -> None:
        super().__init__("Indice de trozo fuera de orden")
        self.expected_index = expected_index
        self.received_bytes = received_bytes


class IncompleteChunkError(UploadError):
    """El trozo recibido no coincide con el tamano esperado."""

    def __init__(self, expected_bytes: int, received_bytes: int) -> None:
        super().__init__("Trozo incompleto; reintenta el mismo indice")
        self.expected_bytes = expected_bytes
        self.received_bytes = received_bytes


class IncompleteUploadError(UploadError):
    """Faltan trozos antes de completar la subida."""

    def __init__(self, received_bytes: int, size_bytes: int) -> None:
        super().__init__("Faltan trozos por subir")
        self.received_bytes = received_bytes
        self.size_bytes = size_bytes


def max_upload_bytes(backend_name: str | None = None) -> int:
    """Limite por archivo (bytes) efectivo segun el backend de almacenamiento."""
    return quota_service.get_storage_limits_for_backend(backend_name).max_file_bytes


def chunk_size_bytes() -> int:
    """Tamano de cada trozo de subida (bytes)."""
    return settings.upload_chunk_mb * 1024 * 1024


def chunk_size_bytes_for_backend(backend_name: str) -> int:
    """Tamano de trozo respetando el minimo S3 de 5 MiB por parte no final."""
    base = chunk_size_bytes()
    if backend_name == "s3":
        return max(base, S3_MIN_PART_BYTES)
    return base


def part_path(session: UploadSession) -> str:
    """Ruta absoluta del fichero temporal (.part) de una sesion local."""
    return os.path.join(settings.files_dir, session.storage_path + ".part")


def final_path(session: UploadSession) -> str:
    """Ruta absoluta final del archivo de una sesion local."""
    return os.path.join(settings.files_dir, session.storage_path)


def build_storage_path(
    user_id: uuid.UUID,
    course_id: uuid.UUID | None,
    class_id: uuid.UUID | None,
    document_id: uuid.UUID,
    extension: str,
) -> str:
    """Clave relativa POSIX de almacenamiento (compatible con disco local y S3)."""
    if class_id is not None:
        folder = f"class-{class_id}"
    elif course_id is not None:
        folder = str(course_id)
    else:
        folder = "general"
    stored_name = f"{document_id}.{extension}" if extension else str(document_id)
    return normalize_storage_key(f"{user_id}/{folder}/{stored_name}")


def remove_file_quietly(path: str) -> None:
    """Borra un fichero sin fallar si ya no existe."""
    try:
        if os.path.exists(path):
            os.remove(path)
    except OSError as exc:  # pragma: no cover - best effort
        logger.warning("No se pudo borrar %s: %s", path, exc)


def _normalize_idempotency_key(raw: str | None) -> str | None:
    if raw is None:
        return None
    cleaned = raw.strip()
    if not cleaned:
        return None
    return cleaned[:128]


def _as_utc(dt: datetime) -> datetime:
    return dt.replace(tzinfo=UTC) if dt.tzinfo is None else dt


def _is_expired(session: UploadSession, now: datetime | None = None) -> bool:
    if session.expires_at is None:
        return False
    return _as_utc(session.expires_at) <= (now or utcnow())


async def _expire_session(db: AsyncSession, session: UploadSession) -> None:
    """Marca una sesion caducada, limpia partes temporales y libera su reserva."""
    try:
        old_backend = storage_service.resolve_backend_for_session(session)
        old_loc = storage_service.session_location(session)
        await old_backend.abort_multipart_upload(
            old_loc.key, session.multipart_upload_id or "local"
        )
    except StorageError as exc:
        logger.warning("No se pudo limpiar sesion caducada %s: %s", session.id, exc)
    session.status = "expired"
    session.reserved_bytes = 0
    session.idempotency_key = None
    await db.commit()


async def create_upload_session(
    db: AsyncSession,
    *,
    user_id: uuid.UUID,
    filename: str,
    size_bytes: int,
    content_type: str = "application/octet-stream",
    course_id: uuid.UUID | None = None,
    class_id: uuid.UUID | None = None,
    idempotency_key: str | None = None,
    limits: quota_service.StorageLimits | None = None,
) -> UploadSession:
    """Crea (o recupera por idempotencia) una sesion reservando su cuota."""
    clean_name = normalize_filename(filename)
    extension = clean_name.rsplit(".", 1)[-1].lower() if "." in clean_name else ""
    idem_key = _normalize_idempotency_key(idempotency_key)

    async with quota_service.quota_lock(db, user_id):
        if idem_key is not None:
            existing = (
                await db.execute(
                    select(UploadSession).where(
                        UploadSession.user_id == user_id,
                        UploadSession.idempotency_key == idem_key,
                    )
                )
            ).scalar_one_or_none()
            if existing is not None:
                is_expired_pending = (
                    existing.status == "pending" and _is_expired(existing)
                )
                if not is_expired_pending and existing.status in (
                    "pending",
                    "completing",
                    "completed",
                ):
                    if (
                        existing.filename != clean_name
                        or existing.size_bytes != size_bytes
                        or existing.course_id != course_id
                        or existing.class_id != class_id
                    ):
                        raise IdempotencyConflictError(
                            "La clave de idempotencia ya se utilizo para otro archivo"
                        )
                    return existing
                # Si la sesion previa caduco o fue abortada, se limpia y libera la clave
                if is_expired_pending:
                    try:
                        old_backend = storage_service.resolve_backend_for_session(existing)
                        old_loc = storage_service.session_location(existing)
                        await old_backend.abort_multipart_upload(
                            old_loc.key, existing.multipart_upload_id or "local"
                        )
                    except StorageError:
                        pass
                    existing.status = "expired"
                    existing.reserved_bytes = 0
                existing.idempotency_key = None
                await db.flush()

        effective_limits = limits or quota_service.get_storage_limits()
        await quota_service.ensure_quota_available(
            db, user_id, size_bytes, limits=effective_limits
        )

        backend = storage_service.get_storage_backend()
        document_id = uuid.uuid4()
        storage_key = build_storage_path(
            user_id, course_id, class_id, document_id, extension
        )
        ctype = content_type or "application/octet-stream"
        chunk_bytes = chunk_size_bytes_for_backend(backend.name)

        multipart_upload_id: str | None = None
        if backend.name == "s3":
            multipart_upload_id = await backend.create_multipart_upload(
                storage_key, content_type=ctype
            )

        now = utcnow()
        session = UploadSession(
            user_id=user_id,
            course_id=course_id,
            class_id=class_id,
            filename=clean_name,
            content_type=ctype,
            size_bytes=size_bytes,
            received_bytes=0,
            chunk_size=chunk_bytes,
            status="pending",
            storage_path=storage_key,
            storage_backend=backend.name,
            storage_bucket=getattr(backend, "bucket", None),
            storage_key=storage_key,
            multipart_upload_id=multipart_upload_id,
            uploaded_parts=[],
            reserved_bytes=size_bytes,
            idempotency_key=idem_key,
            expires_at=now + timedelta(hours=settings.upload_session_ttl_hours),
        )
        db.add(session)
        try:
            await db.commit()
        except IntegrityError as exc:
            await db.rollback()
            if multipart_upload_id is not None:
                try:
                    await backend.abort_multipart_upload(storage_key, multipart_upload_id)
                except Exception:  # noqa: BLE001
                    pass
            if idem_key is not None:
                winner = (
                    await db.execute(
                        select(UploadSession).where(
                            UploadSession.user_id == user_id,
                            UploadSession.idempotency_key == idem_key,
                        )
                    )
                ).scalar_one_or_none()
                if winner is not None and winner.status in (
                    "pending",
                    "completing",
                    "completed",
                ):
                    if (
                        winner.filename != clean_name
                        or winner.size_bytes != size_bytes
                        or winner.course_id != course_id
                        or winner.class_id != class_id
                    ):
                        raise IdempotencyConflictError(
                            "La clave de idempotencia ya se utilizo para otro archivo"
                        ) from exc
                    return winner
            raise
        except BaseException:
            await db.rollback()
            if multipart_upload_id is not None:
                try:
                    await backend.abort_multipart_upload(storage_key, multipart_upload_id)
                except Exception:  # noqa: BLE001
                    pass
            raise

        await db.refresh(session)
        return session


async def append_local_or_s3_chunk(
    db: AsyncSession,
    session: UploadSession,
    *,
    index: int,
    data: bytes | AsyncIterator[bytes],
    max_file_bytes: int | None = None,
) -> UploadSession:
    """Recibe un trozo secuencial, lo persiste en local o S3 y actualiza sesion."""
    if session.status != "pending":
        raise UploadStateError("La subida ya no esta activa")
    if _is_expired(session):
        await _expire_session(db, session)
        raise UploadStateError("La subida ha caducado")

    chunk_size = session.chunk_size
    expected_offset = session.received_bytes
    expected_index = expected_offset // chunk_size
    if index != expected_index:
        raise ChunkOrderError(expected_index, expected_offset)

    expected_len = min(chunk_size, session.size_bytes - expected_offset)
    file_limit = (
        max_file_bytes
        if max_file_bytes is not None
        else max_upload_bytes(backend_name=session.storage_backend)
    )
    if expected_offset + expected_len > file_limit:
        raise StorageSizeLimitError("El archivo supera el limite permitido")

    backend = storage_service.resolve_backend_for_session(session)
    loc = storage_service.session_location(session)

    upload_id = session.multipart_upload_id
    if backend.name == "s3" and not upload_id:
        raise UploadStateError("La sesion S3 carece de multipart_upload_id")

    part_info = await backend.upload_part(
        loc.key,
        upload_id or "local",
        index + 1,
        data,
        offset=expected_offset,
        max_bytes=expected_len,
    )
    if part_info.size_bytes != expected_len:
        raise IncompleteChunkError(expected_len, expected_offset)

    existing_parts = [
        p
        for p in (session.uploaded_parts or [])
        if int(p.get("part_number", 0)) != part_info.part_number
    ]
    existing_parts.append(
        {
            "part_number": part_info.part_number,
            "etag": part_info.etag,
            "size_bytes": part_info.size_bytes,
        }
    )
    existing_parts.sort(key=lambda p: int(p["part_number"]))

    new_received = expected_offset + part_info.size_bytes
    result = await db.execute(
        update(UploadSession)
        .where(
            UploadSession.id == session.id,
            UploadSession.status == "pending",
            UploadSession.received_bytes == expected_offset,
        )
        .values(
            received_bytes=new_received,
            uploaded_parts=existing_parts,
            updated_at=utcnow(),
        )
    )
    if result.rowcount == 0:
        await db.rollback()
        await db.refresh(session)
        if session.status != "pending":
            raise UploadStateError("La subida ya no esta activa")
        cur_index = session.received_bytes // session.chunk_size
        raise ChunkOrderError(cur_index, session.received_bytes)

    await db.commit()
    await db.refresh(session)
    return session


async def reconcile_upload_session(
    db: AsyncSession, session: UploadSession
) -> UploadSession:
    """Reconcilia partes remotas de S3 con el estado persistido al reanudar."""
    if session.status == "pending" and _is_expired(session):
        await _expire_session(db, session)
        return session

    if (
        session.status != "pending"
        or session.storage_backend != "s3"
        or not session.multipart_upload_id
    ):
        return session

    backend = storage_service.resolve_backend_for_session(session)
    loc = storage_service.session_location(session)
    try:
        remote_parts = await backend.list_parts(loc.key, session.multipart_upload_id)
    except StorageNotFoundError:
        return session

    by_num = {p.part_number: p for p in remote_parts}
    contiguous: list[dict] = []
    confirmed_bytes = 0
    part_num = 1
    while part_num in by_num and confirmed_bytes < session.size_bytes:
        expected_part_len = min(session.chunk_size, session.size_bytes - confirmed_bytes)
        p = by_num[part_num]
        if p.size_bytes != expected_part_len:
            break
        contiguous.append(
            {
                "part_number": p.part_number,
                "etag": p.etag,
                "size_bytes": p.size_bytes,
            }
        )
        confirmed_bytes += p.size_bytes
        part_num += 1

    if confirmed_bytes > session.received_bytes:
        session.received_bytes = confirmed_bytes
        session.uploaded_parts = contiguous
        await db.commit()
        await db.refresh(session)
    return session


async def complete_upload_session(
    db: AsyncSession, session: UploadSession
) -> tuple[Document, bool]:
    """Consolida partes, crea Document y libera reserva sin doble conteo.

    Devuelve `(document, newly_created)` para responder idempotentemente.
    """
    if session.status == "completed" and session.document_id is not None:
        document = await db.get(Document, session.document_id)
        if document is not None:
            return document, False

    if session.status == "pending" and _is_expired(session):
        await _expire_session(db, session)
        raise UploadStateError("La subida ha caducado")

    claim = await db.execute(
        update(UploadSession)
        .where(
            UploadSession.id == session.id,
            UploadSession.status == "pending",
        )
        .values(status="completing", updated_at=utcnow())
    )
    if claim.rowcount == 0:
        await db.refresh(session)
        if session.status == "completed" and session.document_id is not None:
            document = await db.get(Document, session.document_id)
            if document is not None:
                return document, False
        if session.status == "completing":
            raise UploadStateError("La subida ya se esta finalizando")
        raise UploadStateError("La subida ya no esta activa")
    await db.commit()
    await db.refresh(session)

    if _is_expired(session):
        await _expire_session(db, session)
        raise UploadStateError("La subida ha caducado")

    async def _revert_to_pending() -> None:
        await db.execute(
            update(UploadSession)
            .where(
                UploadSession.id == session.id,
                UploadSession.status == "completing",
            )
            .values(status="pending", updated_at=utcnow())
        )
        await db.commit()
        await db.refresh(session)

    if session.received_bytes != session.size_bytes:
        await _revert_to_pending()
        raise IncompleteUploadError(session.received_bytes, session.size_bytes)

    backend = storage_service.resolve_backend_for_session(session)
    loc = storage_service.session_location(session)
    parts = [
        UploadedPartInfo(
            part_number=int(p["part_number"]),
            etag=str(p["etag"]),
            size_bytes=int(p["size_bytes"]),
        )
        for p in (session.uploaded_parts or [])
    ]

    try:
        stored = await backend.complete_multipart_upload(
            loc.key,
            session.multipart_upload_id or "local",
            parts,
            expected_size=session.size_bytes,
        )
    except Exception:
        await _revert_to_pending()
        raise

    session_id = session.id
    committed = False
    try:
        document = Document(
            user_id=session.user_id,
            course_id=session.course_id,
            class_id=session.class_id,
            filename=session.filename,
            content_type=session.content_type or "application/octet-stream",
            size_bytes=session.size_bytes,
            storage_path=loc.key,
            storage_backend=stored.backend,
            storage_bucket=stored.bucket,
            storage_key=stored.key,
            etag=stored.etag,
        )
        db.add(document)
        await db.flush()
        session.status = "completed"
        session.document_id = document.id
        session.reserved_bytes = 0
        await db.commit()
        committed = True
    except Exception:
        if not committed:
            await db.rollback()
            try:
                await backend.delete(stored.key)
            except Exception as cleanup_exc:  # noqa: BLE001
                logger.warning(
                    "No se pudo limpiar objeto %s tras fallo al confirmar subida %s: %s",
                    stored.key,
                    session_id,
                    cleanup_exc,
                )
            try:
                await db.execute(
                    update(UploadSession)
                    .where(
                        UploadSession.id == session_id,
                        UploadSession.status == "completing",
                    )
                    .values(
                        status="aborted",
                        reserved_bytes=0,
                        idempotency_key=None,
                        updated_at=utcnow(),
                    )
                )
                await db.commit()
            except Exception:  # noqa: BLE001
                await db.rollback()
        raise

    await db.refresh(document)
    await db.refresh(session)
    return document, True


async def abort_upload_session(db: AsyncSession, session: UploadSession) -> None:
    """Aborta una sesion pendiente, limpia partes remotas/locales y libera cuota."""
    if session.status in ("pending", "completing", "aborted"):
        try:
            backend = storage_service.resolve_backend_for_session(session)
            loc = storage_service.session_location(session)
            await backend.abort_multipart_upload(
                loc.key, session.multipart_upload_id or "local"
            )
        except StorageError as exc:
            logger.warning(
                "No se pudo abortar subida %s (%s): %s",
                session.id,
                session.storage_backend,
                exc,
            )
    await db.delete(session)
    await db.commit()


async def purge_stale_sessions(db: AsyncSession) -> int:
    """Elimina sesiones caducadas/antiguas y aborta sus partes en local o S3."""
    now = utcnow()
    cutoff = now - timedelta(hours=settings.upload_session_ttl_hours)
    stmt = select(UploadSession).where(
        (UploadSession.expires_at.is_not(None) & (UploadSession.expires_at <= now))
        | (UploadSession.expires_at.is_(None) & (UploadSession.updated_at < cutoff))
        | ((UploadSession.status == "aborted") & (UploadSession.updated_at < cutoff))
    )
    bind = db.get_bind()
    if bind is not None and bind.dialect.name == "postgresql":
        stmt = stmt.with_for_update(skip_locked=True)

    result = await db.execute(stmt)
    sessions = list(result.scalars().all())
    if not sessions:
        return 0

    removed = 0
    for session in sessions:
        if session.status in ("pending", "completing", "aborted"):
            if session.storage_backend == "s3" and session.multipart_upload_id:
                try:
                    backend = storage_service.resolve_backend_for_session(session)
                    loc = storage_service.session_location(session)
                    await backend.abort_multipart_upload(
                        loc.key, session.multipart_upload_id
                    )
                except StorageError as exc:
                    logger.warning(
                        "No se pudo abortar sesion S3 %s durante limpieza: %s",
                        session.id,
                        exc,
                    )
                    continue
            else:
                remove_file_quietly(part_path(session))
        del_res = await db.execute(
            delete(UploadSession).where(UploadSession.id == session.id)
        )
        removed += int(del_res.rowcount or 0)

    await db.commit()
    if removed:
        logger.info("Sesiones de subida antiguas eliminadas: %d", removed)
    return removed


async def cleanup_orphan_s3_uploads(
    db: AsyncSession, *, prefix: str = ""
) -> int:
    """Aborta subidas multipart en S3 que no tengan sesion activa en BD."""
    try:
        backend = storage_service.get_storage_backend("s3")
    except storage_service.StorageBackendUnavailableError:
        return 0

    remote_uploads = await backend.list_multipart_uploads(prefix=prefix)
    if not remote_uploads:
        return 0

    active_ids = set(
        (
            await db.execute(
                select(UploadSession.multipart_upload_id).where(
                    UploadSession.storage_backend == "s3",
                    UploadSession.status.in_(("pending", "completing")),
                    UploadSession.multipart_upload_id.is_not(None),
                )
            )
        ).scalars()
    )

    aborted = 0
    for remote in remote_uploads:
        if remote.upload_id not in active_ids:
            try:
                await backend.abort_multipart_upload(remote.key, remote.upload_id)
                aborted += 1
            except StorageError as exc:
                logger.warning(
                    "No se pudo abortar multipart huerfana S3 %s (%s): %s",
                    remote.key,
                    remote.upload_id,
                    exc,
                )
    return aborted
