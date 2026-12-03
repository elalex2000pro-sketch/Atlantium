"""Abstraccion de almacenamiento de objetos (disco local y Neon S3 via boto3).

Disenada para cumplir las especificaciones de Neon Object Storage:
- Autenticacion SigV4 exclusivamente (`signature_version="s3v4"`).
- Direccionamiento path-style obligatorio (`addressing_style="path"` + `endpoint_url`).
- Checksums bajo demanda (`when_required`) para compatibilidad con boto3 >= 1.36.
- Reintentos estandar con backoff exponencial ante `503 SlowDown`.
- Operaciones por streaming y en threadpool (`asyncio.to_thread`) sin bloquear
  el bucle de eventos ni cargar archivos completos en memoria.
- Resolucion de backend por registro (`storage_backend`, `storage_bucket`, `storage_key`)
  para garantizar compatibilidad tras migraciones o reversiones a disco local.
"""
from __future__ import annotations

import asyncio
import hashlib
import os
import posixpath
import tempfile
import uuid
from abc import ABC, abstractmethod
from collections.abc import AsyncGenerator, AsyncIterator, Callable, Iterable, Sequence
from contextlib import (
    AbstractAsyncContextManager,
    AbstractContextManager,
    aclosing,
    asynccontextmanager,
    closing,
    contextmanager,
)
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import TYPE_CHECKING, Any

import boto3
from botocore.config import Config as BotocoreConfig
from botocore.exceptions import BotoCoreError, ClientError

from app.core.config import settings
from app.core.logging import get_logger

if TYPE_CHECKING:
    from app.models.document import Document
    from app.models.upload_session import UploadSession

logger = get_logger(__name__)

DEFAULT_STREAM_CHUNK_BYTES = 1024 * 1024  # 1 MiB
S3_MIN_PART_BYTES = 5 * 1024 * 1024  # 5 MiB (limite S3/Neon para partes no finales)
_MAX_SPOOL_BYTES = 5 * 1024 * 1024  # Spool a disco temporal por encima de 5 MiB


# --------------------------------------------------------------------------- #
# Excepciones y DTOs
# --------------------------------------------------------------------------- #
class StorageError(Exception):
    """Error base de almacenamiento."""


class StorageValidationError(StorageError):
    """Clave o parametro de almacenamiento invalido."""


class StorageNotFoundError(StorageError):
    """Objeto no encontrado en el almacenamiento."""


class StorageSizeLimitError(StorageError):
    """El flujo de datos supera el limite maximo permitido."""


class StorageBackendUnavailableError(StorageError):
    """El backend requerido para un objeto no esta configurado o disponible."""


@dataclass(frozen=True, slots=True)
class StoredObjectInfo:
    key: str
    size_bytes: int
    content_type: str
    backend: str
    bucket: str | None = None
    etag: str | None = None


@dataclass(frozen=True, slots=True)
class ObjectMetadata:
    key: str
    size_bytes: int
    content_type: str
    backend: str
    bucket: str | None = None
    etag: str | None = None


@dataclass(frozen=True, slots=True)
class UploadedPartInfo:
    part_number: int
    etag: str
    size_bytes: int


@dataclass(frozen=True, slots=True)
class RemoteMultipartUpload:
    key: str
    upload_id: str
    initiated_at: datetime | None = None


@dataclass(frozen=True, slots=True)
class StorageLocation:
    backend: str
    key: str
    bucket: str | None = None


# --------------------------------------------------------------------------- #
# Validacion y normalizacion de claves
# --------------------------------------------------------------------------- #
def normalize_storage_key(raw_key: str) -> str:
    """Normaliza una clave relativa POSIX y bloquea path traversal."""
    if not raw_key or "\x00" in raw_key:
        raise StorageValidationError("Clave de almacenamiento vacia o invalida")
    cleaned = raw_key.replace("\\", "/").strip()
    if cleaned.startswith("/"):
        raise StorageValidationError("La clave de almacenamiento no puede ser absoluta")
    parts = [part for part in cleaned.split("/") if part not in ("", ".")]
    if not parts or any(part == ".." for part in parts):
        raise StorageValidationError("Clave de almacenamiento fuera del espacio permitido")
    normalized = posixpath.normpath("/".join(parts))
    if normalized in ("", ".") or normalized.startswith("../") or normalized == "..":
        raise StorageValidationError("Clave de almacenamiento invalida")
    return normalized


# --------------------------------------------------------------------------- #
# Cliente S3 compatible con Neon Object Storage
# --------------------------------------------------------------------------- #
def build_neon_s3_client(
    *,
    endpoint_url: str,
    region: str,
    access_key_id: str,
    secret_access_key: str,
    connect_timeout: int = 10,
    read_timeout: int = 60,
    max_pool_connections: int = 20,
) -> Any:
    """Construye un cliente boto3 S3 configurado para Neon Object Storage."""
    if not (endpoint_url and region and access_key_id and secret_access_key):
        raise StorageBackendUnavailableError(
            "Faltan credenciales o endpoint S3 para Neon Object Storage"
        )
    config = BotocoreConfig(
        signature_version="s3v4",
        s3={"addressing_style": "path"},
        request_checksum_calculation="when_required",
        response_checksum_validation="when_required",
        retries={"mode": "standard", "max_attempts": 5},
        connect_timeout=connect_timeout,
        read_timeout=read_timeout,
        max_pool_connections=max_pool_connections,
    )
    session = boto3.session.Session()
    return session.client(
        "s3",
        endpoint_url=endpoint_url,
        region_name=region,
        aws_access_key_id=access_key_id,
        aws_secret_access_key=secret_access_key,
        config=config,
    )


# Hook reemplazable en pruebas aisladas sin tocar credenciales reales.
_s3_client_factory: Callable[..., Any] = build_neon_s3_client


_S3_CLIENT_CACHE: dict[tuple[str, str, str, str, int, int, int], Any] = {}


def _get_or_create_s3_client(
    factory: Callable[..., Any] | None = None,
) -> Any:
    endpoint = (settings.aws_endpoint_url_s3 or "").strip()
    region = (settings.aws_region or "").strip()
    access_key = (settings.aws_access_key_id or "").strip()
    secret_key = (settings.aws_secret_access_key or "").strip()
    if not (endpoint and region and access_key and secret_key):
        raise StorageBackendUnavailableError(
            "Configuracion S3 incompleta (AWS_ENDPOINT_URL_S3/AWS_REGION/credenciales)"
        )

    active_factory = factory or _s3_client_factory
    if active_factory is not build_neon_s3_client:
        return active_factory(
            endpoint_url=endpoint,
            region=region,
            access_key_id=access_key,
            secret_access_key=secret_key,
            connect_timeout=settings.s3_connect_timeout_seconds,
            read_timeout=settings.s3_read_timeout_seconds,
            max_pool_connections=settings.s3_max_pool_connections,
        )

    secret_hash = hashlib.sha256(secret_key.encode("utf-8")).hexdigest()
    cache_key = (
        endpoint,
        region,
        access_key,
        secret_hash,
        settings.s3_connect_timeout_seconds,
        settings.s3_read_timeout_seconds,
        settings.s3_max_pool_connections,
    )
    client = _S3_CLIENT_CACHE.get(cache_key)
    if client is None:
        client = build_neon_s3_client(
            endpoint_url=endpoint,
            region=region,
            access_key_id=access_key,
            secret_access_key=secret_key,
            connect_timeout=settings.s3_connect_timeout_seconds,
            read_timeout=settings.s3_read_timeout_seconds,
            max_pool_connections=settings.s3_max_pool_connections,
        )
        _S3_CLIENT_CACHE[cache_key] = client
    return client


async def _iter_chunks(
    source: bytes | AsyncIterator[bytes] | Iterable[bytes],
    chunk_size: int = DEFAULT_STREAM_CHUNK_BYTES,
) -> AsyncIterator[bytes]:
    if isinstance(source, bytes | bytearray | memoryview):
        view = memoryview(source)
        for offset in range(0, len(view), chunk_size):
            yield bytes(view[offset : offset + chunk_size])
        return
    if hasattr(source, "__aiter__"):
        async for chunk in source:  # type: ignore[union-attr]
            if chunk:
                yield bytes(chunk)
        return
    for chunk in source:  # type: ignore[union-attr]
        if chunk:
            yield bytes(chunk)


# --------------------------------------------------------------------------- #
# Interfaz abstracta
# --------------------------------------------------------------------------- #
class StorageBackend(ABC):
    """Contrato comun para almacenamiento local y Neon S3."""

    name: str

    @abstractmethod
    async def write_stream(
        self,
        key: str,
        chunks: AsyncIterator[bytes] | Iterable[bytes],
        *,
        content_type: str = "application/octet-stream",
        max_bytes: int | None = None,
    ) -> StoredObjectInfo: ...

    async def write_bytes(
        self,
        key: str,
        data: bytes,
        *,
        content_type: str = "application/octet-stream",
        max_bytes: int | None = None,
    ) -> StoredObjectInfo:
        return await self.write_stream(
            key,
            _iter_chunks(data),
            content_type=content_type,
            max_bytes=max_bytes,
        )

    @abstractmethod
    async def write_file(
        self,
        key: str,
        source_path: Path | str,
        *,
        content_type: str = "application/octet-stream",
    ) -> StoredObjectInfo: ...

    @abstractmethod
    def open_stream(
        self,
        key: str,
        *,
        chunk_size: int = DEFAULT_STREAM_CHUNK_BYTES,
        byte_range: tuple[int, int | None] | None = None,
    ) -> AsyncGenerator[bytes, None]: ...

    async def read_bytes(self, key: str, *, max_bytes: int | None = None) -> bytes:
        buf = bytearray()
        async with aclosing(self.open_stream(key)) as stream:
            async for chunk in stream:
                if max_bytes is not None and len(buf) + len(chunk) > max_bytes:
                    raise StorageSizeLimitError("El objeto supera el tamano maximo de lectura")
                buf.extend(chunk)
        return bytes(buf)

    @abstractmethod
    async def head(self, key: str) -> ObjectMetadata | None: ...

    async def exists(self, key: str) -> bool:
        return (await self.head(key)) is not None

    @abstractmethod
    async def delete(self, key: str) -> bool: ...

    @abstractmethod
    async def delete_many(self, keys: Sequence[str]) -> int: ...

    @abstractmethod
    def local_temp_copy(
        self, key: str, *, suffix: str = ""
    ) -> AbstractAsyncContextManager[Path]: ...

    @abstractmethod
    def local_temp_copy_sync(
        self, key: str, *, suffix: str = ""
    ) -> AbstractContextManager[Path]: ...

    # --- Multipart ---
    @abstractmethod
    async def create_multipart_upload(
        self,
        key: str,
        *,
        content_type: str = "application/octet-stream",
        metadata: dict[str, str] | None = None,
    ) -> str: ...

    @abstractmethod
    async def upload_part(
        self,
        key: str,
        upload_id: str,
        part_number: int,
        data: bytes | AsyncIterator[bytes] | Iterable[bytes],
        *,
        offset: int | None = None,
        max_bytes: int | None = None,
    ) -> UploadedPartInfo: ...

    @abstractmethod
    async def list_parts(self, key: str, upload_id: str) -> list[UploadedPartInfo]: ...

    @abstractmethod
    async def complete_multipart_upload(
        self,
        key: str,
        upload_id: str,
        parts: Sequence[UploadedPartInfo],
        *,
        expected_size: int | None = None,
    ) -> StoredObjectInfo: ...

    @abstractmethod
    async def abort_multipart_upload(self, key: str, upload_id: str) -> None: ...

    @abstractmethod
    async def list_multipart_uploads(
        self, prefix: str = ""
    ) -> list[RemoteMultipartUpload]: ...


# --------------------------------------------------------------------------- #
# Implementacion en disco local
# --------------------------------------------------------------------------- #
class LocalStorageBackend(StorageBackend):
    """Almacenamiento en disco local (FILES_DIR) sin bloquear el event loop."""

    name = "local"

    def __init__(self, base_dir: Path | str | None = None) -> None:
        self._base_dir = Path(base_dir) if base_dir is not None else None

    @property
    def root_dir(self) -> Path:
        return self._base_dir if self._base_dir is not None else Path(settings.files_dir)

    def resolve_path(self, key: str) -> Path:
        normalized = normalize_storage_key(key)
        root = self.root_dir.resolve(strict=False)
        target = (root / normalized).resolve(strict=False)
        if not target.is_relative_to(root):
            raise StorageValidationError("Ruta fuera del directorio de almacenamiento")
        return target

    def resolve_part_path(self, key: str) -> Path:
        target = self.resolve_path(key)
        return target.with_name(target.name + ".part")

    async def write_stream(
        self,
        key: str,
        chunks: AsyncIterator[bytes] | Iterable[bytes],
        *,
        content_type: str = "application/octet-stream",
        max_bytes: int | None = None,
    ) -> StoredObjectInfo:
        normalized = normalize_storage_key(key)
        target = self.resolve_path(normalized)

        def _create_tmp() -> tuple[Any, Path]:
            target.parent.mkdir(parents=True, exist_ok=True)
            handle = tempfile.NamedTemporaryFile(
                dir=target.parent,
                prefix=f".{target.name}.",
                suffix=".tmp",
                delete=False,
            )
            return handle, Path(handle.name)

        handle, tmp_path = await asyncio.to_thread(_create_tmp)
        total = 0
        try:
            async for chunk in _iter_chunks(chunks):
                total += len(chunk)
                if max_bytes is not None and total > max_bytes:
                    raise StorageSizeLimitError("El archivo supera el tamano maximo permitido")
                await asyncio.to_thread(handle.write, chunk)

            def _commit() -> None:
                handle.flush()
                os.fsync(handle.fileno())
                handle.close()
                os.replace(tmp_path, target)

            await asyncio.to_thread(_commit)
        except BaseException:
            await asyncio.to_thread(handle.close)
            await asyncio.to_thread(tmp_path.unlink, True)
            raise

        return StoredObjectInfo(
            key=normalized,
            size_bytes=total,
            content_type=content_type or "application/octet-stream",
            backend=self.name,
        )

    async def write_file(
        self,
        key: str,
        source_path: Path | str,
        *,
        content_type: str = "application/octet-stream",
    ) -> StoredObjectInfo:
        src = Path(source_path)

        def _read_chunks() -> Iterable[bytes]:
            with src.open("rb") as f:
                while data := f.read(DEFAULT_STREAM_CHUNK_BYTES):
                    yield data

        # Leer en trozos dentro de threadpool evitando cargar todo en memoria
        normalized = normalize_storage_key(key)
        target = self.resolve_path(normalized)

        def _copy_sync() -> int:
            target.parent.mkdir(parents=True, exist_ok=True)
            fd_handle = tempfile.NamedTemporaryFile(
                dir=target.parent, prefix=f".{target.name}.", suffix=".tmp", delete=False
            )
            tmp = Path(fd_handle.name)
            written = 0
            try:
                with src.open("rb") as inp:
                    while buf := inp.read(DEFAULT_STREAM_CHUNK_BYTES):
                        fd_handle.write(buf)
                        written += len(buf)
                fd_handle.flush()
                os.fsync(fd_handle.fileno())
                fd_handle.close()
                os.replace(tmp, target)
            except BaseException:
                fd_handle.close()
                tmp.unlink(missing_ok=True)
                raise
            return written

        size = await asyncio.to_thread(_copy_sync)
        return StoredObjectInfo(
            key=normalized,
            size_bytes=size,
            content_type=content_type or "application/octet-stream",
            backend=self.name,
        )

    async def open_stream(
        self,
        key: str,
        *,
        chunk_size: int = DEFAULT_STREAM_CHUNK_BYTES,
        byte_range: tuple[int, int | None] | None = None,
    ) -> AsyncGenerator[bytes, None]:
        target = self.resolve_path(key)

        def _open():
            if not target.is_file():
                raise StorageNotFoundError(f"Archivo no encontrado: {key}")
            size = target.stat().st_size
            handle = target.open("rb")
            start = 0
            remaining: int | None = None
            if byte_range is not None:
                start, end = byte_range
                if start < 0 or (end is not None and end < start):
                    handle.close()
                    raise StorageValidationError("Rango de bytes invalido")
                if start >= size and size > 0:
                    handle.close()
                    raise StorageValidationError("Rango fuera de los limites del archivo")
                handle.seek(start)
                if end is not None:
                    remaining = max(0, min(end, size - 1) - start + 1)
                else:
                    remaining = max(0, size - start)
            return handle, remaining

        handle, remaining = await asyncio.to_thread(_open)
        try:
            while True:
                to_read = chunk_size if remaining is None else min(chunk_size, remaining)
                if to_read <= 0:
                    break
                data = await asyncio.to_thread(handle.read, to_read)
                if not data:
                    break
                if remaining is not None:
                    remaining -= len(data)
                yield data
        finally:
            await asyncio.to_thread(handle.close)

    async def head(self, key: str) -> ObjectMetadata | None:
        normalized = normalize_storage_key(key)
        target = self.resolve_path(normalized)

        def _stat() -> int | None:
            if not target.is_file():
                return None
            return target.stat().st_size

        size = await asyncio.to_thread(_stat)
        if size is None:
            return None
        return ObjectMetadata(
            key=normalized,
            size_bytes=size,
            content_type="application/octet-stream",
            backend=self.name,
        )

    async def delete(self, key: str) -> bool:
        target = self.resolve_path(key)

        def _unlink() -> bool:
            if not target.exists():
                return False
            target.unlink()
            return True

        return await asyncio.to_thread(_unlink)

    async def delete_many(self, keys: Sequence[str]) -> int:
        deleted = 0
        for key in keys:
            if await self.delete(key):
                deleted += 1
        return deleted

    @asynccontextmanager
    async def local_temp_copy(
        self, key: str, *, suffix: str = ""
    ) -> AsyncIterator[Path]:
        target = self.resolve_path(key)
        exists = await asyncio.to_thread(target.is_file)
        if not exists:
            raise StorageNotFoundError(f"Archivo no encontrado: {key}")
        yield target

    @contextmanager
    def local_temp_copy_sync(
        self, key: str, *, suffix: str = ""
    ) -> Any:
        target = self.resolve_path(key)
        if not target.is_file():
            raise StorageNotFoundError(f"Archivo no encontrado: {key}")
        yield target

    # --- Multipart sobre .part en disco ---
    async def create_multipart_upload(
        self,
        key: str,
        *,
        content_type: str = "application/octet-stream",
        metadata: dict[str, str] | None = None,
    ) -> str:
        part_file = self.resolve_part_path(key)

        def _init() -> None:
            part_file.parent.mkdir(parents=True, exist_ok=True)
            if not part_file.exists():
                part_file.write_bytes(b"")

        await asyncio.to_thread(_init)
        return f"local-{uuid.uuid4().hex}"

    async def upload_part(
        self,
        key: str,
        upload_id: str,
        part_number: int,
        data: bytes | AsyncIterator[bytes] | Iterable[bytes],
        *,
        offset: int | None = None,
        max_bytes: int | None = None,
    ) -> UploadedPartInfo:
        if part_number < 1:
            raise StorageValidationError("part_number debe ser >= 1")
        part_file = self.resolve_part_path(key)

        def _open_rw():
            part_file.parent.mkdir(parents=True, exist_ok=True)
            if not part_file.exists():
                part_file.write_bytes(b"")
            fh = part_file.open("r+b")
            write_pos = offset if offset is not None else part_file.stat().st_size
            fh.seek(write_pos)
            return fh

        fh = await asyncio.to_thread(_open_rw)
        written = 0
        hasher = hashlib.md5()
        try:
            async for chunk in _iter_chunks(data):
                written += len(chunk)
                if max_bytes is not None and written > max_bytes:
                    raise StorageSizeLimitError("El trozo supera el tamano maximo permitido")
                hasher.update(chunk)
                await asyncio.to_thread(fh.write, chunk)
            await asyncio.to_thread(fh.flush)
        finally:
            await asyncio.to_thread(fh.close)

        return UploadedPartInfo(
            part_number=part_number,
            etag=f'"{hasher.hexdigest()}"',
            size_bytes=written,
        )

    async def list_parts(self, key: str, upload_id: str) -> list[UploadedPartInfo]:
        return []

    async def complete_multipart_upload(
        self,
        key: str,
        upload_id: str,
        parts: Sequence[UploadedPartInfo],
        *,
        expected_size: int | None = None,
    ) -> StoredObjectInfo:
        normalized = normalize_storage_key(key)
        part_file = self.resolve_part_path(normalized)
        final_file = self.resolve_path(normalized)

        def _finalize() -> int:
            if part_file.exists():
                with part_file.open("r+b") as fh:
                    if expected_size is not None:
                        if os.fstat(fh.fileno()).st_size < expected_size:
                            raise StorageNotFoundError("La subida no tiene todos los datos en disco")
                        fh.truncate(expected_size)
                    fh.flush()
                    os.fsync(fh.fileno())
                final_file.parent.mkdir(parents=True, exist_ok=True)
                os.replace(part_file, final_file)
            elif not final_file.exists():
                raise StorageNotFoundError("La subida no tiene datos en disco")
            return final_file.stat().st_size

        size = await asyncio.to_thread(_finalize)
        return StoredObjectInfo(
            key=normalized,
            size_bytes=size,
            content_type="application/octet-stream",
            backend=self.name,
        )

    async def abort_multipart_upload(self, key: str, upload_id: str) -> None:
        part_file = self.resolve_part_path(key)
        await asyncio.to_thread(part_file.unlink, True)

    async def list_multipart_uploads(
        self, prefix: str = ""
    ) -> list[RemoteMultipartUpload]:
        return []


# --------------------------------------------------------------------------- #
# Implementacion Neon Object Storage (S3 via boto3)
# --------------------------------------------------------------------------- #
def _is_not_found_error(exc: ClientError) -> bool:
    code = str(exc.response.get("Error", {}).get("Code", ""))
    status = exc.response.get("ResponseMetadata", {}).get("HTTPStatusCode")
    return status == 404 or code in {"404", "NoSuchKey", "NoSuchUpload", "NotFound"}


class S3StorageBackend(StorageBackend):
    """Almacenamiento S3 compatible con Neon Object Storage mediante boto3."""

    name = "s3"

    def __init__(
        self,
        *,
        bucket: str | None = None,
        client: Any | None = None,
        multipart_part_bytes: int | None = None,
    ) -> None:
        self._bucket = (bucket or settings.s3_bucket or "").strip()
        if not self._bucket:
            raise StorageBackendUnavailableError("Falta S3_BUCKET para usar almacenamiento S3")
        self._client = client if client is not None else _get_or_create_s3_client()
        default_part = settings.s3_multipart_part_mb * 1024 * 1024
        self._multipart_part_bytes = max(
            multipart_part_bytes if multipart_part_bytes is not None else default_part,
            1024 if client is not None else S3_MIN_PART_BYTES,
        )

    @property
    def bucket(self) -> str:
        return self._bucket

    async def write_stream(
        self,
        key: str,
        chunks: AsyncIterator[bytes] | Iterable[bytes],
        *,
        content_type: str = "application/octet-stream",
        max_bytes: int | None = None,
    ) -> StoredObjectInfo:
        normalized = normalize_storage_key(key)
        ctype = content_type or "application/octet-stream"
        part_limit = self._multipart_part_bytes

        def _new_spool():
            return tempfile.SpooledTemporaryFile(max_size=min(_MAX_SPOOL_BYTES, part_limit))

        buf = await asyncio.to_thread(_new_spool)
        buf_size = 0
        total_size = 0
        upload_id: str | None = None
        parts: list[UploadedPartInfo] = []
        part_number = 1

        async def _flush_part(spooled: Any, length: int, num: int) -> UploadedPartInfo:
            def _upload():
                spooled.seek(0)
                return self._client.upload_part(
                    Bucket=self._bucket,
                    Key=normalized,
                    UploadId=upload_id,
                    PartNumber=num,
                    Body=spooled,
                    ContentLength=length,
                )

            try:
                resp = await asyncio.to_thread(_upload)
            except (ClientError, BotoCoreError) as exc:
                raise StorageError(f"Error al subir parte S3 {num}: {exc}") from exc
            return UploadedPartInfo(
                part_number=num,
                etag=resp["ETag"],
                size_bytes=length,
            )

        try:
            async for chunk in _iter_chunks(chunks):
                view = memoryview(chunk)
                pos = 0
                while pos < len(view):
                    if buf_size == part_limit:
                        if upload_id is None:
                            upload_id = await self.create_multipart_upload(
                                normalized, content_type=ctype
                            )
                        parts.append(await _flush_part(buf, buf_size, part_number))
                        part_number += 1
                        await asyncio.to_thread(buf.close)
                        buf = await asyncio.to_thread(_new_spool)
                        buf_size = 0

                    space = part_limit - buf_size
                    take = min(space, len(view) - pos)
                    if max_bytes is not None and total_size + take > max_bytes:
                        raise StorageSizeLimitError("El archivo supera el tamano maximo permitido")
                    piece = bytes(view[pos : pos + take])
                    await asyncio.to_thread(buf.write, piece)
                    buf_size += take
                    total_size += take
                    pos += take

            if upload_id is None:
                def _put_single():
                    buf.seek(0)
                    return self._client.put_object(
                        Bucket=self._bucket,
                        Key=normalized,
                        Body=buf,
                        ContentLength=buf_size,
                        ContentType=ctype,
                    )

                try:
                    resp = await asyncio.to_thread(_put_single)
                except (ClientError, BotoCoreError) as exc:
                    raise StorageError(f"Error al escribir objeto S3 {normalized}: {exc}") from exc
                etag = resp.get("ETag")
            else:
                if buf_size > 0:
                    parts.append(await _flush_part(buf, buf_size, part_number))
                completed = await self.complete_multipart_upload(
                    normalized,
                    upload_id,
                    parts,
                    expected_size=total_size,
                )
                etag = completed.etag
        except BaseException:
            await asyncio.to_thread(buf.close)
            if upload_id is not None:
                try:
                    await self.abort_multipart_upload(normalized, upload_id)
                except Exception as abort_exc:  # noqa: BLE001
                    logger.warning("No se pudo abortar multipart S3 %s: %s", normalized, abort_exc)
            raise
        else:
            await asyncio.to_thread(buf.close)

        return StoredObjectInfo(
            key=normalized,
            size_bytes=total_size,
            content_type=ctype,
            backend=self.name,
            bucket=self._bucket,
            etag=etag,
        )

    async def write_file(
        self,
        key: str,
        source_path: Path | str,
        *,
        content_type: str = "application/octet-stream",
    ) -> StoredObjectInfo:
        src = Path(source_path)

        async def _file_chunks() -> AsyncIterator[bytes]:
            fh = await asyncio.to_thread(src.open, "rb")
            try:
                while True:
                    data = await asyncio.to_thread(fh.read, DEFAULT_STREAM_CHUNK_BYTES)
                    if not data:
                        break
                    yield data
            finally:
                await asyncio.to_thread(fh.close)

        return await self.write_stream(
            key, _file_chunks(), content_type=content_type
        )

    async def open_stream(
        self,
        key: str,
        *,
        chunk_size: int = DEFAULT_STREAM_CHUNK_BYTES,
        byte_range: tuple[int, int | None] | None = None,
    ) -> AsyncGenerator[bytes, None]:
        normalized = normalize_storage_key(key)
        params: dict[str, Any] = {"Bucket": self._bucket, "Key": normalized}
        if byte_range is not None:
            start, end = byte_range
            if start < 0 or (end is not None and end < start):
                raise StorageValidationError("Rango de bytes invalido")
            params["Range"] = f"bytes={start}-{end if end is not None else ''}"

        def _get():
            return self._client.get_object(**params)

        try:
            resp = await asyncio.to_thread(_get)
        except ClientError as exc:
            if _is_not_found_error(exc):
                raise StorageNotFoundError(f"Objeto no encontrado en S3: {normalized}") from exc
            raise StorageError(f"Error al leer objeto S3 {normalized}: {exc}") from exc
        except BotoCoreError as exc:
            raise StorageError(f"Error de conexion al leer S3 {normalized}: {exc}") from exc

        body = resp["Body"]
        try:
            while True:
                data = await asyncio.to_thread(body.read, chunk_size)
                if not data:
                    break
                yield data
        except BotoCoreError as exc:
            raise StorageError("No se pudo completar la lectura de S3") from exc
        finally:
            await asyncio.to_thread(body.close)

    async def head(self, key: str) -> ObjectMetadata | None:
        normalized = normalize_storage_key(key)

        def _head():
            return self._client.head_object(Bucket=self._bucket, Key=normalized)

        try:
            resp = await asyncio.to_thread(_head)
        except ClientError as exc:
            if _is_not_found_error(exc):
                return None
            raise StorageError(f"Error al consultar metadatos S3 {normalized}: {exc}") from exc
        except BotoCoreError as exc:
            raise StorageError(f"Error de conexion S3 head_object {normalized}: {exc}") from exc

        return ObjectMetadata(
            key=normalized,
            size_bytes=int(resp.get("ContentLength") or 0),
            content_type=str(resp.get("ContentType") or "application/octet-stream"),
            backend=self.name,
            bucket=self._bucket,
            etag=resp.get("ETag"),
        )

    async def delete(self, key: str) -> bool:
        normalized = normalize_storage_key(key)
        existed = await self.exists(normalized)

        def _del():
            return self._client.delete_object(Bucket=self._bucket, Key=normalized)

        try:
            await asyncio.to_thread(_del)
        except ClientError as exc:
            if _is_not_found_error(exc):
                return False
            raise StorageError(f"Error al borrar objeto S3 {normalized}: {exc}") from exc
        except BotoCoreError as exc:
            raise StorageError(f"Error de conexion al borrar S3 {normalized}: {exc}") from exc
        return existed

    async def delete_many(self, keys: Sequence[str]) -> int:
        normalized_keys = [normalize_storage_key(k) for k in keys]
        if not normalized_keys:
            return 0
        deleted = 0
        for idx in range(0, len(normalized_keys), 1000):
            batch = normalized_keys[idx : idx + 1000]

            def _del_batch(items: list[str] = batch):
                return self._client.delete_objects(
                    Bucket=self._bucket,
                    Delete={"Objects": [{"Key": k} for k in items], "Quiet": False},
                )

            try:
                resp = await asyncio.to_thread(_del_batch)
            except (ClientError, BotoCoreError) as exc:
                raise StorageError(f"Error en borrado por lotes S3: {exc}") from exc
            deleted += len(resp.get("Deleted") or [])
        return deleted

    @asynccontextmanager
    async def local_temp_copy(
        self, key: str, *, suffix: str = ""
    ) -> AsyncIterator[Path]:
        def _create_tmp() -> Path:
            fh = tempfile.NamedTemporaryFile(prefix="atl-s3-", suffix=suffix, delete=False)
            fh.close()
            return Path(fh.name)

        tmp_path = await asyncio.to_thread(_create_tmp)
        try:
            fh = await asyncio.to_thread(tmp_path.open, "wb")
            try:
                async for chunk in self.open_stream(key):
                    await asyncio.to_thread(fh.write, chunk)
                await asyncio.to_thread(fh.flush)
            finally:
                await asyncio.to_thread(fh.close)
            yield tmp_path
        finally:
            await asyncio.to_thread(tmp_path.unlink, True)

    @contextmanager
    def local_temp_copy_sync(
        self, key: str, *, suffix: str = ""
    ) -> Any:
        normalized = normalize_storage_key(key)
        try:
            resp = self._client.get_object(Bucket=self._bucket, Key=normalized)
        except ClientError as exc:
            if _is_not_found_error(exc):
                raise StorageNotFoundError(f"Objeto no encontrado en S3: {normalized}") from exc
            raise StorageError(f"Error al leer objeto S3 {normalized}: {exc}") from exc
        except BotoCoreError as exc:
            raise StorageError(f"Error de conexion S3 {normalized}: {exc}") from exc

        tmp_path = None
        try:
            with closing(resp["Body"]) as body, tempfile.NamedTemporaryFile(
                prefix="atl-s3-", suffix=suffix, delete=False
            ) as tmp:
                tmp_path = Path(tmp.name)
                try:
                    while data := body.read(DEFAULT_STREAM_CHUNK_BYTES):
                        tmp.write(data)
                except BotoCoreError as exc:
                    raise StorageError("No se pudo completar la copia local de S3") from exc
            yield tmp_path
        finally:
            if tmp_path is not None:
                tmp_path.unlink(missing_ok=True)

    # --- Multipart (Neon S3 compatible) ---
    async def create_multipart_upload(
        self,
        key: str,
        *,
        content_type: str = "application/octet-stream",
        metadata: dict[str, str] | None = None,
    ) -> str:
        normalized = normalize_storage_key(key)
        params: dict[str, Any] = {
            "Bucket": self._bucket,
            "Key": normalized,
            "ContentType": content_type or "application/octet-stream",
        }
        if metadata:
            params["Metadata"] = metadata

        def _create():
            return self._client.create_multipart_upload(**params)

        try:
            resp = await asyncio.to_thread(_create)
        except (ClientError, BotoCoreError) as exc:
            raise StorageError(f"No se pudo iniciar multipart S3 para {normalized}: {exc}") from exc
        return str(resp["UploadId"])

    async def upload_part(
        self,
        key: str,
        upload_id: str,
        part_number: int,
        data: bytes | AsyncIterator[bytes] | Iterable[bytes],
        *,
        offset: int | None = None,
        max_bytes: int | None = None,
    ) -> UploadedPartInfo:
        if part_number < 1 or part_number > 10000:
            raise StorageValidationError("part_number S3 debe estar entre 1 y 10000")
        normalized = normalize_storage_key(key)

        def _new_spool():
            return tempfile.SpooledTemporaryFile(max_size=_MAX_SPOOL_BYTES)

        buf = await asyncio.to_thread(_new_spool)
        written = 0
        try:
            async for chunk in _iter_chunks(data):
                written += len(chunk)
                if max_bytes is not None and written > max_bytes:
                    raise StorageSizeLimitError("El trozo supera el tamano maximo permitido")
                await asyncio.to_thread(buf.write, chunk)

            def _send():
                buf.seek(0)
                return self._client.upload_part(
                    Bucket=self._bucket,
                    Key=normalized,
                    UploadId=upload_id,
                    PartNumber=part_number,
                    Body=buf,
                    ContentLength=written,
                )

            try:
                resp = await asyncio.to_thread(_send)
            except (ClientError, BotoCoreError) as exc:
                raise StorageError(
                    f"Error al subir parte {part_number} de {normalized}: {exc}"
                ) from exc
        finally:
            await asyncio.to_thread(buf.close)

        return UploadedPartInfo(
            part_number=part_number,
            etag=str(resp["ETag"]),
            size_bytes=written,
        )

    async def list_parts(self, key: str, upload_id: str) -> list[UploadedPartInfo]:
        normalized = normalize_storage_key(key)
        parts: list[UploadedPartInfo] = []
        marker: int | None = None

        while True:
            def _list(next_marker: int | None = marker):
                params: dict[str, Any] = {
                    "Bucket": self._bucket,
                    "Key": normalized,
                    "UploadId": upload_id,
                }
                if next_marker is not None:
                    params["PartNumberMarker"] = next_marker
                return self._client.list_parts(**params)

            try:
                resp = await asyncio.to_thread(_list)
            except ClientError as exc:
                if _is_not_found_error(exc):
                    raise StorageNotFoundError(f"Subida multipart no encontrada: {upload_id}") from exc
                raise StorageError(f"Error al listar partes S3: {exc}") from exc
            except BotoCoreError as exc:
                raise StorageError(f"Error de conexion al listar partes S3: {exc}") from exc

            for item in resp.get("Parts") or []:
                parts.append(
                    UploadedPartInfo(
                        part_number=int(item["PartNumber"]),
                        etag=str(item["ETag"]),
                        size_bytes=int(item["Size"]),
                    )
                )
            if not resp.get("IsTruncated"):
                break
            marker = resp.get("NextPartNumberMarker")
            if marker is None:
                break

        return parts

    async def complete_multipart_upload(
        self,
        key: str,
        upload_id: str,
        parts: Sequence[UploadedPartInfo],
        *,
        expected_size: int | None = None,
    ) -> StoredObjectInfo:
        normalized = normalize_storage_key(key)
        ordered = sorted(parts, key=lambda p: p.part_number)
        if not ordered:
            raise StorageValidationError("No hay partes para completar la subida multipart")

        payload = {
            "Parts": [
                {"PartNumber": part.part_number, "ETag": part.etag}
                for part in ordered
            ]
        }

        def _complete():
            return self._client.complete_multipart_upload(
                Bucket=self._bucket,
                Key=normalized,
                UploadId=upload_id,
                MultipartUpload=payload,
            )

        try:
            resp = await asyncio.to_thread(_complete)
        except ClientError as exc:
            if _is_not_found_error(exc):
                raise StorageNotFoundError(f"Subida multipart no encontrada: {upload_id}") from exc
            raise StorageError(f"Error al completar multipart S3 {normalized}: {exc}") from exc
        except BotoCoreError as exc:
            raise StorageError(f"Error de conexion al completar S3 {normalized}: {exc}") from exc

        total = sum(p.size_bytes for p in ordered) if expected_size is None else expected_size
        return StoredObjectInfo(
            key=normalized,
            size_bytes=total,
            content_type="application/octet-stream",
            backend=self.name,
            bucket=self._bucket,
            etag=resp.get("ETag"),
        )

    async def abort_multipart_upload(self, key: str, upload_id: str) -> None:
        normalized = normalize_storage_key(key)

        def _abort():
            return self._client.abort_multipart_upload(
                Bucket=self._bucket, Key=normalized, UploadId=upload_id
            )

        try:
            await asyncio.to_thread(_abort)
        except ClientError as exc:
            if _is_not_found_error(exc):
                return
            raise StorageError(f"Error al abortar multipart S3 {normalized}: {exc}") from exc
        except BotoCoreError as exc:
            raise StorageError(f"Error de conexion al abortar S3 {normalized}: {exc}") from exc

    async def list_multipart_uploads(
        self, prefix: str = ""
    ) -> list[RemoteMultipartUpload]:
        uploads: list[RemoteMultipartUpload] = []
        key_marker: str | None = None
        upload_id_marker: str | None = None

        while True:
            def _list(km: str | None = key_marker, um: str | None = upload_id_marker):
                params: dict[str, Any] = {"Bucket": self._bucket}
                if prefix:
                    params["Prefix"] = prefix
                if km:
                    params["KeyMarker"] = km
                if um:
                    params["UploadIdMarker"] = um
                return self._client.list_multipart_uploads(**params)

            try:
                resp = await asyncio.to_thread(_list)
            except (ClientError, BotoCoreError) as exc:
                raise StorageError(f"Error al listar subidas multipart S3: {exc}") from exc

            for item in resp.get("Uploads") or []:
                uploads.append(
                    RemoteMultipartUpload(
                        key=str(item["Key"]),
                        upload_id=str(item["UploadId"]),
                        initiated_at=item.get("Initiated"),
                    )
                )
            if not resp.get("IsTruncated"):
                break
            key_marker = resp.get("NextKeyMarker")
            upload_id_marker = resp.get("NextUploadIdMarker")
            if not key_marker and not upload_id_marker:
                break

        return uploads

    async def generate_presigned_get_url(
        self,
        key: str,
        *,
        expires_in: int | None = None,
        filename: str | None = None,
        content_type: str | None = None,
    ) -> str:
        normalized = normalize_storage_key(key)
        params: dict[str, Any] = {"Bucket": self._bucket, "Key": normalized}
        if filename:
            safe_name = filename.replace('"', "")
            params["ResponseContentDisposition"] = f'attachment; filename="{safe_name}"'
        if content_type:
            params["ResponseContentType"] = content_type
        ttl = expires_in if expires_in is not None else settings.s3_presign_ttl_seconds
        return await asyncio.to_thread(
            self._client.generate_presigned_url,
            "get_object",
            Params=params,
            ExpiresIn=ttl,
        )


# --------------------------------------------------------------------------- #
# Enrutador y compatibilidad local/S3 (a prueba de reversiones)
# --------------------------------------------------------------------------- #
def get_storage_backend(
    backend_name: str | None = None,
    *,
    bucket: str | None = None,
    s3_client_factory: Callable[..., Any] | None = None,
) -> StorageBackend:
    """Devuelve la implementacion de almacenamiento indicada o la configurada por defecto."""
    target = (backend_name or settings.storage_backend or "local").strip().lower()
    if target == "local":
        return LocalStorageBackend()
    if target == "s3":
        client = _get_or_create_s3_client(factory=s3_client_factory)
        return S3StorageBackend(bucket=bucket or settings.s3_bucket, client=client)
    raise StorageValidationError(f"Backend de almacenamiento desconocido: {target}")


def attachment_location(record, path: str) -> StorageLocation:
    """Resolve legacy local paths and persisted S3 keys for chat and classwork."""
    return StorageLocation(
        backend=record.storage_backend or "local",
        key=normalize_storage_key(path),
        bucket=record.storage_bucket,
    )


def document_temp_copy(document: Document) -> AbstractContextManager[Path]:
    """Use inside the same worker as the parser so cancellation cannot leak copies."""
    location = document_location(document)
    backend = get_storage_backend(location.backend, bucket=location.bucket)
    return backend.local_temp_copy_sync(location.key)


async def read_document_bytes(document: Document, *, max_bytes: int) -> bytes:
    """Bounded read for consumers whose external APIs require bytes (images)."""
    if document.size_bytes > max_bytes:
        raise StorageSizeLimitError("El objeto supera el tamaño máximo de lectura")
    location = document_location(document)
    backend = get_storage_backend(location.backend, bucket=location.bucket)
    return await backend.read_bytes(location.key, max_bytes=max_bytes)


def document_location(document: Document) -> StorageLocation:
    backend = (getattr(document, "storage_backend", None) or "local").strip().lower()
    raw_key = getattr(document, "storage_key", None) or document.storage_path
    return StorageLocation(
        backend=backend,
        key=normalize_storage_key(raw_key),
        bucket=getattr(document, "storage_bucket", None),
    )


def session_location(session: UploadSession) -> StorageLocation:
    backend = (getattr(session, "storage_backend", None) or "local").strip().lower()
    raw_key = getattr(session, "storage_key", None) or session.storage_path
    return StorageLocation(
        backend=backend,
        key=normalize_storage_key(raw_key),
        bucket=getattr(session, "storage_bucket", None),
    )


def resolve_backend_for_document(
    document: Document,
    *,
    s3_client_factory: Callable[..., Any] | None = None,
) -> StorageBackend:
    """Resuelve el backend real del Document aunque STORAGE_BACKEND haya sido revertido."""
    loc = document_location(document)
    return get_storage_backend(
        loc.backend,
        bucket=loc.bucket,
        s3_client_factory=s3_client_factory,
    )


def resolve_backend_for_session(
    session: UploadSession,
    *,
    s3_client_factory: Callable[..., Any] | None = None,
) -> StorageBackend:
    """Resuelve el backend real de una UploadSession aunque STORAGE_BACKEND haya cambiado."""
    loc = session_location(session)
    return get_storage_backend(
        loc.backend,
        bucket=loc.bucket,
        s3_client_factory=s3_client_factory,
    )

