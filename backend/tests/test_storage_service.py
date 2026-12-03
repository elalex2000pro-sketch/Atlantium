"""Pruebas aisladas de la abstraccion de almacenamiento (local y Neon S3 simulado)."""
from __future__ import annotations

import asyncio
import hashlib
import io
import uuid
from pathlib import Path

import pytest
from botocore.exceptions import ClientError

from app.core.config import settings
from app.models.document import Document
from app.services.storage_service import (
    LocalStorageBackend,
    S3StorageBackend,
    StorageBackendUnavailableError,
    StorageNotFoundError,
    StorageSizeLimitError,
    StorageValidationError,
    UploadedPartInfo,
    build_neon_s3_client,
    normalize_storage_key,
    resolve_backend_for_document,
)


class FakeStreamingBody:
    """Simula StreamingBody de botocore con lectura por trozos y cierre verificable."""

    def __init__(self, data: bytes) -> None:
        self._buf = io.BytesIO(data)
        self.closed = False

    def read(self, amt: int | None = None) -> bytes:
        if self.closed:
            raise RuntimeError("StreamingBody ya cerrado")
        if amt is None:
            return self._buf.read()
        return self._buf.read(amt)

    def close(self) -> None:
        self.closed = True


class InMemoryS3Client:
    """Simulador S3 compatible con el subconjunto soportado por Neon Object Storage.

    Valida reglas clave de Neon/S3:
    - Sin ACL en PutObject / CreateMultipartUpload (Neon devuelve 501).
    - Partes no finales >= min_part_bytes en CompleteMultipartUpload.
    - Range requests en GetObject.
    - DeleteObjects hasta 1000 claves.
    """

    def __init__(self, *, min_part_bytes: int = 5 * 1024 * 1024) -> None:
        self.min_part_bytes = min_part_bytes
        self.objects: dict[tuple[str, str], dict] = {}
        self.multiparts: dict[str, dict] = {}
        self.calls: list[tuple[str, dict]] = []
        self.fail_on_operation: dict[str, Exception] = {}

    def _maybe_fail(self, op: str) -> None:
        exc = self.fail_on_operation.get(op)
        if exc is not None:
            raise exc

    def _client_error(self, code: str, message: str, op: str, status: int = 400) -> ClientError:
        return ClientError(
            {
                "Error": {"Code": code, "Message": message},
                "ResponseMetadata": {"HTTPStatusCode": status},
            },
            op,
        )

    def put_object(self, **kwargs):
        self.calls.append(("put_object", kwargs))
        self._maybe_fail("put_object")
        if "ACL" in kwargs:
            raise self._client_error("NotImplemented", "PutObjectAcl not supported", "PutObject", 501)
        bucket = kwargs["Bucket"]
        key = kwargs["Key"]
        body = kwargs["Body"]
        data = body.read() if hasattr(body, "read") else bytes(body)
        if "ContentLength" in kwargs and len(data) != kwargs["ContentLength"]:
            raise self._client_error("IncompleteBody", "Length mismatch", "PutObject", 400)
        etag = f'"{hashlib.md5(data).hexdigest()}"'
        self.objects[(bucket, key)] = {
            "data": data,
            "content_type": kwargs.get("ContentType", "application/octet-stream"),
            "etag": etag,
        }
        return {"ETag": etag}

    def head_object(self, **kwargs):
        self.calls.append(("head_object", kwargs))
        self._maybe_fail("head_object")
        obj = self.objects.get((kwargs["Bucket"], kwargs["Key"]))
        if obj is None:
            raise self._client_error("404", "Not Found", "HeadObject", 404)
        return {
            "ContentLength": len(obj["data"]),
            "ContentType": obj["content_type"],
            "ETag": obj["etag"],
        }

    def get_object(self, **kwargs):
        self.calls.append(("get_object", kwargs))
        self._maybe_fail("get_object")
        obj = self.objects.get((kwargs["Bucket"], kwargs["Key"]))
        if obj is None:
            raise self._client_error("NoSuchKey", "The specified key does not exist.", "GetObject", 404)
        data = obj["data"]
        range_header = kwargs.get("Range")
        if range_header:
            spec = range_header.removeprefix("bytes=")
            start_s, end_s = spec.split("-", 1)
            start = int(start_s)
            end = int(end_s) if end_s else len(data) - 1
            data = data[start : end + 1]
        return {
            "Body": FakeStreamingBody(data),
            "ContentLength": len(data),
            "ContentType": obj["content_type"],
            "ETag": obj["etag"],
        }

    def delete_object(self, **kwargs):
        self.calls.append(("delete_object", kwargs))
        self._maybe_fail("delete_object")
        self.objects.pop((kwargs["Bucket"], kwargs["Key"]), None)
        return {}

    def delete_objects(self, **kwargs):
        self.calls.append(("delete_objects", kwargs))
        self._maybe_fail("delete_objects")
        items = kwargs["Delete"]["Objects"]
        if len(items) > 1000:
            raise self._client_error("MalformedXML", "Max 1000 keys", "DeleteObjects", 400)
        deleted = []
        for entry in items:
            self.objects.pop((kwargs["Bucket"], entry["Key"]), None)
            deleted.append({"Key": entry["Key"]})
        return {"Deleted": deleted}

    def create_multipart_upload(self, **kwargs):
        self.calls.append(("create_multipart_upload", kwargs))
        self._maybe_fail("create_multipart_upload")
        if "ACL" in kwargs:
            raise self._client_error("NotImplemented", "ACL not supported", "CreateMultipartUpload", 501)
        upload_id = f"mpu-{uuid.uuid4().hex}"
        self.multiparts[upload_id] = {
            "bucket": kwargs["Bucket"],
            "key": kwargs["Key"],
            "content_type": kwargs.get("ContentType", "application/octet-stream"),
            "parts": {},
        }
        return {"UploadId": upload_id}

    def upload_part(self, **kwargs):
        self.calls.append(("upload_part", kwargs))
        self._maybe_fail("upload_part")
        upload_id = kwargs["UploadId"]
        mpu = self.multiparts.get(upload_id)
        if mpu is None or mpu["bucket"] != kwargs["Bucket"] or mpu["key"] != kwargs["Key"]:
            raise self._client_error("NoSuchUpload", "No such upload", "UploadPart", 404)
        part_number = int(kwargs["PartNumber"])
        body = kwargs["Body"]
        data = body.read() if hasattr(body, "read") else bytes(body)
        etag = f'"{hashlib.md5(data).hexdigest()}"'
        mpu["parts"][part_number] = {"data": data, "etag": etag, "size": len(data)}
        return {"ETag": etag}

    def list_parts(self, **kwargs):
        self.calls.append(("list_parts", kwargs))
        self._maybe_fail("list_parts")
        mpu = self.multiparts.get(kwargs["UploadId"])
        if mpu is None:
            raise self._client_error("NoSuchUpload", "No such upload", "ListParts", 404)
        marker = int(kwargs.get("PartNumberMarker") or 0)
        max_parts = int(kwargs.get("MaxParts") or 1000)
        ordered = sorted((num, meta) for num, meta in mpu["parts"].items() if num > marker)
        page = ordered[:max_parts]
        truncated = len(ordered) > max_parts
        return {
            "Parts": [
                {"PartNumber": num, "ETag": meta["etag"], "Size": meta["size"]}
                for num, meta in page
            ],
            "IsTruncated": truncated,
            "NextPartNumberMarker": page[-1][0] if truncated and page else None,
        }

    def complete_multipart_upload(self, **kwargs):
        self.calls.append(("complete_multipart_upload", kwargs))
        self._maybe_fail("complete_multipart_upload")
        upload_id = kwargs["UploadId"]
        mpu = self.multiparts.get(upload_id)
        if mpu is None:
            raise self._client_error("NoSuchUpload", "No such upload", "CompleteMultipartUpload", 404)
        parts = kwargs["MultipartUpload"]["Parts"]
        if not parts:
            raise self._client_error("MalformedXML", "Empty parts", "CompleteMultipartUpload", 400)
        assembled = bytearray()
        for idx, part in enumerate(parts):
            num = part["PartNumber"]
            stored = mpu["parts"].get(num)
            if stored is None or stored["etag"] != part["ETag"]:
                raise self._client_error("InvalidPart", f"Invalid part {num}", "CompleteMultipartUpload", 400)
            is_last = idx == len(parts) - 1
            if not is_last and stored["size"] < self.min_part_bytes:
                raise self._client_error("EntityTooSmall", f"Part {num} too small", "CompleteMultipartUpload", 400)
            assembled.extend(stored["data"])
        final = bytes(assembled)
        etag = f'"{hashlib.md5(final).hexdigest()}-{len(parts)}"'
        self.objects[(mpu["bucket"], mpu["key"])] = {
            "data": final,
            "content_type": mpu["content_type"],
            "etag": etag,
        }
        del self.multiparts[upload_id]
        return {"ETag": etag}

    def abort_multipart_upload(self, **kwargs):
        self.calls.append(("abort_multipart_upload", kwargs))
        self._maybe_fail("abort_multipart_upload")
        upload_id = kwargs["UploadId"]
        if upload_id not in self.multiparts:
            raise self._client_error("NoSuchUpload", "No such upload", "AbortMultipartUpload", 404)
        del self.multiparts[upload_id]
        return {}

    def list_multipart_uploads(self, **kwargs):
        self.calls.append(("list_multipart_uploads", kwargs))
        self._maybe_fail("list_multipart_uploads")
        prefix = kwargs.get("Prefix", "")
        uploads = [
            {"Key": mpu["key"], "UploadId": uid}
            for uid, mpu in self.multiparts.items()
            if mpu["bucket"] == kwargs["Bucket"] and mpu["key"].startswith(prefix)
        ]
        return {"Uploads": uploads, "IsTruncated": False}

    def generate_presigned_url(self, ClientMethod: str, Params: dict, ExpiresIn: int = 300) -> str:
        return f"https://fake-neon-s3.example/{Params['Bucket']}/{Params['Key']}?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Expires={ExpiresIn}"


async def _chunk_iter(chunks: list[bytes]):
    for chunk in chunks:
        await asyncio.sleep(0)
        yield chunk


def test_normalize_storage_key_rejects_traversal():
    assert normalize_storage_key("user\\folder\\doc.pdf") == "user/folder/doc.pdf"
    for bad in ["", "/", "/etc/passwd", "../secret.txt", "a/../../b", "a/\x00b"]:
        with pytest.raises(StorageValidationError):
            normalize_storage_key(bad)


def test_neon_s3_client_config_enforces_sigv4_path_style_and_checksums():
    client = build_neon_s3_client(
        endpoint_url="https://br-demo.storage.c-2.us-east-2.aws.neon.tech",
        region="us-east-2",
        access_key_id="nak_test_dummy",
        secret_access_key="nsk_test_dummy",
    )
    cfg = client._client_config
    assert cfg.signature_version == "s3v4"
    assert cfg.s3["addressing_style"] == "path"
    assert cfg.request_checksum_calculation == "when_required"
    assert cfg.response_checksum_validation == "when_required"
    assert client.meta.endpoint_url == "https://br-demo.storage.c-2.us-east-2.aws.neon.tech"


@pytest.mark.asyncio
async def test_local_backend_streaming_range_delete_and_temp_copy(tmp_path: Path):
    backend = LocalStorageBackend(base_dir=tmp_path)
    key = "u1/general/archivo.pdf"
    payload = b"0123456789ABCDEF" * 64

    info = await backend.write_stream(
        key,
        _chunk_iter([payload[:200], payload[200:700], payload[700:]]),
        content_type="application/pdf",
    )
    assert info.backend == "local"
    assert info.size_bytes == len(payload)
    assert await backend.exists(key)

    meta = await backend.head(key)
    assert meta is not None and meta.size_bytes == len(payload)

    collected = bytearray()
    async for chunk in backend.open_stream(key, chunk_size=128):
        collected.extend(chunk)
    assert bytes(collected) == payload

    ranged = bytearray()
    async for chunk in backend.open_stream(key, chunk_size=4, byte_range=(10, 19)):
        ranged.extend(chunk)
    assert bytes(ranged) == payload[10:20]

    async with backend.local_temp_copy(key, suffix=".pdf") as path:
        assert path == tmp_path / key
        assert path.read_bytes() == payload
    # En local no copia ni borra el archivo original al cerrar local_temp_copy
    assert (tmp_path / key).exists()

    assert await backend.delete(key) is True
    assert await backend.exists(key) is False
    assert await backend.delete(key) is False


@pytest.mark.asyncio
async def test_local_backend_write_stream_size_limit_cleans_temp_file(tmp_path: Path):
    backend = LocalStorageBackend(base_dir=tmp_path)
    key = "u1/general/too-big.bin"
    with pytest.raises(StorageSizeLimitError):
        await backend.write_stream(
            key,
            _chunk_iter([b"a" * 60, b"b" * 60]),
            max_bytes=100,
        )
    assert not await backend.exists(key)
    assert list((tmp_path / "u1" / "general").glob("*")) == []


@pytest.mark.asyncio
async def test_s3_backend_streaming_single_and_multipart_and_temp_copy():
    fake = InMemoryS3Client(min_part_bytes=1024)
    backend = S3StorageBackend(
        bucket="atlantium-test",
        client=fake,
        multipart_part_bytes=1024,
    )

    # Pequeno -> PutObject directo sin ACL
    small_key = "u1/general/small.txt"
    small_data = b"hola mundo s3"
    info_small = await backend.write_stream(
        small_key, _chunk_iter([small_data[:5], small_data[5:]]), content_type="text/plain"
    )
    assert info_small.backend == "s3"
    assert info_small.bucket == "atlantium-test"
    assert any(op == "put_object" for op, _ in fake.calls)
    assert not any(op == "create_multipart_upload" for op, _ in fake.calls)

    # Grande -> multipart streaming acotado en memoria
    big_key = "u1/general/big.bin"
    big_data = b"X" * 2500
    fake.calls.clear()
    info_big = await backend.write_stream(
        big_key,
        _chunk_iter([big_data[i : i + 400] for i in range(0, len(big_data), 400)]),
        content_type="application/octet-stream",
    )
    assert info_big.size_bytes == 2500
    ops = [op for op, _ in fake.calls]
    assert "create_multipart_upload" in ops
    assert ops.count("upload_part") == 3
    assert "complete_multipart_upload" in ops
    assert fake.multiparts == {}

    # Streaming read + range
    read_back = bytearray()
    async for chunk in backend.open_stream(big_key, chunk_size=512):
        read_back.extend(chunk)
    assert bytes(read_back) == big_data

    ranged = bytearray()
    async for chunk in backend.open_stream(small_key, chunk_size=4, byte_range=(5, 9)):
        ranged.extend(chunk)
    assert bytes(ranged) == b"mundo"

    # Copia temporal en disco y limpieza garantizada al salir
    temp_created: Path | None = None
    async with backend.local_temp_copy(big_key, suffix=".bin") as temp_path:
        temp_created = temp_path
        assert temp_path.exists()
        assert temp_path.read_bytes() == big_data
    assert temp_created is not None and not temp_created.exists()

    # Batch delete
    deleted_count = await backend.delete_many([small_key, big_key])
    assert deleted_count == 2
    assert await backend.exists(small_key) is False
    assert await backend.exists(big_key) is False


@pytest.mark.asyncio
async def test_s3_backend_aborts_multipart_on_partial_failure():
    fake = InMemoryS3Client(min_part_bytes=1024)
    backend = S3StorageBackend(bucket="atlantium-test", client=fake, multipart_part_bytes=1024)

    async def failing_stream():
        yield b"A" * 1024
        yield b"B" * 500
        raise RuntimeError("Fallo de red simulado a mitad de flujo")

    with pytest.raises(RuntimeError, match="Fallo de red simulado"):
        await backend.write_stream("u1/general/fail.bin", failing_stream())

    # La subida multipart debe quedar abortada en S3 sin partes huerfanas
    assert fake.multiparts == {}
    assert any(op == "abort_multipart_upload" for op, _ in fake.calls)
    assert await backend.exists("u1/general/fail.bin") is False


@pytest.mark.asyncio
async def test_s3_backend_manual_multipart_resume_and_list_parts():
    fake = InMemoryS3Client(min_part_bytes=1024)
    backend = S3StorageBackend(bucket="atlantium-test", client=fake, multipart_part_bytes=1024)
    key = "u1/course/video.mp4"

    upload_id = await backend.create_multipart_upload(key, content_type="video/mp4")
    p1 = await backend.upload_part(key, upload_id, 1, b"1" * 1024)
    p2 = await backend.upload_part(key, upload_id, 2, b"2" * 512)

    listed = await backend.list_parts(key, upload_id)
    assert [(p.part_number, p.etag, p.size_bytes) for p in listed] == [
        (1, p1.etag, 1024),
        (2, p2.etag, 512),
    ]

    info = await backend.complete_multipart_upload(
        key,
        upload_id,
        [UploadedPartInfo(2, p2.etag, 512), UploadedPartInfo(1, p1.etag, 1024)],
        expected_size=1536,
    )
    assert info.size_bytes == 1536
    assert await backend.read_bytes(key) == (b"1" * 1024) + (b"2" * 512)

    # Abort idempotente aunque ya no exista
    await backend.abort_multipart_upload(key, upload_id)


@pytest.mark.asyncio
async def test_rollback_compatibility_keeps_s3_objects_accessible_when_default_is_local(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    fake = InMemoryS3Client(min_part_bytes=1024)
    monkeypatch.setattr(settings, "files_dir", str(tmp_path))
    monkeypatch.setattr(settings, "storage_backend", "local")
    monkeypatch.setattr(settings, "s3_bucket", "atlantium-prod")
    monkeypatch.setattr(settings, "aws_endpoint_url_s3", "https://neon.example")
    monkeypatch.setattr(settings, "aws_access_key_id", "nak_dummy")
    monkeypatch.setattr(settings, "aws_secret_access_key", "nsk_dummy")
    monkeypatch.setattr(settings, "aws_region", "us-east-2")

    # 1) Documento antiguo local
    local_backend = LocalStorageBackend(base_dir=tmp_path)
    await local_backend.write_bytes("u1/general/old.txt", b"archivo-local-antiguo")
    old_doc = Document(
        id=uuid.uuid4(),
        user_id=uuid.uuid4(),
        filename="old.txt",
        content_type="text/plain",
        size_bytes=21,
        storage_path="u1/general/old.txt",
        storage_backend="local",
    )

    # 2) Documento subido cuando S3 estuvo activo y ahora se revirtio a local
    s3_backend = S3StorageBackend(bucket="atlantium-prod", client=fake)
    await s3_backend.write_bytes("u1/general/cloud.txt", b"objeto-s3-nuevo")
    s3_doc = Document(
        id=uuid.uuid4(),
        user_id=uuid.uuid4(),
        filename="cloud.txt",
        content_type="text/plain",
        size_bytes=15,
        storage_path="u1/general/cloud.txt",
        storage_backend="s3",
        storage_bucket="atlantium-prod",
        storage_key="u1/general/cloud.txt",
    )

    resolved_local = resolve_backend_for_document(old_doc)
    assert isinstance(resolved_local, LocalStorageBackend)
    assert await resolved_local.read_bytes("u1/general/old.txt") == b"archivo-local-antiguo"

    resolved_s3 = resolve_backend_for_document(s3_doc, s3_client_factory=lambda **_: fake)
    assert isinstance(resolved_s3, S3StorageBackend)
    assert await resolved_s3.read_bytes("u1/general/cloud.txt") == b"objeto-s3-nuevo"


def test_s3_document_without_credentials_raises_explicit_unavailable(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(settings, "aws_endpoint_url_s3", "")
    monkeypatch.setattr(settings, "aws_access_key_id", "")
    monkeypatch.setattr(settings, "aws_secret_access_key", "")
    monkeypatch.setattr(settings, "aws_region", "")
    doc = Document(
        id=uuid.uuid4(),
        user_id=uuid.uuid4(),
        filename="cloud.txt",
        content_type="text/plain",
        size_bytes=10,
        storage_path="u1/general/cloud.txt",
        storage_backend="s3",
        storage_bucket="atlantium-prod",
        storage_key="u1/general/cloud.txt",
    )
    with pytest.raises(StorageBackendUnavailableError):
        resolve_backend_for_document(doc)


@pytest.mark.asyncio
async def test_local_missing_file_raises_not_found(tmp_path: Path):
    backend = LocalStorageBackend(base_dir=tmp_path)
    with pytest.raises(StorageNotFoundError):
        async with backend.local_temp_copy("u1/general/missing.pdf"):
            pass


@pytest.mark.asyncio
async def test_s3_batch_delete_over_1000_keys_and_sync_temp_copy(tmp_path: Path):
    fake = InMemoryS3Client(min_part_bytes=1024)
    backend = S3StorageBackend(bucket="atlantium-test", client=fake)

    keys = [f"u1/batch/f-{i}.txt" for i in range(1005)]
    for k in keys:
        fake.objects[("atlantium-test", k)] = {
            "data": b"ok",
            "content_type": "text/plain",
            "etag": '"ok"',
        }

    with backend.local_temp_copy_sync(keys[0], suffix=".txt") as temp_p:
        assert temp_p.read_bytes() == b"ok"
    assert not temp_p.exists()

    deleted = await backend.delete_many(keys)
    assert deleted == 1005
    assert fake.objects == {}
    batch_calls = [c for op, c in fake.calls if op == "delete_objects"]
    assert len(batch_calls) == 2

