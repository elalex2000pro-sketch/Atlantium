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
        "get_storage_limits_for_backend",
        lambda _backend: quota_service.StorageLimits(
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


@pytest.mark.parametrize("backend_mode", ["local", "s3"])
def test_single_upload_refresh_failure_after_commit_preserves_object_and_document(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, backend_mode: str
):
    from app.db.session import get_db
    from app.models.document import Document

    fake = InMemoryS3Client(min_part_bytes=1024)
    monkeypatch.setattr(settings, "storage_backend", backend_mode)
    if backend_mode == "s3":
        monkeypatch.setattr(settings, "s3_bucket", "atlantium-bucket")
        monkeypatch.setattr(settings, "aws_endpoint_url_s3", "https://neon.example")
        monkeypatch.setattr(settings, "aws_access_key_id", "nak_dummy")
        monkeypatch.setattr(settings, "aws_secret_access_key", "nsk_dummy")
        monkeypatch.setattr(settings, "aws_region", "us-east-2")
        monkeypatch.setattr(storage_service, "_s3_client_factory", lambda **_: fake)

    limiter.reset()
    app = create_test_app(tmp_path)
    orig_get_db = app.dependency_overrides[get_db]
    refresh_failed = False

    async def failing_refresh_get_db():
        nonlocal refresh_failed
        async for session in orig_get_db():
            orig_refresh = session.refresh

            async def _refresh(instance, *args, _orig=orig_refresh, **kwargs):
                nonlocal refresh_failed
                if isinstance(instance, Document) and not refresh_failed:
                    refresh_failed = True
                    raise RuntimeError("Fallo simulado de db.refresh tras commit")
                return await _orig(instance, *args, **kwargs)

            session.refresh = _refresh  # type: ignore[method-assign]
            yield session

    app.dependency_overrides[get_db] = failing_refresh_get_db

    with TestClient(app, raise_server_exceptions=False) as c:
        headers, _, _ = account(c, f"refresh_{backend_mode}")
        res = c.post(
            "/api/v1/files",
            headers=headers,
            files={"file": ("apunte.txt", b"contenido-confirmado", "text/plain")},
        )
        assert res.status_code == 500
        assert refresh_failed is True

        # El Document quedo confirmado en BD y el archivo NO se elimino de local ni S3
        listed = c.get("/api/v1/files", headers=headers)
        assert listed.status_code == 200
        docs = listed.json()
        assert len(docs) == 1
        doc_id = docs[0]["id"]

        dl = c.get(f"/api/v1/files/{doc_id}/download", headers=headers)
        assert dl.status_code == 200
        assert dl.content == b"contenido-confirmado"
        if backend_mode == "s3":
            assert len(fake.objects) == 1


def test_s3_effective_limits_with_inherited_render_max_upload_mb(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    fake = InMemoryS3Client(min_part_bytes=1024)
    # Render mantiene MAX_UPLOAD_MB=20480 en entorno heredado
    monkeypatch.setattr(settings, "max_upload_mb", 20480)
    monkeypatch.setattr(settings, "s3_max_upload_mb", 1)
    monkeypatch.setattr(settings, "storage_max_user_mb", 200)
    monkeypatch.setattr(settings, "storage_max_project_mb", 4096)
    monkeypatch.setattr(settings, "s3_bucket", "atlantium-bucket")
    monkeypatch.setattr(settings, "aws_endpoint_url_s3", "https://neon.example")
    monkeypatch.setattr(settings, "aws_access_key_id", "nak_dummy")
    monkeypatch.setattr(settings, "aws_secret_access_key", "nsk_dummy")
    monkeypatch.setattr(settings, "aws_region", "us-east-2")
    monkeypatch.setattr(storage_service, "_s3_client_factory", lambda **_: fake)

    # En modo local, MAX_UPLOAD_MB=20480 sigue respetandose sin romperse
    monkeypatch.setattr(settings, "storage_backend", "local")
    assert quota_service.get_storage_limits().max_file_bytes == 20480 * 1024 * 1024

    # En modo S3, el limite efectivo por archivo queda acotado por s3_max_upload_mb (100 MB por defecto; aqui 1 MB)
    monkeypatch.setattr(settings, "storage_backend", "s3")
    assert quota_service.get_storage_limits().max_file_bytes == 1 * 1024 * 1024

    # Por defecto (s3_max_upload_mb=100), con MAX_UPLOAD_MB=20480 el limite S3 es 100 MB
    monkeypatch.setattr(settings, "s3_max_upload_mb", 100)
    assert quota_service.get_storage_limits().max_file_bytes == 100 * 1024 * 1024
    monkeypatch.setattr(settings, "s3_max_upload_mb", 1)

    limiter.reset()
    with TestClient(create_test_app(tmp_path)) as c:
        headers, _, _ = account(c, "render_limits")
        over_payload = b"Z" * (1024 * 1024 + 10)

        # Rechaza > 1 MB en S3 tanto en subida directa como en sesion por trozos
        r_single = c.post(
            "/api/v1/files",
            headers=headers,
            files={"file": ("grande.pdf", over_payload, "application/pdf")},
        )
        assert r_single.status_code == 413
        assert "1 MB" in r_single.json()["detail"]
        assert fake.objects == {}

        r_chunked = c.post(
            "/api/v1/files/uploads",
            headers=headers,
            json={"filename": "grande.pdf", "size_bytes": len(over_payload)},
        )
        assert r_chunked.status_code == 413
        assert "1 MB" in r_chunked.json()["detail"]

        # En modo local con MAX_UPLOAD_MB=20480 ese mismo archivo de >1 MB si se permite
        monkeypatch.setattr(settings, "storage_backend", "local")
        r_local = c.post(
            "/api/v1/files",
            headers=headers,
            files={"file": ("local-ok.pdf", over_payload, "application/pdf")},
        )
        assert r_local.status_code == 201, r_local.text


@pytest.mark.asyncio
async def test_expired_session_rejected_and_partial_complete_failure_cleaned(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    from app.models.document import Document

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
        u = User(email="partial@test.local", hashed_password="x", username="u_partial")
        db.add(u)
        await db.commit()
        uid = u.id

    # 1) Sesion caducada no puede subir trozos ni completarse (evita bypass de cuota)
    async with sessions() as db:
        expired_sess = await upload_service.create_upload_session(
            db,
            user_id=uid,
            filename="caducada.pdf",
            size_bytes=500,
            content_type="application/pdf",
        )
        expired_sess.expires_at = utcnow() - timedelta(minutes=5)
        await db.commit()

        with pytest.raises(upload_service.UploadStateError):
            await upload_service.append_local_or_s3_chunk(
                db, expired_sess, index=0, data=b"x" * 500
            )
        await db.refresh(expired_sess)
        assert expired_sess.status == "expired"
        assert expired_sess.reserved_bytes == 0
        assert fake.multiparts == {}

        # Sesion con trozos subidos que caduca antes de /complete tampoco puede completarse
        expired_ready = await upload_service.create_upload_session(
            db,
            user_id=uid,
            filename="caducada-completa.pdf",
            size_bytes=500,
            content_type="application/pdf",
        )
        await upload_service.append_local_or_s3_chunk(
            db, expired_ready, index=0, data=b"k" * 500
        )
        expired_ready.expires_at = utcnow() - timedelta(minutes=1)
        await db.commit()

        with pytest.raises(upload_service.UploadStateError):
            await upload_service.complete_upload_session(db, expired_ready)
        await db.refresh(expired_ready)
        assert expired_ready.status == "expired"
        assert expired_ready.reserved_bytes == 0
        assert fake.multiparts == {}
        assert fake.objects == {}

    # 2) Un fallo al publicar conserva el objeto para reintentar o cancelar.
    async with sessions() as db:
        s2 = await upload_service.create_upload_session(
            db,
            user_id=uid,
            filename="commit-fail.pdf",
            size_bytes=600,
            content_type="application/pdf",
        )
        await upload_service.append_local_or_s3_chunk(db, s2, index=0, data=b"y" * 600)

        orig_commit = db.commit
        fail_next_commit = False

        async def _flaky_commit():
            nonlocal fail_next_commit
            if fail_next_commit:
                fail_next_commit = False
                raise RuntimeError("Fallo simulado de commit tras complete_multipart_upload")
            return await orig_commit()

        db.commit = _flaky_commit  # type: ignore[method-assign]

        orig_flush = db.flush

        async def _arm_commit_failure(*args, **kwargs):
            nonlocal fail_next_commit
            await orig_flush(*args, **kwargs)
            fail_next_commit = True

        db.flush = _arm_commit_failure  # type: ignore[method-assign]

        s2_id = s2.id
        with pytest.raises(RuntimeError, match="Fallo simulado de commit"):
            await upload_service.complete_upload_session(db, s2)

        db.commit = orig_commit  # type: ignore[method-assign]
        db.flush = orig_flush  # type: ignore[method-assign]

        assert len(fake.objects) == 1
        assert fake.multiparts == {}
        s2_db = await db.get(UploadSession, s2_id)
        assert s2_db is not None
        assert s2_db.status == "pending"
        assert s2_db.reserved_bytes == 600
        await upload_service.abort_upload_session(db, s2_db)
        assert fake.objects == {}
        snap = await quota_service.get_usage_snapshot(db, uid)
        assert snap.user_total_bytes == 0

    # 3) Fallo de db.refresh tras db.commit() en complete_upload_session conserva Document y objeto S3
    async with sessions() as db:
        s_ok = await upload_service.create_upload_session(
            db,
            user_id=uid,
            filename="refresh-complete.pdf",
            size_bytes=400,
            content_type="application/pdf",
        )
        await upload_service.append_local_or_s3_chunk(db, s_ok, index=0, data=b"r" * 400)
        orig_refresh = db.refresh

        async def _fail_doc_refresh(instance, *args, **kwargs):
            if isinstance(instance, Document):
                raise RuntimeError("Fallo refresh tras commit en complete")
            return await orig_refresh(instance, *args, **kwargs)

        db.refresh = _fail_doc_refresh  # type: ignore[method-assign]
        with pytest.raises(RuntimeError, match="Fallo refresh tras commit"):
            await upload_service.complete_upload_session(db, s_ok)
        db.refresh = orig_refresh  # type: ignore[method-assign]

        assert len(fake.objects) == 1
        snap_ok = await quota_service.get_usage_snapshot(db, uid)
        assert snap_ok.user_committed_bytes == 400
        assert snap_ok.user_reserved_bytes == 0

    # 4) purge_stale_sessions concurrente no lanza StaleDataError ni duplica conteo
    async with sessions() as db:
        s3 = await upload_service.create_upload_session(
            db,
            user_id=uid,
            filename="stale-race.pdf",
            size_bytes=300,
            content_type="application/pdf",
        )
        s3.expires_at = utcnow() - timedelta(minutes=1)
        await db.commit()

    async with sessions() as db_a, sessions() as db_b:
        c_a, c_b = await asyncio.gather(
            upload_service.purge_stale_sessions(db_a),
            upload_service.purge_stale_sessions(db_b),
        )
        assert c_a + c_b == 3

    await engine.dispose()


