"""GET /files/usage: cuota efectiva y consumo por modulo con datos sinteticos."""
import uuid

import pytest
from chat_test_server import create_test_app
from fastapi.testclient import TestClient
from sqlalchemy import select
from test_chat_flow import account, direct

from app.core.rate_limit import limiter
from app.db.session import get_db
from app.models.chat import ChatMessage
from app.models.document import Document
from app.services import quota_service
from app.services.quota_service import StorageLimits

URL = "/api/v1/files/usage"
MB = 1024 * 1024


@pytest.fixture
def client(tmp_path):
    limiter.reset()
    with TestClient(create_test_app(tmp_path)) as client:
        yield client


@pytest.fixture
def limits(monkeypatch):
    def apply(file=200 * MB, user=500 * MB, project=4096 * MB):
        value = StorageLimits(max_file_bytes=file, max_user_bytes=user, max_project_bytes=project)
        monkeypatch.setattr(quota_service, "get_storage_limits", lambda: value)

    apply()
    return apply


def upload(client, headers, name, size):
    response = client.post(
        "/api/v1/files", headers=headers, files={"file": (name, b"x" * size, "text/plain")}
    )
    assert response.status_code == 201, response.text
    return response.json()


def db_call(client, work):
    async def run():
        async for db in client.app.dependency_overrides[get_db]():
            return await work(db)

    return client.portal.call(run)


def test_requires_authentication(client, limits):
    assert client.get(URL).status_code == 401


def test_empty_account_uses_configured_limits(client, limits):
    limits(file=3 * MB, user=7 * MB, project=100 * MB)
    headers, _, _ = account(client, "empty")
    body = client.get(URL, headers=headers).json()
    assert body["used_bytes"] == body["reserved_bytes"] == 0
    assert body["limit_bytes"] == 7 * MB
    assert body["available_bytes"] == 7 * MB
    assert body["max_file_bytes"] == 3 * MB
    assert body["limiting_scope"] == "user"
    assert body["over_quota"] is False
    assert body["modules"] == {"documents_bytes": 0, "chat_bytes": 0, "classes_bytes": 0}
    assert set(body) == {
        "used_bytes", "reserved_bytes", "available_bytes", "limit_bytes",
        "max_file_bytes", "limiting_scope", "over_quota", "modules",
    }


def test_modules_sum_to_quota_without_double_counting(client, limits):
    alice, alice_profile, _ = account(client, "alice")
    bob, bob_profile, _ = account(client, "bob")
    upload(client, alice, "a.txt", 1000)
    doc = upload(client, alice, "b.txt", 500)

    chat = direct(client, alice, bob_profile["username"])
    sent = client.post(
        f"/api/v1/chat/conversations/{chat}/messages", headers=alice,
        files={"file": ("c.txt", b"y" * 700, "text/plain")},
    )
    assert sent.status_code == 201, sent.text

    async def seed(db):
        user_id = uuid.UUID(alice_profile["id"])
        message = (await db.execute(select(ChatMessage).where(
            ChatMessage.attachment_path.is_not(None)))).scalar_one()
        original = await db.get(Document, uuid.UUID(doc["id"]))
        # Referencia duplicada: otro Document apunta al mismo objeto y a la adjunta del chat.
        for path, backend, size in (
            (original.storage_path, original.storage_backend, original.size_bytes),
            (message.attachment_path, "local", 700),
        ):
            db.add(Document(
                user_id=user_id, filename="ref.txt", size_bytes=size, storage_path=path,
                storage_backend=backend,
            ))
        db.add(Document(
            user_id=user_id, filename="aula.txt", size_bytes=300, storage_path="aula/solo.txt",
            storage_backend="local", class_id=None,
        ))
        await db.commit()

    db_call(client, seed)
    body = client.get(URL, headers=alice).json()
    modules = body["modules"]
    # 1000 + 500 documentos; el objeto del chat se atribuye a Documentos al compartirse.
    assert modules["documents_bytes"] + modules["chat_bytes"] + modules["classes_bytes"] == body[
        "used_bytes"
    ]
    assert body["used_bytes"] == 1000 + 500 + 700 + 300
    assert modules["documents_bytes"] == 1000 + 500 + 700 + 300
    assert modules["chat_bytes"] == 0

    # Aislamiento: Bob no ve consumo de Alice.
    other = client.get(URL, headers=bob).json()
    assert other["used_bytes"] == 0 and other["modules"]["documents_bytes"] == 0
    assert bob_profile["id"] != alice_profile["id"]


def test_chat_only_and_class_usage_are_separated(client, limits):
    alice, profile, _ = account(client, "carol")
    bob, bob_profile, _ = account(client, "dave")
    chat = direct(client, alice, bob_profile["username"])
    assert client.post(
        f"/api/v1/chat/conversations/{chat}/messages", headers=alice,
        files={"file": ("c.txt", b"y" * 700, "text/plain")},
    ).status_code == 201
    klass = client.post("/api/v1/classes", headers=alice, json={"name": "Aula"}).json()

    async def seed(db):
        db.add(Document(
            user_id=uuid.UUID(profile["id"]), filename="aula.txt", size_bytes=250,
            storage_path="aula/x.txt", storage_backend="local",
            class_id=uuid.UUID(klass["id"]),
        ))
        await db.commit()

    db_call(client, seed)
    body = client.get(URL, headers=alice).json()
    assert body["modules"] == {"documents_bytes": 0, "chat_bytes": 700, "classes_bytes": 250}
    assert body["used_bytes"] == 950
    # El receptor no paga el adjunto del emisor.
    assert client.get(URL, headers=bob).json()["used_bytes"] == 0


def test_pending_reservation_and_refresh_after_delete(client, limits):
    limits(file=5000, user=10_000, project=100_000)
    headers, _, _ = account(client, "erin")
    doc = upload(client, headers, "a.txt", 1000)
    created = client.post(
        "/api/v1/files/uploads", headers=headers,
        json={"filename": "big.txt", "size_bytes": 2500, "content_type": "text/plain"},
    )
    assert created.status_code == 201, created.text
    body = client.get(URL, headers=headers).json()
    assert (body["used_bytes"], body["reserved_bytes"]) == (1000, 2500)
    assert body["available_bytes"] == 10_000 - 3500

    assert client.delete(f"/api/v1/files/{doc['id']}", headers=headers).status_code == 204
    after = client.get(URL, headers=headers).json()
    assert (after["used_bytes"], after["reserved_bytes"]) == (0, 2500)
    assert after["available_bytes"] == 10_000 - 2500


def test_partial_full_and_over_quota_states(client, limits):
    limits(file=5000, user=2000, project=100_000)
    headers, profile, _ = account(client, "frank")
    upload(client, headers, "a.txt", 1500)
    partial = client.get(URL, headers=headers).json()
    assert (partial["available_bytes"], partial["over_quota"]) == (500, False)

    upload(client, headers, "b.txt", 500)
    full = client.get(URL, headers=headers).json()
    assert (full["available_bytes"], full["over_quota"]) == (0, False)

    async def overflow(db):
        db.add(Document(
            user_id=uuid.UUID(profile["id"]), filename="x.txt", size_bytes=400,
            storage_path="extra/x.txt", storage_backend="local",
        ))
        await db.commit()

    db_call(client, overflow)
    over = client.get(URL, headers=headers).json()
    assert over["over_quota"] is True
    assert over["available_bytes"] == 0
    assert over["used_bytes"] == 2400 and over["limit_bytes"] == 2000


def test_project_space_reduces_effective_limit(client, limits):
    limits(file=5000, user=2000, project=3000)
    first, _, _ = account(client, "gina")
    second, _, _ = account(client, "hugo")
    upload(client, first, "a.txt", 1800)
    upload(client, second, "b.txt", 500)
    body = client.get(URL, headers=second).json()
    # Quedan 700 bytes en el proyecto aunque su cuota personal permitiria 1500.
    assert body["limiting_scope"] == "project"
    assert body["limit_bytes"] == 1200
    assert body["available_bytes"] == 700
    assert body["over_quota"] is False
    # No se filtran cifras del proyecto ni de otras cuentas.
    assert "project" not in "".join(k for k in body if k != "limiting_scope")


def test_exhausted_project_with_zero_account_usage(client, limits):
    limits(file=5000, user=2000, project=1000)
    full, _, _ = account(client, "ivan")
    empty, _, _ = account(client, "julia")
    upload(client, full, "a.txt", 1000)
    body = client.get(URL, headers=empty).json()
    # Cuenta a 0 bytes pero sin espacio global: el limite efectivo es 0, no 2000.
    assert body["used_bytes"] == 0
    assert (body["limit_bytes"], body["available_bytes"]) == (0, 0)
    assert body["limiting_scope"] == "project"
    assert body["over_quota"] is False


@pytest.mark.asyncio
async def test_usage_report_is_one_statement_and_matches_snapshot():
    from sqlalchemy import event
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
    from sqlalchemy.pool import StaticPool

    from app.db.base import Base
    from app.models.user import User

    engine = create_async_engine(
        "sqlite+aiosqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    sessions = async_sessionmaker(engine, expire_on_commit=False, autoflush=False)
    async with sessions() as db:
        user = User(email="r@test.local", hashed_password="x", username="report_user")
        db.add(user)
        await db.commit()
        db.add_all([
            Document(user_id=user.id, filename="a", size_bytes=10, storage_path="k/a",
                     storage_backend="local"),
            Document(user_id=user.id, filename="dup", size_bytes=10, storage_path="k/a",
                     storage_backend="local"),
            Document(user_id=user.id, filename="b", size_bytes=5, storage_path="k/b",
                     storage_backend="local"),
        ])
        await db.commit()
        statements: list[str] = []
        event.listen(
            engine.sync_engine, "before_cursor_execute",
            lambda *args: statements.append(args[2]),
        )
        snapshot, breakdown = await quota_service.get_usage_report(db, user.id)
        assert len(statements) == 1
        assert snapshot == await quota_service.get_usage_snapshot(db, user.id)
        assert snapshot.user_committed_bytes == 15
        assert breakdown.documents_bytes + breakdown.chat_bytes + breakdown.classes_bytes == 15
    await engine.dispose()
