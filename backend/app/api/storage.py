"""HTTP adapters for authenticated file consumers."""
from __future__ import annotations

import os
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from urllib.parse import quote
from uuid import UUID

from fastapi import HTTPException, UploadFile
from fastapi.responses import FileResponse, StreamingResponse
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.background import BackgroundTask
from starlette.concurrency import run_in_threadpool

from app.core.logging import get_logger
from app.services import object_lifecycle, quota_service, storage_service

logger = get_logger(__name__)
_CHUNK_SIZE = 1024 * 1024


async def upload_size(upload: UploadFile) -> int:
    if upload.size is not None:
        return upload.size

    def _size() -> int:
        try:
            return upload.file.seek(0, os.SEEK_END)
        finally:
            upload.file.seek(0)

    return await run_in_threadpool(_size)


@asynccontextmanager
async def store_upload(
    db: AsyncSession,
    user_id: UUID,
    key: str,
    upload: UploadFile,
    *,
    content_type: str,
    size: int,
    max_bytes: int | None = None,
) -> AsyncIterator[storage_service.StoredObjectInfo]:
    async def chunks() -> AsyncIterator[bytes]:
        while chunk := await upload.read(_CHUNK_SIZE):
            yield chunk

    try:
        async with object_lifecycle.store_new_file(
            db, user_id, key, chunks(), size=size, content_type=content_type, max_bytes=max_bytes
        ) as stored:
            yield stored
    except quota_service.QuotaExceededError as exc:
        raise HTTPException(413, exc.detail) from exc
    except storage_service.StorageSizeLimitError as exc:
        raise HTTPException(413, "El archivo supera el límite permitido") from exc
    except storage_service.StorageBackendUnavailableError as exc:
        raise HTTPException(503, "Almacenamiento no disponible") from exc
    except (OSError, storage_service.StorageError) as exc:
        logger.warning("No se pudo guardar un archivo (%s)", type(exc).__name__)
        raise HTTPException(500, "No se pudo guardar el archivo") from exc
    finally:
        await upload.close()


async def download(
    location: storage_service.StorageLocation,
    *,
    filename: str,
    media_type: str,
    missing: str = "Archivo no encontrado",
    fallback: str | None = None,
) -> FileResponse | StreamingResponse:
    headers = {}
    if fallback is not None:
        headers["Content-Disposition"] = (
            f'attachment; filename="{fallback}"; filename*=UTF-8\'\'{quote(filename, safe="")}'
        )
    try:
        backend = storage_service.get_storage_backend(location.backend, bucket=location.bucket)
        meta = await backend.head(location.key)
        if meta is None:
            raise HTTPException(404, missing)
        if isinstance(backend, storage_service.LocalStorageBackend):
            return FileResponse(
                backend.resolve_path(location.key), filename=filename, media_type=media_type,
                headers=headers,
            )
        stream = backend.open_stream(location.key, chunk_size=_CHUNK_SIZE)
        first = await anext(stream, b"")
    except storage_service.StorageNotFoundError as exc:
        raise HTTPException(404, missing) from exc
    except storage_service.StorageBackendUnavailableError as exc:
        raise HTTPException(503, "Almacenamiento no disponible") from exc
    except (OSError, storage_service.StorageError) as exc:
        logger.warning("No se pudo leer un archivo (%s)", type(exc).__name__)
        raise HTTPException(502, "No se pudo leer el archivo del almacenamiento") from exc

    headers.setdefault("Content-Disposition", f"attachment; filename*=UTF-8''{quote(filename, safe='')}")
    headers["Content-Length"] = str(meta.size_bytes)
    async def body() -> AsyncIterator[bytes]:
        if first:
            yield first
        async for chunk in stream:
            yield chunk

    return StreamingResponse(
        body(), media_type=media_type, headers=headers, background=BackgroundTask(stream.aclose)
    )
