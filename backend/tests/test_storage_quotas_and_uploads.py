"""Pruebas aisladas de cuotas, concurrencia, multipart, idempotencia y compatibilidad."""
from __future__ import annotations

import asyncio
import uuid
from datetime import timedelta
from pathlib import Path

import pytest
from chat_test_server import create_test_app
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool
from test_chat_flow import account
from test_storage_service import InMemoryS3Client

from app.core.config import settings
from app.core.rate_limit import limiter
from app.db.base import Base, utcnow
from app.models.upload_session import UploadSession
from app.models.user import User
from app.services import quota_service, storage_service, upload_service


@pytest.fixture
def client(tmp_path: Path):
    limiter.reset()
    with TestClient(create_test_app(tmp_path)) as c:
        yield c


def test_default_limits_and_local_default_mode():
    # Por defecto en esta fase el almacenamiento debe seguir en modo local
    assert settings.storage_backend == "local"
    assert settings.max_upload_mb == 100
    assert settings.storage_max_user_mb == 200
    assert settings.storage_max_project_mb == 4096


def test_local_chunked_upload_resume_idempotency_and_no_double_counting(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
):
    headers, _, _ = account(client, "student_local")
    monkeypatch.setattr(settings, "max_upload_mb", 1)
    monkeypatch.setattr(settings, "upload_chunk_mb", 1)

    # Crear sesion con Idempotency-Key
    create_headers = {**headers, "Idempotency-Key": "idem-upload-1"}
    r1 = client.post(
        "/api/v1/files/uploads",
        headers=create_headers,
        json={"filename": "apuntes.pdf", "size_bytes": 1200, "content_type": "application/pdf"},
    )
    assert r1.status_code == 201, r1.text
    s1 = r1.json()

    # Reintento con la misma Idempotency-Key devuelve la misma sesion sin duplicar
    r2 = client.post(
        "/api/v1/files/uploads",
        headers=create_headers,
        json={"filename": "apuntes.pdf", "size_bytes": 1200, "content_type": "application/pdf"},
    )
    assert r2.status_code == 201, r2.text
    assert r2.json()["id"] == s1["id"]

    # Subir chunk
    chunk = b"%PDF-1.4-" + b"x" * (1200 - 9)
    put = client.put(
        f"/api/v1/files/uploads/{s1['id']}/chunk?index=0",
        headers={**headers, "Content-Type": "application/octet-stream"},
        content=chunk,
    )
    assert put.status_code == 200, put.text
    assert put.json()["received_bytes"] == 1200

    # Complete idempotente (dos veces devuelve el mismo Document)
    c1 = client.post(f"/api/v1/files/uploads/{s1['id']}/complete", headers=headers)
    assert c1.status_code == 201, c1.text
    c2 = client.post(f"/api/v1/files/uploads/{s1['id']}/complete", headers=headers)
    assert c2.status_code == 201, c2.text
    assert c1.json()["id"] == c2.json()["id"]

    # Descargar funciona
    dl = client.get(f"/api/v1/files/{c1.json()['id']}/download", headers=headers)
    assert dl.status_code == 200
    assert dl.content == chunk


@pytest.mark.asyncio
async def test_quota_limits_concurrency_and_no_double_counting(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    engine = create_async_engine(
        "sqlite+aiosqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    sessions = async_sessionmaker(engine, expire_on_commit=False, autoflush=False)

    monkeypatch.setattr(settings, "files_dir", str(tmp_path / "files"))
    monkeypatch.setattr(settings, "storage_backend", "local")

    # Limites pequenos para probar en bytes exactos
    limits = quota_service.StorageLimits(
        max_file_bytes=100,
        max_user_bytes=150,
        max_project_bytes=220,
    )

    async with sessions() as db:
        u1 = User(email="u1@test.local", hashed_password="x", username="u1_quota")
        u2 = User(email="u2@test.local", hashed_password="x", username="u2_quota")
        db.add_all([u1, u2])
        await db.commit()
        u1_id, u2_id = u1.id, u2.id

    # 1) Rechaza archivo > 100 bytes
    async with sessions() as db:
        with pytest.raises(quota_service.QuotaExceededError) as exc:
            await upload_service.create_upload_session(
                db,
                user_id=u1_id,
                filename="huge.pdf",
                size_bytes=101,
                content_type="application/pdf",
                limits=limits,
            )
        assert exc.value.scope == "file"

    # 2) Concurrencia: u1 intenta crear dos sesiones de 90 bytes a la vez (limite usuario 150)
    async def try_reserve(uid: uuid.UUID, idx: int) -> bool:
        async with sessions() as db:
            try:
                await upload_service.create_upload_session(
                    db,
                    user_id=uid,
                    filename=f"doc-{idx}.pdf",
                    size_bytes=90,
                    content_type="application/pdf",
                    limits=limits,
                )
                return True
            except quota_service.QuotaExceededError:
                return False

    results = await asyncio.gather(try_reserve(u1_id, 1), try_reserve(u1_id, 2))
    assert sorted(results) == [False, True]

    # 3) Completar la sesion de 90 bytes: NO debe contar doble (90 en Document + 0 reservado)
    async with sessions() as db:
        sess = (await db.execute(select(UploadSession).where(UploadSession.user_id == u1_id))).scalar_one()
        await upload_service.append_local_or_s3_chunk(
            db, sess, index=0, data=b"a" * 90
        )
        doc, newly_created = await upload_service.complete_upload_session(db, sess)
        assert newly_created is True
        assert doc.size_bytes == 90

        usage = await quota_service.get_usage_snapshot(db, u1_id)
        assert usage.user_committed_bytes == 90
        assert usage.user_reserved_bytes == 0
        assert usage.user_total_bytes == 90

        # Ahora u1 si puede subir otros 60 bytes (90 + 60 = 150 <= 150)
        s2 = await upload_service.create_upload_session(
            db,
            user_id=u1_id,
            filename="doc2.pdf",
            size_bytes=60,
            content_type="application/pdf",
            limits=limits,
        )
        assert s2.reserved_bytes == 60

    # 4) Cuota de proyecto (220 bytes): u1 usa 150 (90 + 60), u2 solo puede reservar <= 70
    async with sessions() as db:
        with pytest.raises(quota_service.QuotaExceededError) as exc:
            await upload_service.create_upload_session(
                db,
                user_id=u2_id,
                filename="u2-big.pdf",
                size_bytes=80,
                content_type="application/pdf",
                limits=limits,
            )
        assert exc.value.scope == "project"

        # Si u1 aborta s2 (60B), u2 ya puede reservar 80B (90 + 80 = 170 <= 220)
        s2_reload = await db.get(UploadSession, s2.id)
        assert s2_reload is not None
        await upload_service.abort_upload_session(db, s2_reload)

        s_u2 = await upload_service.create_upload_session(
            db,
            user_id=u2_id,
            filename="u2-ok.pdf",
            size_bytes=80,
            content_type="application/pdf",
            limits=limits,
        )
        assert s_u2.reserved_bytes == 80

    await engine.dispose()


@pytest.mark.asyncio
async def test_s3_multipart_upload_resume_cleanup_and_rollback_via_api(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    fake = InMemoryS3Client(min_part_bytes=1024)
    monkeypatch.setattr(settings, "storage_backend", "s3")
    monkeypatch.setattr(settings, "s3_bucket", "atlantium-bucket")
    monkeypatch.setattr(settings, "aws_endpoint_url_s3", "https://neon.example")
    monkeypatch.setattr(settings, "aws_access_key_id", "nak_dummy")
    monkeypatch.setattr(settings, "aws_secret_access_key", "nsk_dummy")
    monkeypatch.setattr(settings, "aws_region", "us-east-2")
    monkeypatch.setattr(settings, "upload_chunk_mb", 1)
    monkeypatch.setattr(upload_service, "S3_MIN_PART_BYTES", 1024)
    monkeypatch.setattr(
        storage_service,
        "_s3_client_factory",
        lambda **_: fake,
    )

    limiter.reset()
    with TestClient(create_test_app(tmp_path)) as c:
        headers, _, _ = account(c, "s3_student")
        # Forzar chunk_size pequeno en test creando sesion directamente via servicio o monkeypatch
        monkeypatch.setattr(upload_service, "chunk_size_bytes_for_backend", lambda _b: 1024)

        total_data = (b"A" * 1024) + (b"B" * 500)
        res = c.post(
            "/api/v1/files/uploads",
            headers={**headers, "Idempotency-Key": "s3-mpu-1"},
            json={
                "filename": "tema1.pdf",
                "size_bytes": len(total_data),
                "content_type": "application/pdf",
            },
        )
        assert res.status_code == 201, res.text
        upload_id = res.json()["id"]
        assert len(fake.multiparts) == 1

        # Subir parte 0 (1024 bytes)
        p0 = c.put(
            f"/api/v1/files/uploads/{upload_id}/chunk?index=0",
            headers=headers,
            content=total_data[:1024],
        )
        assert p0.status_code == 200, p0.text
        assert p0.json()["received_bytes"] == 1024

        # Simular reanudacion consultando estado
        st = c.get(f"/api/v1/files/uploads/{upload_id}", headers=headers)
        assert st.status_code == 200
        assert st.json()["received_bytes"] == 1024

        # Subir parte 1 (500 bytes, ultima parte)
        p1 = c.put(
            f"/api/v1/files/uploads/{upload_id}/chunk?index=1",
            headers=headers,
            content=total_data[1024:],
        )
        assert p1.status_code == 200, p1.text

        # Completar subida
        comp = c.post(f"/api/v1/files/uploads/{upload_id}/complete", headers=headers)
        assert comp.status_code == 201, comp.text
        doc_id = comp.json()["id"]
        assert fake.multiparts == {}

        # Simular REVERSION a storage_backend="local": el objeto S3 debe seguir siendo descargable y borrable!
        monkeypatch.setattr(settings, "storage_backend", "local")
        dl = c.get(f"/api/v1/files/{doc_id}/download", headers=headers)
        assert dl.status_code == 200
        assert dl.content == total_data

        # Borrar documento tambien lo borra de S3
        dlt = c.delete(f"/api/v1/files/{doc_id}", headers=headers)
        assert dlt.status_code == 204
        assert ("atlantium-bucket", f"{doc_id}") not in fake.objects
        assert fake.objects == {}


@pytest.mark.asyncio
async def test_purge_stale_and_orphan_s3_sessions(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    fake = InMemoryS3Client(min_part_bytes=1024)
    engine = create_async_engine(
        "sqlite+aiosqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    sessions = async_sessionmaker(engine, expire_on_commit=False, autoflush=False)

    monkeypatch.setattr(settings, "files_dir", str(tmp_path / "files"))
    monkeypatch.setattr(settings, "storage_backend", "s3")
    monkeypatch.setattr(settings, "s3_bucket", "atlantium-bucket")
    monkeypatch.setattr(settings, "aws_endpoint_url_s3", "https://neon.example")
    monkeypatch.setattr(settings, "aws_access_key_id", "nak_dummy")
    monkeypatch.setattr(settings, "aws_secret_access_key", "nsk_dummy")
    monkeypatch.setattr(settings, "aws_region", "us-east-2")
    monkeypatch.setattr(storage_service, "_s3_client_factory", lambda **_: fake)

    async with sessions() as db:
        u = User(email="clean@test.local", hashed_password="x", username="u_clean")
        db.add(u)
        await db.commit()

        sess = await upload_service.create_upload_session(
            db,
            user_id=u.id,
            filename="stale.pdf",
            size_bytes=500,
            content_type="application/pdf",
        )
        assert len(fake.multiparts) == 1

        # Crear una subida huerfana directa en S3 que no existe en BD
        fake.create_multipart_upload(Bucket="atlantium-bucket", Key="orphan/file.pdf")
        assert len(fake.multiparts) == 2

        # Expirar la sesion en BD
        sess.expires_at = utcnow() - timedelta(hours=1)
        await db.commit()

        purged = await upload_service.purge_stale_sessions(db)
        assert purged == 1
        # La sesion expirada aborto su multipart upload en S3
        assert len(fake.multiparts) == 1

        # Limpiar huerfanas en S3
        aborted_orphans = await upload_service.cleanup_orphan_s3_uploads(db)
        assert aborted_orphans == 1
        assert fake.multiparts == {}

        # Cuota liberada a 0
        count = (await db.execute(select(func.count()).select_from(UploadSession))).scalar_one()
        assert count == 0

    await engine.dispose()


@pytest.mark.asyncio
async def test_s3_reconciliation_and_complete_failure_recovery(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    fake = InMemoryS3Client(min_part_bytes=1024)
    engine = create_async_engine(
        "sqlite+aiosqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    sessions = async_sessionmaker(engine, expire_on_commit=False, autoflush=False)

    monkeypatch.setattr(settings, "files_dir", str(tmp_path / "files"))
    monkeypatch.setattr(settings, "storage_backend", "s3")
    monkeypatch.setattr(settings, "s3_bucket", "atlantium-bucket")
    monkeypatch.setattr(settings, "aws_endpoint_url_s3", "https://neon.example")
    monkeypatch.setattr(settings, "aws_access_key_id", "nak_dummy")
    monkeypatch.setattr(settings, "aws_secret_access_key", "nsk_dummy")
    monkeypatch.setattr(settings, "aws_region", "us-east-2")
    monkeypatch.setattr(upload_service, "chunk_size_bytes_for_backend", lambda _b: 1024)
    monkeypatch.setattr(storage_service, "_s3_client_factory", lambda **_: fake)

    async with sessions() as db:
        u = User(email="reconcile@test.local", hashed_password="x", username="u_reconcile")
        db.add(u)
        await db.commit()

        sess = await upload_service.create_upload_session(
            db,
            user_id=u.id,
            filename="crash.pdf",
            size_bytes=1500,
            content_type="application/pdf",
        )
        assert sess.multipart_upload_id is not None

        # Simular que parte 1 y parte 2 llegaron a S3 antes de caerse la BD
        fake.upload_part(
            Bucket="atlantium-bucket",
            Key=sess.storage_key,
            UploadId=sess.multipart_upload_id,
            PartNumber=1,
            Body=b"P" * 1024,
        )
        fake.upload_part(
            Bucket="atlantium-bucket",
            Key=sess.storage_key,
            UploadId=sess.multipart_upload_id,
            PartNumber=2,
            Body=b"Q" * 476,
        )

        reconciled = await upload_service.reconcile_upload_session(db, sess)
        assert reconciled.received_bytes == 1500
        assert len(reconciled.uploaded_parts) == 2

        # Simular fallo transitorio en CompleteMultipartUpload -> revierte a 'pending'
        fake.fail_on_operation["complete_multipart_upload"] = fake._client_error(
            "SlowDown", "Reduce rate", "CompleteMultipartUpload", 503
        )
        with pytest.raises(storage_service.StorageError):
            await upload_service.complete_upload_session(db, reconciled)
        await db.refresh(reconciled)
        assert reconciled.status == "pending"

        # Reintento tras recuperarse -> completa idempotentemente
        fake.fail_on_operation.pop("complete_multipart_upload", None)
        doc, created = await upload_service.complete_upload_session(db, reconciled)
        assert created is True
        assert doc.size_bytes == 1500
        assert doc.storage_backend == "s3"

    await engine.dispose()


def test_single_request_post_files_s3_and_quota_cleanup(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    fake = InMemoryS3Client(min_part_bytes=1024)
    monkeypatch.setattr(settings, "storage_backend", "s3")
    monkeypatch.setattr(settings, "s3_bucket", "atlantium-bucket")
    monkeypatch.setattr(settings, "aws_endpoint_url_s3", "https://neon.example")
    monkeypatch.setattr(settings, "aws_access_key_id", "nak_dummy")
    monkeypatch.setattr(settings, "aws_secret_access_key", "nsk_dummy")
    monkeypatch.setattr(settings, "aws_region", "us-east-2")
    monkeypatch.setattr(storage_service, "_s3_client_factory", lambda **_: fake)
    monkeypatch.setattr(
        quota_service,
        "get_storage_limits",
        lambda: quota_service.StorageLimits(
            max_file_bytes=100,
            max_user_bytes=120,
            max_project_bytes=500,
        ),
    )

    limiter.reset()
    with TestClient(create_test_app(tmp_path)) as c:
        headers, _, _ = account(c, "single_s3")
        ok = c.post(
            "/api/v1/files",
            headers=headers,
            files={"file": ("nota.txt", b"a" * 80, "text/plain")},
        )
        assert ok.status_code == 201, ok.text
        assert len(fake.objects) == 1

        # Supera cuota de usuario (80 + 60 = 140 > 120): no debe dejar objeto huerfano en S3
        over = c.post(
            "/api/v1/files",
            headers=headers,
            files={"file": ("extra.txt", b"b" * 60, "text/plain")},
        )
        assert over.status_code == 413
        assert len(fake.objects) == 1

