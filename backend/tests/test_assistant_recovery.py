"""Recuperación autenticada de operaciones históricas (ATL-108 bloque 2)."""
from __future__ import annotations

import uuid
from datetime import timedelta
from pathlib import Path

import pytest
from chat_test_server import create_test_app
from fastapi.testclient import TestClient
from sqlalchemy import delete

from app.core.rate_limit import limiter
from app.db.base import utcnow
from app.db.session import get_db
from app.models.assistant_message import AssistantMessage
from app.models.assistant_operation import AssistantOperation
from app.services import ai_gateway, assistant_operations
from test_chat_flow import account

BASE = "/api/v1"
CONFIRM = BASE + "/assistant/confirm"


@pytest.fixture
def client(tmp_path: Path):
    limiter.reset()
    with TestClient(create_test_app(tmp_path)) as test_client:
        yield test_client


@pytest.fixture(autouse=True)
def no_provider(monkeypatch):
    async def unexpected_provider(*args, **kwargs):
        pytest.fail("La recuperación histórica no debe cargar ni invocar un proveedor")

    monkeypatch.setattr(ai_gateway, "load_profile", unexpected_provider)
    monkeypatch.setattr(ai_gateway, "request_ai", unexpected_provider)


async def seed_completed(db, user_id, reply, *, effects=(), target_id=None):
    message = AssistantMessage(user_id=user_id, role="assistant", source="ai", content=reply)
    db.add(message)
    await db.flush()
    operation = AssistantOperation(
        user_id=user_id, request_id=uuid.uuid4(), fingerprint="fixture",
        state="completed", started_at=message.created_at, effects=list(effects), reply_id=message.id,
        proposal_id=uuid.uuid4() if target_id else None,
        tool="delete_task" if target_id else None, target_id=target_id,
    )
    db.add(operation)
    await db.commit()
    return operation


def seed_sqlite(client, user_id, reply, **kwargs):
    async def seed():
        async for db in client.app.dependency_overrides[get_db]():
            return await seed_completed(db, uuid.UUID(user_id), reply, **kwargs)

    return client.portal.call(seed)


def test_operation_recovery_after_commit_is_read_only_and_isolated(client, monkeypatch):
    alice, owner, _ = account(client, "alice")
    bob, _, _ = account(client, "bob")
    assert client.post(BASE + "/tasks", headers=alice, json={"title": "Repasar redes"}).status_code == 201
    operation = seed_sqlite(client, owner["id"], "Tarea creada correctamente.", effects=["create_task"])
    path = f"{BASE}/assistant/operations/{operation.request_id}"

    recovered = client.get(path, headers=alice)
    assert recovered.status_code == 200
    assert recovered.json()["reply"] == "Tarea creada correctamente."
    assert recovered.json()["source"] == "ai"
    assert client.get(path, headers=alice).json() == recovered.json()
    assert len(client.get(BASE + "/tasks", headers=alice).json()) == 1
    assert client.get(path).status_code == 401
    assert client.get(path, headers=bob).status_code == 404
    assert client.get(f"{BASE}/assistant/operations/{uuid.uuid4()}", headers=alice).status_code == 404

    export = BASE + "/assistant/messages/export"
    messages = client.get(export, headers=alice).json()
    assert [(row["id"], row["content"]) for row in messages] == [(str(operation.reply_id), recovered.json()["reply"])]
    assert client.get(export, headers=bob).json() == []
    assert client.get(export).status_code == 401

    monkeypatch.setattr(assistant_operations, "utcnow", lambda: utcnow() + timedelta(days=31))
    assert client.get(path, headers=alice).status_code == 410
    assert len(client.get(BASE + "/tasks", headers=alice).json()) == 1


@pytest.mark.parametrize("approve", [True, False])
def test_proposal_recovery_pending_decided_and_isolated(client, approve):
    alice, owner, _ = account(client, "alice")
    bob, _, _ = account(client, "bob")
    task = client.post(BASE + "/tasks", headers=alice, json={"title": "Borrable"})
    assert task.status_code == 201
    operation = seed_sqlite(client, owner["id"], "¿Borrar la tarea?", target_id=uuid.UUID(task.json()["id"]))
    proposal_id = str(operation.proposal_id)
    path = f"{BASE}/assistant/proposals/{proposal_id}"
    data = {"proposal_id": proposal_id, "approve": approve}

    pending = client.get(path, headers=alice)
    assert pending.status_code == 200
    assert pending.json()["status"] == "pending"
    assert pending.json()["pending_action"]["proposal_id"] == proposal_id
    assert len(client.get(BASE + "/tasks", headers=alice).json()) == 1
    assert client.get(path, headers=bob).status_code == 404
    assert client.post(CONFIRM, headers=bob, json=data).status_code == 404
    assert client.post(CONFIRM, json=data).status_code == 401
    assert client.post(CONFIRM, headers=alice, json={"proposal_id": proposal_id}).status_code == 422
    assert len(client.get(BASE + "/tasks", headers=alice).json()) == 1

    confirmed = client.post(CONFIRM, headers=alice, json=data)
    assert confirmed.status_code == 200
    assert len(client.get(BASE + "/tasks", headers=alice).json()) == (0 if approve else 1)
    repeated = client.post(CONFIRM, headers=alice, json=data)
    assert repeated.status_code == 200
    assert repeated.json() == confirmed.json()
    assert client.post(CONFIRM, headers=alice, json={**data, "approve": not approve}).status_code == 409

    recovered = client.get(path, headers=alice)
    assert recovered.status_code == 200
    assert recovered.json()["status"] == "decided"
    assert recovered.json()["decision"] is approve
    assert recovered.json()["response"] == confirmed.json()

    async def remove_history():
        async for db in client.app.dependency_overrides[get_db]():
            await db.execute(delete(AssistantMessage).where(AssistantMessage.user_id == operation.user_id))
            await db.commit()

    client.portal.call(remove_history)
    assert client.get(path, headers=alice).status_code == 410
