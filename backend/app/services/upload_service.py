"""Gestion de subidas por trozos: sesiones, cuotas, multipart S3/local y limpieza."""
from __future__ import annotations

import uuid
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager, nullcontext
from datetime import UTC, datetime, timedelta

from sqlalchemy import delete, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.logging import get_logger
from app.core.text import normalize_filename
from app.db.base import utcnow
from app.models.document import Document
from app.models.shared_class import ClassMembership
from app.models.storage_cleanup import StorageCleanup
from app.models.upload_session import UploadSession
from app.services import object_lifecycle, quota_service, storage_service
from app.services.storage_service import (
    S3_MIN_PART_BYTES,
    StorageError,
    StorageNotFoundError,
    StorageSizeLimitError,
    StorageValidationError,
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


class UploadPermissionError(UploadError):
    """The user is no longer allowed to publish to the selected class."""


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


def _queue_incomplete(db: AsyncSession, session: UploadSession) -> None:
    loc = storage_service.session_location(session)
    db.add(StorageCleanup(
        backend=loc.backend, bucket=loc.bucket, key=loc.key,
        multipart_id=session.multipart_upload_id, incomplete=True,
    ))


def _mark_expired(db: AsyncSession, session: UploadSession) -> None:
    _queue_incomplete(db, session)
    session.status = "expired"
    session.reserved_bytes = 0
    session.idempotency_key = None


async def _expire_session(db: AsyncSession, session: UploadSession) -> None:
    _mark_expired(db, session)
    await db.commit()
    await object_lifecycle.retry_cleanup(db)


def _is_postgres(db: AsyncSession) -> bool:
    return db.get_bind().dialect.name == "postgresql"


@asynccontextmanager
async def _lock_upload(
    db: AsyncSession, session: UploadSession, *, quota: bool = False
) -> AsyncIterator[UploadSession | None]:
    session_id, user_id = session.id, session.user_id
    lock = quota_service.quota_lock(db, user_id) if quota or not _is_postgres(db) else nullcontext()
    async with lock:
        try:
            locked = await db.scalar(
                select(UploadSession)
                .where(UploadSession.id == session_id, UploadSession.user_id == user_id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
            yield locked
        except BaseException:
            await db.rollback()
            raise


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
                    ).with_for_update().execution_options(populate_existing=True)
                )
            ).scalar_one_or_none()
            if existing is not None:
                is_expired_pending = (
                    existing.status in ("pending", "completing") and _is_expired(existing)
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
                if is_expired_pending:
                    _mark_expired(db, existing)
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
            multipart_upload_id = await object_lifecycle.finish_storage_call(
                backend.create_multipart_upload(storage_key, content_type=ctype)
            )

        now = utcnow()
        new_session_id = uuid.uuid4()
        session = UploadSession(
            id=new_session_id,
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
                await _recover_failed_create(db, new_session_id, backend, storage_key, multipart_upload_id)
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
                await _recover_failed_create(db, new_session_id, backend, storage_key, multipart_upload_id)
            raise

        await db.refresh(session)
        return session


async def _recover_failed_create(db, session_id, backend, key, multipart_id) -> None:
    # A transport error during commit may still mean the session was published.
    if await db.get(UploadSession, session_id) is not None:
        return
    db.add(StorageCleanup(
        backend=backend.name, bucket=backend.bucket, key=key,
        multipart_id=multipart_id, incomplete=True,
    ))
    await db.commit()
    await object_lifecycle.retry_cleanup(db)


async def append_local_or_s3_chunk(
    db: AsyncSession,
    session: UploadSession,
    *,
    index: int,
    data: bytes | AsyncIterator[bytes],
    max_file_bytes: int | None = None,
) -> UploadSession:
    """Recibe un trozo secuencial, lo persiste en local o S3 y actualiza sesion."""
    async with _lock_upload(db, session) as locked:
        if locked is None:
            raise UploadStateError("La subida ya no esta activa")
        return await _append_locked(db, locked, index, data, max_file_bytes)


async def _append_locked(
    db: AsyncSession, session: UploadSession, index: int,
    data: bytes | AsyncIterator[bytes], max_file_bytes: int | None,
) -> UploadSession:
    if session.status != "pending" or session.received_bytes == session.size_bytes:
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

    part_info = await object_lifecycle.finish_storage_call(backend.upload_part(
        loc.key,
        upload_id or "local",
        index + 1,
        data,
        offset=expected_offset,
        max_bytes=expected_len,
    ))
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

    session.received_bytes = expected_offset + part_info.size_bytes
    session.uploaded_parts = existing_parts
    await db.commit()
    return session

async def reconcile_upload_session(
    db: AsyncSession, session: UploadSession
) -> UploadSession:
    """Reconcilia partes remotas de S3 con el estado persistido al reanudar."""
    async with _lock_upload(db, session) as locked:
        if locked is None:
            raise UploadStateError("La subida ya no esta activa")
        if locked.status in ("pending", "completing") and _is_expired(locked):
            await _expire_session(db, locked)
            return locked
        if locked.status == "pending" and locked.storage_backend == "s3" and locked.multipart_upload_id:
            await _reconcile_parts(db, locked)
        return locked


async def _reconcile_parts(db: AsyncSession, session: UploadSession) -> None:
    backend = storage_service.resolve_backend_for_session(session)
    loc = storage_service.session_location(session)
    try:
        remote_parts = await backend.list_parts(loc.key, session.multipart_upload_id)
    except StorageNotFoundError:
        return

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

    if confirmed_bytes >= session.received_bytes and contiguous != session.uploaded_parts:
        session.received_bytes = confirmed_bytes
        session.uploaded_parts = contiguous
        await db.commit()


async def complete_upload_session(
    db: AsyncSession, session: UploadSession
) -> tuple[Document, bool]:
    """Serialize remote completion, publication and cancellation on the session."""
    async with _lock_upload(db, session, quota=True) as locked:
        if locked is None:
            raise UploadStateError("La subida ya no esta activa")
        if locked.status == "completed" and locked.document_id is not None:
            document = await db.get(Document, locked.document_id)
            if document is not None:
                return document, False
        if locked.status not in ("pending", "completing"):
            raise UploadStateError("La subida ya no esta activa")
        if _is_expired(locked):
            await _expire_session(db, locked)
            raise UploadStateError("La subida ha caducado")
        if locked.received_bytes != locked.size_bytes:
            raise IncompleteUploadError(locked.received_bytes, locked.size_bytes)
        if locked.class_id is not None:
            membership = await db.scalar(select(ClassMembership.id).where(
                ClassMembership.class_id == locked.class_id,
                ClassMembership.user_id == locked.user_id,
            ).with_for_update(read=True, key_share=True))
            if membership is None:
                raise UploadPermissionError("No eres miembro de esta clase")
        document = await _publish_locked(db, locked)
        return document, True


async def _publish_locked(db: AsyncSession, session: UploadSession) -> Document:
    backend = storage_service.resolve_backend_for_session(session)
    loc = storage_service.session_location(session)
    # An interrupted transaction can leave the finalized object holding the bytes.
    stored = await backend.head(loc.key)
    if stored is None:
        parts = [
            UploadedPartInfo(
                part_number=int(part["part_number"]),
                etag=str(part["etag"]),
                size_bytes=int(part["size_bytes"]),
            )
            for part in (session.uploaded_parts or [])
        ]
        stored = await object_lifecycle.finish_storage_call(backend.complete_multipart_upload(
            loc.key, session.multipart_upload_id or "local", parts, expected_size=session.size_bytes
        ))
    if stored.size_bytes != session.size_bytes:
        raise StorageValidationError("El objeto no coincide con el tamaño confirmado")

    document = Document(
        user_id=session.user_id,
        course_id=session.course_id,
        class_id=session.class_id,
        filename=session.filename,
        content_type=session.content_type or "application/octet-stream",
        size_bytes=stored.size_bytes,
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
    # If commit raises, the session either points to this document or remains
    # resumable under the same key. Both outcomes require preserving the object.
    await db.commit()
    await db.refresh(document)
    return document


async def abort_upload_session(db: AsyncSession, session: UploadSession) -> None:
    """Cancel the upload without touching a document published before cancellation."""
    async with _lock_upload(db, session) as locked:
        if locked is None:
            return
        await db.delete(locked)
        await db.commit()
        await object_lifecycle.retry_cleanup(db)


async def purge_stale_sessions(db: AsyncSession) -> int:
    """Release expired sessions and enqueue their storage for durable cleanup."""
    lock = nullcontext() if _is_postgres(db) else quota_service.quota_lock(db, None)
    async with lock:
        now = utcnow()
        cutoff = now - timedelta(hours=settings.upload_session_ttl_hours)
        stmt = select(UploadSession.id).where(
            (UploadSession.expires_at <= now)
            | (UploadSession.expires_at.is_(None) & (UploadSession.updated_at < cutoff))
            | (UploadSession.status.in_(("aborted", "expired")) & (UploadSession.updated_at < cutoff))
        ).order_by(UploadSession.updated_at).limit(32).with_for_update(skip_locked=True)
        session_ids = (await db.scalars(stmt)).all()
        if not session_ids:
            return 0
        await db.execute(delete(UploadSession).where(UploadSession.id.in_(session_ids)))
        await db.commit()
        await object_lifecycle.retry_cleanup(db)
        return len(session_ids)


def _owned_object_key(key: str) -> bool:
    parts = key.split("/")
    try:
        # Managed keys are generated with UUIDs, including chat and classwork.
        uuid.UUID(parts[-1].split(".", 1)[0].removeprefix("summary-")
                  .removeprefix("mindmap-").removeprefix("infographic-"))
        if parts[0] == "classwork":
            return len(parts) == 2
        if len(parts) == 3:
            uuid.UUID(parts[1] if parts[0] == "chat" else parts[0])
            return True
    except ValueError:
        pass
    return False


async def cleanup_orphan_s3_uploads(
    db: AsyncSession, *, prefix: str = "", minimum_age: timedelta | None = None
) -> int:
    """Abort abandoned multipart uploads, with a grace period for scheduled runs."""
    try:
        backend = storage_service.get_storage_backend("s3")
    except storage_service.StorageBackendUnavailableError:
        return 0
    threshold = utcnow() - minimum_age if minimum_age is not None else None
    async with quota_service.quota_lock(db, None):
        uploads = await backend.list_multipart_uploads(prefix=prefix)
        active_ids = set(await db.scalars(
            select(UploadSession.multipart_upload_id).where(
                UploadSession.storage_backend == "s3",
                func.coalesce(UploadSession.storage_bucket, settings.s3_bucket) == backend.bucket,
                UploadSession.status.in_(("pending", "completing")),
                UploadSession.multipart_upload_id.is_not(None),
            )
        ))
        aborted = 0
        for remote in uploads:
            if remote.upload_id in active_ids:
                continue
            if threshold is not None and (
                remote.initiated_at is None or _as_utc(remote.initiated_at) > threshold
                or not _owned_object_key(remote.key)
            ):
                continue
            try:
                await backend.abort_multipart_upload(remote.key, remote.upload_id)
                aborted += 1
            except StorageError:
                logger.warning("No se pudo abortar una subida multipart huérfana")
        await db.commit()
        return aborted
