"""Exercise the focus API against a migrated, isolated PostgreSQL database."""
import asyncio
import os
import uuid

import httpx
import pytest
import pytest_asyncio
from sqlalchemy import delete, select
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.core.security import create_access_token
from app.db.session import get_db
from app.main import app
from app.models.focus_session import FocusSession, FocusSessionReceipt
from app.models.user import User

SESSIONS = "/api/v1/focus/sessions"


@pytest_asyncio.fixture
async def postgres():
    raw = os.environ.get("ATLANTIUM_FOCUS_TEST_POSTGRES")
    if not raw:
        pytest.skip("Requiere ATLANTIUM_FOCUS_TEST_POSTGRES y una base local migrada")
    url = make_url(raw)
    assert url.drivername == "postgresql+asyncpg"
    assert url.host in {"127.0.0.1", "::1"} and url.database == "atlantium_focus_test"
    engine = create_async_engine(url)
    sessions = async_sessionmaker(engine, expire_on_commit=False, autoflush=False)
    user_ids = []

    async def session():
        async with sessions() as db:
            yield db

    async def account():
        async with sessions.begin() as db:
            user = User(email=f"{uuid.uuid4()}@example.invalid", full_name="Test", hashed_password="unused")
            db.add(user)
            await db.flush()
            user_ids.append(user.id)
            return user.id, {"Authorization": f"Bearer {create_access_token(str(user.id))}"}

    app.dependency_overrides[get_db] = session
    try:
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            yield client, sessions, account
    finally:
        app.dependency_overrides.pop(get_db)
        async with sessions.begin() as db:
            await db.execute(delete(User).where(User.id.in_(user_ids)))
        await engine.dispose()


async def test_concurrent_replays_are_unique_and_scoped_to_user(postgres):
    client, sessions, account = postgres
    user_id, headers = await account()
    _, other_headers = await account()
    payload = {"client_session_id": str(uuid.uuid4()), "minutes": 37}

    responses = await asyncio.gather(
        *(client.post(SESSIONS, json=payload, headers=headers) for _ in range(8))
    )
    assert all(response.status_code == 201 for response in responses)
    original = responses[0].json()
    assert all(response.json() == original for response in responses)
    assert original["minutes"] == 37 and original["kind"] == "focus"

    other = await client.post(SESSIONS, json=payload, headers=other_headers)
    assert other.status_code == 201
    assert other.json()["id"] != original["id"]
    for changed in ({"minutes": 38}, {"kind": "break"}):
        conflict = await client.post(SESSIONS, json={**payload, **changed}, headers=headers)
        assert conflict.status_code == 409

    async with sessions() as db:
        rows = (await db.scalars(select(FocusSession).where(FocusSession.user_id == user_id))).all()
        assert [str(row.id) for row in rows] == [original["id"]]


async def test_lost_response_and_deleted_session(postgres):
    client, sessions, account = postgres
    user_id, headers = await account()
    client_session_id = uuid.uuid4()
    payload = {"client_session_id": str(client_session_id), "minutes": 12, "kind": "break"}

    async def disconnect_after_commit(scope, receive, send):
        async def disconnect(message):
            if message["type"] == "http.response.start":
                assert message["status"] == 201
                raise httpx.ReadError("Response lost")
            await send(message)

        await app(scope, receive, disconnect)

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=disconnect_after_commit), base_url="http://test"
    ) as disconnected:
        with pytest.raises(httpx.ReadError):
            await disconnected.post(SESSIONS, json=payload, headers=headers)

    response = await client.post(SESSIONS, json=payload, headers=headers)
    assert response.status_code == 201
    history = await client.get(SESSIONS, headers=headers)
    assert history.json() == [response.json()]
    deleted = await client.delete(f"{SESSIONS}/{response.json()['id']}", headers=headers)
    assert deleted.status_code == 204
    assert (await client.post(SESSIONS, json=payload, headers=headers)).status_code == 410
    assert (await client.post(SESSIONS, json={**payload, "minutes": 13}, headers=headers)).status_code == 409
    assert (await client.get(SESSIONS, headers=headers)).json() == []
    async with sessions() as db:
        receipt = await db.get(FocusSessionReceipt, (user_id, client_session_id))
        assert receipt is not None
        assert receipt.session_id is None


async def test_legacy_requests_still_create_independent_sessions(postgres):
    client, _, account = postgres
    _, headers = await account()
    payload = {"minutes": 25, "kind": "focus"}
    first = await client.post(SESSIONS, json=payload, headers=headers)
    second = await client.post(SESSIONS, json=payload, headers=headers)
    assert first.status_code == second.status_code == 201
    assert first.json()["id"] != second.json()["id"]
    assert set(first.json()) == {"id", "minutes", "kind", "finished_at"}
    malformed = await client.post(
        SESSIONS, json={**payload, "client_session_id": "invalid"}, headers=headers
    )
    assert malformed.status_code == 422
