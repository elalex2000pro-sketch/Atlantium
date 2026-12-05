"""Integración del asistente con PostgreSQL local, migrado hasta head."""
import asyncio
import json
import os
import sys
import uuid
from datetime import timedelta

import httpx
import pytest
import pytest_asyncio
from sqlalchemy import delete, func, select
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.core.security import create_access_token
from app.db.base import utcnow
from app.db.session import get_db
from app.main import app
from app.models.assistant_message import AssistantMessage
from app.models.assistant_operation import AssistantOperation
from app.models.task import Task
from app.models.user import User
from app.services import assistant_operations
from test_assistant_recovery import seed_completed

OPERATIONS = "/api/v1/assistant/operations"
CONFIRM = "/api/v1/assistant/confirm"


@pytest_asyncio.fixture
async def postgres():
    raw = os.environ.get("ATLANTIUM_TEST_POSTGRES")
    if not raw:
        pytest.skip("Requiere PostgreSQL local migrado y ATLANTIUM_TEST_POSTGRES")
    url = make_url(raw)
    assert url.drivername == "postgresql+asyncpg"
    assert url.host in {"127.0.0.1", "::1"} and url.database == "atl108_test"
    engine = create_async_engine(url)
    sessions = async_sessionmaker(engine, expire_on_commit=False, autoflush=False)
    ids = []

    async def session():
        async with sessions() as db:
            yield db

    async def account():
        async with sessions.begin() as db:
            user = User(email=f"{uuid.uuid4()}@example.invalid", full_name="Test", hashed_password="unused")
            db.add(user)
            await db.flush()
            ids.append(user.id)
            return user.id, {"Authorization": f"Bearer {create_access_token(str(user.id))}"}

    app.dependency_overrides[get_db] = session
    try:
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            yield client, sessions, account
    finally:
        app.dependency_overrides.pop(get_db)
        async with sessions.begin() as db:
            await db.execute(delete(User).where(User.id.in_(ids)))
        await engine.dispose()


async def count_tasks(sessions, user_id):
    async with sessions() as db:
        return await db.scalar(select(func.count()).select_from(Task).where(Task.user_id == user_id))


@pytest.mark.asyncio
async def test_postgres_concurrent_reservations_remain_owned_and_recovery_is_read_only(postgres):
    client, sessions, account = postgres
    uid, headers = await account()
    other, other_headers = await account()
    request_id = uuid.uuid4()

    async def reserve(user_id, digest):
        async with sessions.begin() as db:
            _, created = await assistant_operations.reserve(db, user_id, request_id, digest)
            return created

    results = await asyncio.gather(reserve(uid, "fixture"), reserve(uid, "fixture"))
    assert sorted(results) == [False, True]
    assert (await client.get(f"{OPERATIONS}/{request_id}", headers=headers)).status_code == 409
    assert (await client.get(f"{OPERATIONS}/{request_id}", headers=other_headers)).status_code == 404
    assert await reserve(other, "other")
    assert (await client.get(f"{OPERATIONS}/{request_id}", headers=other_headers)).status_code == 409

    async with sessions() as db:
        operation = await db.get(AssistantOperation, (uid, request_id))
        assert operation.state == "running" and operation.effects == []
    assert await count_tasks(sessions, uid) == await count_tasks(sessions, other) == 0


@pytest.mark.asyncio
async def test_postgres_confirmation_is_owned_one_use_and_atomic(postgres, monkeypatch):
    client, sessions, account = postgres
    uid, headers = await account()
    _, other_headers = await account()

    async def seed_proposal():
        task = await client.post("/api/v1/tasks", json={"title": "Temporal"}, headers=headers)
        assert task.status_code == 201, task.text
        async with sessions() as db:
            draft = await seed_completed(db, uid, "¿Borrar la tarea?", target_id=uuid.UUID(task.json()["id"]))
            return str(draft.proposal_id)

    proposal = await seed_proposal()
    data = {"proposal_id": proposal, "approve": True}
    assert (await client.post(CONFIRM, json=data, headers=other_headers)).status_code == 404
    legacy = {"tool": "delete_task", "args": {"task_title": "Temporal"}, "approve": True}
    assert (await client.post(CONFIRM, json=legacy, headers=headers)).status_code == 422
    assert await count_tasks(sessions, uid) == 1
    from app.api.v1 import assistant

    execute_delete = assistant_operations.delete_target

    async def lose_before_commit(*args, **kwargs):
        result = await execute_delete(*args, **kwargs)
        if kwargs.get("confirm"):
            raise ConnectionError("interrupted before commit")
        return result

    with monkeypatch.context() as test:
        test.setattr(assistant_operations, "delete_target", lose_before_commit)
        with pytest.raises(ConnectionError):
            await client.post(CONFIRM, json=data, headers=headers)
    assert await count_tasks(sessions, uid) == 1
    first, second = await asyncio.gather(
        client.post(CONFIRM, json=data, headers=headers),
        client.post(CONFIRM, json=data, headers=headers),
    )
    assert first.status_code == second.status_code == 200
    assert first.json() == second.json()
    assert await count_tasks(sessions, uid) == 0
    assert (await client.post(CONFIRM, json={**data, "approve": False}, headers=headers)).status_code == 409

    proposal = await seed_proposal()
    data = {"proposal_id": proposal, "approve": True}

    def lose_after_commit(*_args):
        raise ConnectionError("interrupted after commit")

    with monkeypatch.context() as test:
        test.setattr(assistant, "notify", lose_after_commit)
        with pytest.raises(ConnectionError):
            await client.post(CONFIRM, json=data, headers=headers)
    assert await count_tasks(sessions, uid) == 0
    assert (await client.post(CONFIRM, json=data, headers=headers)).status_code == 200

    expired = {"proposal_id": await seed_proposal(), "approve": True}
    with monkeypatch.context() as test:
        test.setattr(assistant_operations, "utcnow", lambda: utcnow() + timedelta(minutes=21))
        assert (await client.post(CONFIRM, json=expired, headers=headers)).status_code == 410
    assert (await client.post(CONFIRM, json=expired, headers=headers)).status_code == 410
    assert await count_tasks(sessions, uid) == 1

    async with sessions.begin() as db:
        await db.execute(delete(AssistantMessage).where(AssistantMessage.user_id == uid))
    assert (await client.post(CONFIRM, json=data, headers=headers)).status_code == 410
    async with sessions.begin() as db:
        await db.execute(delete(User).where(User.id == uid))
        assert await db.scalar(
            select(func.count()).select_from(AssistantOperation).where(AssistantOperation.user_id == uid)
        ) == 0


_CRASH_WORKER = """
import asyncio
import json
import os
import sys
import uuid

import app.models
from app.db.session import AsyncSessionLocal
from app.models.enums import SourcePlatform
from app.models.task import Task
from app.services import assistant_operations

committed = sys.argv[1] == "after"

async def run():
    user_id, request_id = map(uuid.UUID, json.loads(sys.stdin.read()))
    async with AsyncSessionLocal() as db:
        operation, _ = await assistant_operations.reserve(db, user_id, request_id, "fixture")
        await db.commit()
        # Simula una escritura del motor anterior junto con su registro de efectos.
        db.add(Task(
            user_id=user_id, source=SourcePlatform.manual,
            external_id=str(request_id), title="Interrupted task",
        ))
        operation.effects = ["create_task"]
        await db.flush()
        if committed:
            await db.commit()
        os._exit(17)

asyncio.run(run())
"""


@pytest.mark.asyncio
@pytest.mark.parametrize("committed", [False, True])
async def test_postgres_interrupted_turn_recovers_committed_changes_only(postgres, monkeypatch, committed):
    client, sessions, account = postgres
    uid, headers = await account()
    request_id = uuid.uuid4()
    url = os.environ["ATLANTIUM_TEST_POSTGRES"]
    child = await asyncio.create_subprocess_exec(
        sys.executable, "-c", _CRASH_WORKER, "after" if committed else "before",
        stdin=asyncio.subprocess.PIPE,
        env={**os.environ, "DATABASE_URL": url, "DATABASE_URL_SYNC": url.replace("+asyncpg", "+psycopg2", 1)},
    )
    try:
        await asyncio.wait_for(child.communicate(json.dumps([str(uid), str(request_id)]).encode()), 25)
    finally:
        if child.returncode is None:
            child.kill()
            await child.wait()
    assert child.returncode == 17
    async with sessions() as db:
        operation = await db.get(AssistantOperation, (uid, request_id))
        assert operation.effects == (["create_task"] if committed else [])
    monkeypatch.setattr(assistant_operations, "utcnow", lambda: utcnow() + timedelta(minutes=16))
    path = f"{OPERATIONS}/{request_id}"
    replay = await client.get(path, headers=headers)
    assert replay.status_code == 200
    assert replay.json()["error_code"] == "ai_operation_interrupted"
    assert f"Cambios guardados: {int(committed)}" in replay.json()["reply"]
    assert (await client.get(path, headers=headers)).json() == replay.json()
    async with sessions() as db:
        operation = await db.get(AssistantOperation, (uid, request_id))
        assert operation.state == "running"
    monkeypatch.setattr(assistant_operations, "utcnow", lambda: utcnow() + timedelta(days=31))
    assert (await client.get(path, headers=headers)).status_code == 410
    assert await count_tasks(sessions, uid) == int(committed)
