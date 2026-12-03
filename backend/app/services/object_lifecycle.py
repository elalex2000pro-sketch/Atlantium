"""Coordinates storage writes and durable cleanup with database transactions."""
from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator, Awaitable
from contextlib import asynccontextmanager
from datetime import timedelta
from typing import TypeVar
from uuid import UUID

from sqlalchemy import func, or_, select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.logging import get_logger
from app.db.base import utcnow
from app.models.chat import ChatMessage
from app.models.classwork import ClassWorkFile
from app.models.document import Document
from app.models.storage_cleanup import StorageCleanup
from app.models.upload_session import UploadSession
from app.services import quota_service, storage_service

logger = get_logger(__name__)
_T = TypeVar("_T")


async def finish_storage_call(operation: Awaitable[_T]) -> _T:
    """Wait for an in-flight storage operation before releasing its database lock."""
    task = asyncio.ensure_future(operation)
    try:
        return await asyncio.shield(task)
    except asyncio.CancelledError:
        try:
            await asyncio.shield(task)
        except (OSError, storage_service.StorageError):
            logger.warning("Fallo de almacenamiento durante la cancelación")
        raise


def _matches_location(model, path, location: storage_service.StorageLocation):
    bucket = model.storage_bucket
    if location.backend == "s3":
        # Older rows with no explicit bucket resolve against the configured bucket.
        bucket_filter = func.coalesce(bucket, settings.s3_bucket) == location.bucket
    else:
        bucket_filter = True
    return (
        model.storage_backend == location.backend,
        func.replace(func.trim(path), chr(92), "/") == location.key,
        bucket_filter,
    )


async def _is_referenced(db: AsyncSession, location: storage_service.StorageLocation) -> bool:
    references = (
        (Document, func.coalesce(Document.storage_key, Document.storage_path)),
        (ChatMessage, ChatMessage.attachment_path),
        (ClassWorkFile, ClassWorkFile.storage_path),
        (UploadSession, func.coalesce(UploadSession.storage_key, UploadSession.storage_path)),
    )
    queries = []
    for model, path in references:
        stmt = select(model.id).where(*_matches_location(model, path, location))
        if model is UploadSession:
            stmt = stmt.where(model.status.in_(("pending", "completing")))
        queries.append(stmt.exists())
    return bool(await db.scalar(select(or_(*queries))))


async def process_cleanup(db: AsyncSession, *, job_id: int | None = None) -> int:
    """Retry committed cleanup jobs. A database reference always wins over a job."""
    stmt = select(StorageCleanup).order_by(StorageCleanup.available_at, StorageCleanup.id).limit(32)
    if job_id is None:
        stmt = stmt.where(StorageCleanup.available_at <= utcnow())
    else:
        stmt = stmt.where(StorageCleanup.id == job_id)
    jobs = (await db.scalars(stmt.with_for_update(skip_locked=True))).all()
    removed = 0
    for job in jobs:
        try:
            backend = storage_service.get_storage_backend(job.backend, bucket=job.bucket)
            location = storage_service.StorageLocation(
                backend.name, storage_service.normalize_storage_key(job.key),
                getattr(backend, "bucket", None),
            )
            if not await _is_referenced(db, location):
                if job.incomplete and (location.backend == "local" or job.multipart_id):
                    await backend.abort_multipart_upload(location.key, job.multipart_id or "local")
                await backend.delete(location.key)
        except (OSError, storage_service.StorageError):
            job.available_at = utcnow() + timedelta(minutes=5)
            logger.warning("Limpieza de almacenamiento pendiente para la operación %s", job.id)
        else:
            await db.delete(job)
            removed += 1
    await db.commit()
    return removed


async def retry_cleanup(db: AsyncSession, *, job_id: int | None = None) -> None:
    """Best-effort immediate cleanup after commit, with the durable queue as fallback."""
    try:
        await process_cleanup(db, job_id=job_id)
    except SQLAlchemyError:
        await db.rollback()
        logger.warning("No se pudo procesar la cola de limpieza de almacenamiento")


@asynccontextmanager
async def store_new_file(
    db: AsyncSession,
    user_id: UUID,
    key: str,
    chunks: AsyncIterator[bytes],
    *,
    size: int,
    content_type: str,
    max_bytes: int | None = None,
) -> AsyncIterator[storage_service.StoredObjectInfo]:
    """Store an object and commit its caller-created record together with the intent."""
    backend = storage_service.get_storage_backend()
    limits = quota_service.get_storage_limits_for_backend(backend.name)
    if max_bytes is not None:
        limits = quota_service.StorageLimits(
            min(limits.max_file_bytes, max_bytes), limits.max_user_bytes, limits.max_project_bytes
        )
    async with quota_service.quota_lock(db, user_id):
        await quota_service.ensure_quota_available(db, user_id, size, limits=limits)
        # Commit just the intent before writing bytes. Reacquire the PostgreSQL
        # transaction lock for the authoritative quota check and publication.
        intent = StorageCleanup(
            backend=backend.name,
            bucket=getattr(backend, "bucket", None),
            key=key,
            available_at=utcnow() + timedelta(minutes=15),
        )
        db.add(intent)
        await db.flush([intent])
        job_id = intent.id
        await db.commit()

    try:
        async with quota_service.quota_lock(db, user_id):
            try:
                intent = await db.get(StorageCleanup, job_id, with_for_update=True)
                if intent is None:
                    raise storage_service.StorageError("No se pudo registrar la escritura")
                await quota_service.ensure_quota_available(db, user_id, size, limits=limits)
                stored = await finish_storage_call(
                    backend.write_stream(key, chunks, content_type=content_type, max_bytes=size)
                )
                if stored.size_bytes != size:
                    raise storage_service.StorageError("El tamaño del archivo cambió durante la subida")
                yield stored
                await db.delete(intent)
                await db.commit()
            except BaseException:
                await db.rollback()
                raise
    except Exception:
        await retry_cleanup(db, job_id=job_id)
        raise
