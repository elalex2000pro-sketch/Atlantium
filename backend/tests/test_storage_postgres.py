"""PostgreSQL 16 isolated migration, quota and storage recovery tests."""
from __future__ import annotations

import asyncio
import os
import uuid
from datetime import timedelta
from pathlib import Path

import httpx
import psycopg2
import pytest
import pytest_asyncio
from sqlalchemy import delete, func, select, update
from sqlalchemy.engine import make_url
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from test_storage_service import InMemoryS3Client

from alembic import command
from alembic.config import Config
from app.core.config import settings
from app.core.rate_limit import limiter
from app.core.security import create_access_token
from app.db.base import utcnow
from app.db.session import get_db
from app.main import app
from app.models.document import Document
from app.models.storage_cleanup import StorageCleanup
from app.models.upload_session import UploadSession
from app.models.user import User
from app.services import object_lifecycle, quota_service, storage_service, upload_service


def _require_pg_urls() -> tuple[str, str]:
    raw_async = os.environ.get("ATLANTIUM_STORAGE_TEST_POSTGRES")
    if not raw_async:
        pytest.skip("Requiere PostgreSQL aislado y ATLANTIUM_STORAGE_TEST_POSTGRES")
    url = make_url(raw_async)
    assert url.drivername == "postgresql+asyncpg"
    assert url.host in {"127.0.0.1", "::1"}
    assert url.database == "atlantium_storage_test"
    expected_sync_url = url.set(drivername="postgresql+psycopg2")
    sync_url = os.environ.get(
        "ATLANTIUM_STORAGE_TEST_POSTGRES_SYNC",
        expected_sync_url.render_as_string(hide_password=False),
    )
    assert make_url(sync_url) == expected_sync_url
    return raw_async, sync_url


def _alembic_config(sync_url: str) -> Config:
    backend_dir = Path(__file__).resolve().parents[1]
    cfg = Config(str(backend_dir / "alembic.ini"))
    cfg.set_main_option("script_location", str(backend_dir / "alembic"))
    cfg.set_main_option("sqlalchemy.url", sync_url)
    return cfg


def test_postgres_migration_from_0033_preserves_legacy_rows_and_indexes(monkeypatch: pytest.MonkeyPatch):
    _, sync_url = _require_pg_urls()
    url = make_url(sync_url)
    monkeypatch.setattr(settings, "database_url_sync", sync_url)
    cfg = _alembic_config(sync_url)

    uid = str(uuid.uuid4())
    doc_id = str(uuid.uuid4())
    sess_id = str(uuid.uuid4())
    conversation_id = str(uuid.uuid4())
    msg_id = str(uuid.uuid4())
    class_id = str(uuid.uuid4())
    assignment_id = str(uuid.uuid4())
    completion_id = str(uuid.uuid4())
    work_file_id = str(uuid.uuid4())

    def _connect():
        return psycopg2.connect(
            host=url.host,
            port=url.port,
            dbname=url.database,
            user=url.username,
            password=url.password,
        )

    with _connect() as conn, conn.cursor() as cur:
        cur.execute("SELECT to_regclass('alembic_version')")
        has_revision = cur.fetchone()[0] is not None
    if not has_revision:
        command.upgrade(cfg, "0033_gemini_timestamp_defaults")
    else:
        command.downgrade(cfg, "0033_gemini_timestamp_defaults")

    with _connect() as conn, conn.cursor() as cur:
        cur.execute(
            """INSERT INTO users
            (id, email, hashed_password, full_name, username, is_verified, timezone,
             token_version, ai_provider, created_at, updated_at)
            VALUES (%s, %s, 'unused', 'Legacy PG', %s, false, 'UTC', 0, 'local', now(), now())""",
            (uid, f"legacy-pg-{uid[:8]}@example.invalid", f"pg_leg_{uid[:10]}"),
        )
        cur.execute(
            """INSERT INTO documents
            (id, user_id, filename, content_type, size_bytes, storage_path, created_at, updated_at)
            VALUES (%s, %s, 'antiguo.pdf', 'application/pdf', 2048, 'u/g/antiguo.pdf', now(), now())""",
            (doc_id, uid),
        )
        cur.execute(
            """INSERT INTO upload_sessions
            (id, user_id, filename, content_type, size_bytes, received_bytes, chunk_size, status, storage_path, created_at, updated_at)
            VALUES (%s, %s, 'parcial-legacy.pdf', 'application/pdf', 4096, 1024, 1024, 'pending', 'u/g/parcial-legacy.pdf', now(), now())""",
            (sess_id, uid),
        )

        cur.execute(
            "INSERT INTO chat_conversations (id, kind, owner_id) VALUES (%s, 'group', %s)",
            (conversation_id, uid),
        )
        cur.execute(
            """INSERT INTO chat_messages
            (id, conversation_id, sender_id, content, attachment_path, attachment_size)
            VALUES (%s, %s, %s, '', %s, 5)""",
            (msg_id, conversation_id, uid, r"chat\old\notes.pdf"),
        )
        cur.execute(
            "INSERT INTO shared_classes (id, name, code, owner_id) VALUES (%s, 'Fixture', %s, %s)",
            (class_id, class_id[:6], uid),
        )
        cur.execute(
            """INSERT INTO class_assignments (id, class_id, created_by, title)
            VALUES (%s, %s, %s, 'Fixture')""",
            (assignment_id, class_id, uid),
        )
        cur.execute(
            """INSERT INTO class_assignment_completions (id, assignment_id, user_id)
            VALUES (%s, %s, %s)""",
            (completion_id, assignment_id, uid),
        )
        cur.execute(
            """INSERT INTO class_work_files (id, work_id, name, storage_path, size)
            VALUES (%s, %s, 'work.pdf', 'classwork/legacy', 5)""",
            (work_file_id, completion_id),
        )

    command.upgrade(cfg, "0035_storage_consumers")

    with _connect() as conn, conn.cursor() as cur:
        cur.execute(
            "SELECT filename, storage_path, storage_backend, storage_bucket, storage_key, etag FROM documents WHERE id = %s",
            (doc_id,),
        )
        assert cur.fetchone() == ("antiguo.pdf", "u/g/antiguo.pdf", "local", None, None, None)

        cur.execute(
            "SELECT filename, storage_backend, reserved_bytes, uploaded_parts::text, multipart_upload_id, idempotency_key, expires_at FROM upload_sessions WHERE id = %s",
            (sess_id,),
        )
        row = cur.fetchone()
        assert row is not None
        assert row[0] == "parcial-legacy.pdf"
        assert row[1] == "local"
        assert row[2] == 0
        assert row[3] == "[]"
        assert row[4] is None and row[5] is None and row[6] is None

        cur.execute(
            "SELECT storage_backend, storage_bucket, attachment_path FROM chat_messages WHERE id = %s",
            (msg_id,),
        )
        assert cur.fetchone() == ("local", None, r"chat\old\notes.pdf")
        cur.execute(
            "SELECT storage_backend, storage_bucket, storage_path FROM class_work_files WHERE id = %s",
            (work_file_id,),
        )
        assert cur.fetchone() == ("local", None, "classwork/legacy")

        # Multiples idempotency_key NULL permitidos por el indice parcial
        cur.execute(
            """INSERT INTO upload_sessions
            (id, user_id, filename, content_type, size_bytes, received_bytes, chunk_size, status, storage_path, created_at, updated_at)
            VALUES (%s, %s, 'otro-null.pdf', 'application/pdf', 512, 0, 1024, 'pending', 'u/g/otro-null.pdf', now(), now())""",
            (str(uuid.uuid4()), uid),
        )

        # Clave de idempotencia no nula repetida para el mismo usuario debe fallar
        cur.execute(
            """INSERT INTO upload_sessions
            (id, user_id, filename, content_type, size_bytes, received_bytes, chunk_size, status, storage_path, idempotency_key, created_at, updated_at)
            VALUES (%s, %s, 'idem-1.pdf', 'application/pdf', 512, 0, 1024, 'pending', 'u/g/idem1.pdf', 'dup-key', now(), now())""",
            (str(uuid.uuid4()), uid),
        )
        with pytest.raises(psycopg2.IntegrityError):
            cur.execute(
                """INSERT INTO upload_sessions
                (id, user_id, filename, content_type, size_bytes, received_bytes, chunk_size, status, storage_path, idempotency_key, created_at, updated_at)
                VALUES (%s, %s, 'idem-2.pdf', 'application/pdf', 512, 0, 1024, 'pending', 'u/g/idem2.pdf', 'dup-key', now(), now())""",
                (str(uuid.uuid4()), uid),
            )
        conn.rollback()

    # Verificar downgrade limpio a 0033 y regreso a 0035 sin perder filas previas
    command.downgrade(cfg, "0033_gemini_timestamp_defaults")
    with _connect() as conn, conn.cursor() as cur:
        cur.execute("SELECT filename, storage_path FROM documents WHERE id = %s", (doc_id,))
        assert cur.fetchone() == ("antiguo.pdf", "u/g/antiguo.pdf")
        cur.execute("SELECT filename, size_bytes FROM upload_sessions WHERE id = %s", (sess_id,))
        assert cur.fetchone() == ("parcial-legacy.pdf", 4096)

    command.upgrade(cfg, "0035_storage_consumers")
    with _connect() as conn, conn.cursor() as cur:
        cur.execute("DELETE FROM users WHERE id = %s", (uid,))
        cur.execute("DELETE FROM chat_conversations WHERE id = %s", (conversation_id,))
        cur.execute(
            """SELECT key, incomplete FROM storage_cleanup
            WHERE key IN (%s, %s, %s, %s)""",
            ("u/g/antiguo.pdf", "u/g/parcial-legacy.pdf", r"chat\old\notes.pdf", "classwork/legacy"),
        )
        assert set(cur.fetchall()) == {
            ("u/g/antiguo.pdf", False), ("u/g/parcial-legacy.pdf", True),
            (r"chat\old\notes.pdf", False), ("classwork/legacy", False),
        }



@pytest_asyncio.fixture
async def pg_env(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    async_url, sync_url = _require_pg_urls()
    monkeypatch.setattr(settings, "database_url_sync", sync_url)
    command.upgrade(_alembic_config(sync_url), "0035_storage_consumers")

    engine = create_async_engine(async_url)
    sessions = async_sessionmaker(engine, expire_on_commit=False, autoflush=False)
    created_users: list[uuid.UUID] = []

    async def override_db():
        async with sessions() as db:
            yield db

    async def create_user(prefix: str = "pg") -> tuple[uuid.UUID, dict[str, str]]:
        async with sessions.begin() as db:
            u = User(
                email=f"{prefix}-{uuid.uuid4()}@example.invalid",
                full_name="Test PG",
                hashed_password="unused",
            )
            db.add(u)
            await db.flush()
            created_users.append(u.id)
            return u.id, {"Authorization": f"Bearer {create_access_token(str(u.id))}"}

    monkeypatch.setattr(settings, "files_dir", str(tmp_path / "files"))
    app.dependency_overrides[get_db] = override_db
    limiter.reset()
    try:
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://test"
        ) as client:
            yield client, sessions, create_user
    finally:
        app.dependency_overrides.pop(get_db, None)
        async with sessions.begin() as db:
            if created_users:
                await db.execute(delete(User).where(User.id.in_(created_users)))
        await engine.dispose()


@pytest.mark.asyncio
async def test_postgres_quota_concurrency_advisory_lock_and_legacy_sessions(
    pg_env, monkeypatch: pytest.MonkeyPatch
):
    _, sessions, create_user = pg_env
    u1_id, _ = await create_user("pg_q1")
    u2_id, _ = await create_user("pg_q2")
    monkeypatch.setattr(settings, "storage_backend", "local")

    # Insertar sesion heredada (reserved_bytes=0, expires_at=None) de 40 bytes para u1
    async with sessions() as db:
        legacy_sess = UploadSession(
            user_id=u1_id,
            filename="legacy.pdf",
            content_type="application/pdf",
            size_bytes=40,
            received_bytes=10,
            chunk_size=1024,
            status="pending",
            storage_path=f"{u1_id}/general/legacy.pdf",
            storage_backend="local",
            reserved_bytes=0,
            expires_at=None,
        )
        db.add(legacy_sess)
        await db.commit()

        snap = await quota_service.get_usage_snapshot(db, u1_id)
        assert snap.user_reserved_bytes == 40

    limits = quota_service.StorageLimits(
        max_file_bytes=100,
        max_user_bytes=160,  # u1 ya tiene 40 heredados -> solo caben 2 x 60 = 120
        max_project_bytes=220,  # proyecto: 40 + 180 = 220 -> maximo 3 reservas de 60 entre ambos
    )

    async def try_reserve(uid: uuid.UUID, idx: int) -> bool:
        async with sessions() as db:
            try:
                await upload_service.create_upload_session(
                    db,
                    user_id=uid,
                    filename=f"conc-{uid}-{idx}.pdf",
                    size_bytes=60,
                    content_type="application/pdf",
                    limits=limits,
                )
                return True
            except quota_service.QuotaExceededError:
                return False
            except IntegrityError:
                return False

    # Concurrencia de u1 contra su cuota de usuario (4 intentos de 60B con 40B ya reservados)
    u1_results = await asyncio.gather(*(try_reserve(u1_id, i) for i in range(4)))
    assert u1_results.count(True) == 2
    assert u1_results.count(False) == 2

    # Concurrencia de u2 contra cuota global del proyecto (40 + 120 = 160 usados -> solo cabe 1 x 60)
    u2_results = await asyncio.gather(*(try_reserve(u2_id, i) for i in range(3)))
    assert u2_results.count(True) == 1
    assert u2_results.count(False) == 2

    async with sessions() as db:
        snap = await quota_service.get_usage_snapshot(db, u1_id)
        assert snap.user_total_bytes == 160
        assert snap.project_total_bytes == 220

        # Completar una sesion de u1 -> pasa de reserva a Document sin doble conteo
        sess_to_complete = (
            await db.execute(
                select(UploadSession).where(
                    UploadSession.user_id == u1_id,
                    UploadSession.reserved_bytes == 60,
                )
            )
        ).scalars().first()
        assert sess_to_complete is not None
        await upload_service.append_local_or_s3_chunk(
            db, sess_to_complete, index=0, data=b"p" * 60
        )
        doc, created = await upload_service.complete_upload_session(db, sess_to_complete)
        assert created is True
        assert doc.size_bytes == 60

        snap_after = await quota_service.get_usage_snapshot(db, u1_id)
        assert snap_after.user_committed_bytes == 60
        assert snap_after.user_reserved_bytes == 100  # 40 legacy + 60 otra sesion
        assert snap_after.user_total_bytes == 160
        assert snap_after.project_total_bytes == 220


@pytest.mark.asyncio
async def test_postgres_refresh_failure_and_concurrent_purge(
    pg_env, monkeypatch: pytest.MonkeyPatch
):
    client, sessions, create_user = pg_env
    uid, headers = await create_user("pg_refresh")
    fake = InMemoryS3Client(min_part_bytes=1024)
    monkeypatch.setattr(settings, "storage_backend", "s3")
    monkeypatch.setattr(settings, "s3_bucket", "atlantium-pg")
    monkeypatch.setattr(settings, "aws_endpoint_url_s3", "https://neon.example")
    monkeypatch.setattr(settings, "aws_access_key_id", "nak_dummy")
    monkeypatch.setattr(settings, "aws_secret_access_key", "nsk_dummy")
    monkeypatch.setattr(settings, "aws_region", "us-east-2")
    monkeypatch.setattr(storage_service, "_s3_client_factory", lambda **_: fake)

    orig_override = app.dependency_overrides[get_db]
    failed_once = False

    async def broken_refresh_db():
        nonlocal failed_once
        async for db in orig_override():
            orig_refresh = db.refresh

            async def _refresh(instance, *args, _orig=orig_refresh, **kwargs):
                nonlocal failed_once
                if isinstance(instance, Document) and not failed_once:
                    failed_once = True
                    raise RuntimeError("Fallo post-commit en PostgreSQL")
                return await _orig(instance, *args, **kwargs)

            db.refresh = _refresh  # type: ignore[method-assign]
            yield db

    app.dependency_overrides[get_db] = broken_refresh_db
    try:
        with pytest.raises(RuntimeError, match="Fallo post-commit en PostgreSQL"):
            await client.post(
                "/api/v1/files",
                headers=headers,
                files={"file": ("pg-ok.txt", b"bytes-en-s3", "text/plain")},
            )
    finally:
        app.dependency_overrides[get_db] = orig_override

    assert failed_once is True
    assert len(fake.objects) == 1
    async with sessions() as db:
        doc_count = await db.scalar(
            select(func.count()).select_from(Document).where(Document.user_id == uid)
        )
        assert doc_count == 1

    # Purge concurrente con FOR UPDATE SKIP LOCKED en PostgreSQL
    async with sessions() as db:
        s_exp = await upload_service.create_upload_session(
            db,
            user_id=uid,
            filename="pg-expired.pdf",
            size_bytes=200,
            content_type="application/pdf",
        )
        s_exp.expires_at = utcnow() - timedelta(minutes=2)
        await db.commit()

    async with sessions() as db1, sessions() as db2:
        r1, r2 = await asyncio.gather(
            upload_service.purge_stale_sessions(db1),
            upload_service.purge_stale_sessions(db2),
        )
        assert r1 + r2 == 1
        assert fake.multiparts == {}


@pytest.mark.asyncio
@pytest.mark.parametrize("failure", ["cancel", "commit_ack"])
async def test_postgres_multipart_finalization_is_safe(pg_env, monkeypatch, failure):
    _, sessions, create_user = pg_env
    uid, _ = await create_user("pg_finish")
    fake = InMemoryS3Client(min_part_bytes=1024)
    monkeypatch.setattr(settings, "storage_backend", "s3")
    monkeypatch.setattr(settings, "s3_bucket", "storage-test")
    monkeypatch.setattr(settings, "aws_endpoint_url_s3", "https://objects.example.invalid")
    monkeypatch.setattr(settings, "aws_access_key_id", "synthetic")
    monkeypatch.setattr(settings, "aws_secret_access_key", "synthetic")
    monkeypatch.setattr(settings, "aws_region", "us-east-2")
    monkeypatch.setattr(storage_service, "_s3_client_factory", lambda **_: fake)

    entered = asyncio.Event()
    release = asyncio.Event()
    backend = storage_service.S3StorageBackend
    original = backend.complete_multipart_upload

    async def remote_complete(self, *args, **kwargs):
        entered.set()
        if failure == "cancel":
            await release.wait()
        return await original(self, *args, **kwargs)

    monkeypatch.setattr(backend, "complete_multipart_upload", remote_complete)
    async with sessions() as writer, sessions() as canceller:
        upload = await upload_service.create_upload_session(
            writer, user_id=uid, filename="race.pdf", size_bytes=5
        )
        upload_id, key = upload.id, upload.storage_key
        await upload_service.append_local_or_s3_chunk(writer, upload, index=0, data=b"bytes")

        if failure == "commit_ack":
            commit = writer.commit

            async def lose_ack():
                await commit()
                if entered.is_set():
                    raise RuntimeError("commit acknowledgment lost")

            monkeypatch.setattr(writer, "commit", lose_ack)
            with pytest.raises(RuntimeError, match="acknowledgment lost"):
                await upload_service.complete_upload_session(writer, upload)
            monkeypatch.setattr(writer, "commit", commit)
            resumed = await canceller.get(UploadSession, upload_id)
            document, created = await upload_service.complete_upload_session(canceller, resumed)
            assert not created
        else:
            stale = await canceller.get(UploadSession, upload_id)
            completion = asyncio.create_task(upload_service.complete_upload_session(writer, upload))
            await asyncio.wait_for(entered.wait(), 5)
            cancellation = asyncio.create_task(upload_service.abort_upload_session(canceller, stale))
            try:
                done, _ = await asyncio.wait({cancellation}, timeout=0.25)
            finally:
                release.set()
                results = await asyncio.gather(completion, cancellation, return_exceptions=True)
            assert not done, results
            document, created = results[0]
            assert created
            assert results[1] is None

        assert document.storage_key == key
        assert ("storage-test", key) in fake.objects
        assert fake.multiparts == {}


@pytest.mark.asyncio
async def test_postgres_chat_and_documents_share_quota(pg_env, monkeypatch):
    client, sessions, create_user = pg_env
    uid, headers = await create_user("pg_cross_consumer")
    recipient_id, _ = await create_user("pg_recipient")
    monkeypatch.setattr(settings, "storage_backend", "local")
    monkeypatch.setattr(settings, "storage_max_user_mb", 1)
    conversation = await client.post("/api/v1/chat/conversations", headers=headers, json={
        "kind": "group", "title": "Synthetic", "member_ids": [str(recipient_id)],
    })
    assert conversation.status_code == 201, conversation.text
    chat_url = f"/api/v1/chat/conversations/{conversation.json()['id']}/messages"
    body = {"file": ("quota.pdf", b"v" * (600 * 1024), "application/pdf")}
    chat, document = await asyncio.gather(
        client.post(chat_url, headers=headers, files=body),
        client.post("/api/v1/files", headers=headers, files=body),
    )
    assert sorted([chat.status_code, document.status_code]) == [201, 413]
    assert len([p for p in Path(settings.files_dir).rglob("*") if p.is_file()]) == 1
    async with sessions() as db:
        snapshot = await quota_service.get_usage_snapshot(db, uid)
        assert snapshot.user_committed_bytes == 600 * 1024
        assert snapshot.user_reserved_bytes == 0


@pytest.mark.asyncio
async def test_postgres_deletion_preserves_alias_and_retries_remote_failure(pg_env, monkeypatch):
    client, sessions, create_user = pg_env
    uid, headers = await create_user("pg_cleanup")
    other_uid, other_headers = await create_user("pg_alias")
    fake = InMemoryS3Client()
    monkeypatch.setattr(settings, "storage_backend", "s3")
    monkeypatch.setattr(settings, "s3_bucket", "storage-test")
    monkeypatch.setattr(settings, "aws_endpoint_url_s3", "https://objects.example.invalid")
    monkeypatch.setattr(settings, "aws_access_key_id", "synthetic")
    monkeypatch.setattr(settings, "aws_secret_access_key", "synthetic")
    monkeypatch.setattr(settings, "aws_region", "us-east-2")
    monkeypatch.setattr(storage_service, "_s3_client_factory", lambda **_: fake)
    response = await client.post("/api/v1/files", headers=headers, files={
        "file": ("shared.txt", b"fixture", "text/plain"),
    })
    assert response.status_code == 201, response.text
    document_id = uuid.UUID(response.json()["id"])
    async with sessions.begin() as db:
        doc = await db.get(Document, document_id)
        assert doc.user_id == uid
        key = doc.storage_key
        alias_id = uuid.uuid4()
        db.add(Document(
            id=alias_id, user_id=other_uid, filename=doc.filename,
            storage_path=doc.storage_path, size_bytes=doc.size_bytes,
            storage_backend=doc.storage_backend, storage_bucket=doc.storage_bucket,
            storage_key=key,
        ))

    async with sessions() as db:
        snapshot = await quota_service.get_usage_snapshot(db, uid)
        assert snapshot.user_committed_bytes == len(b"fixture")
        assert snapshot.project_committed_bytes == len(b"fixture")

    first = await client.delete(f"/api/v1/files/{document_id}", headers=headers)
    assert first.status_code == 204, first.text
    second_path = f"/api/v1/files/{alias_id}"
    assert (await client.get(f"{second_path}/download", headers=other_headers)).content == b"fixture"
    fake.fail_on_operation["delete_object"] = fake._client_error(
        "SlowDown", "Synthetic network failure", "DeleteObject", 503
    )
    second = await client.delete(second_path, headers=other_headers)
    assert second.status_code == 204, second.text
    assert ("storage-test", key) in fake.objects
    async with sessions() as db:
        job = await db.scalar(select(StorageCleanup.id).where(StorageCleanup.key == key))
        assert job is not None
        fake.fail_on_operation.clear()
        await db.execute(
            update(StorageCleanup).where(StorageCleanup.id == job).values(available_at=utcnow())
        )
        await db.commit()
        assert await object_lifecycle.process_cleanup(db, job_id=job) == 1
    assert fake.objects == {}
