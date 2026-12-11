import asyncio
import uuid

import pytest
from fastapi import WebSocketDisconnect

from app.api.v1 import auth as auth_routes
from app.api.v1 import realtime
from app.services.realtime import ConnectionManager, manager

from test_chat_flow import account
from test_peer_classwork import client  # noqa: F401


def test_update_profile_uses_the_authenticated_account_and_valid_timezone(client):
    auth, _, _ = account(client, "settings-profile")
    other, _, _ = account(client, "settings-other")
    url = "/api/v1/auth/me"
    response = client.patch(url, headers=auth, json={"full_name": "Otra cuenta", "timezone": "Invalid/Zone"})
    assert response.status_code == 422
    response = client.patch(url, headers=auth, json={"full_name": "Nombre actualizado", "timezone": "Europe/Madrid"})
    assert response.status_code == 200
    assert client.get(url, headers=auth).json()["full_name"] == "Nombre actualizado"
    assert client.get(url, headers=auth).json()["timezone"] == "Europe/Madrid"
    assert client.get(url, headers=other).json()["full_name"] == "settings-other"


def test_password_change_requires_previous_password_and_rotates_access_token(client):
    auth, data, _ = account(client, "settings-password")
    route = "/api/v1/auth/password"
    new = "AnotherSettingTestPass123"
    failed = client.put(route, headers=auth, json={"current_password": "IncorrectFixture", "new_password": new})
    assert failed.status_code == 400
    assert new not in failed.text
    assert client.get("/api/v1/auth/me", headers=auth).status_code == 200
    updated = client.put(route, headers=auth, json={"current_password": "ChatPassword123", "new_password": new})
    assert updated.status_code == 200
    assert new not in updated.text
    assert client.get("/api/v1/auth/me", headers=auth).status_code == 401
    assert client.get("/api/v1/auth/me", headers={
        "Authorization": "Bearer " + updated.json()["access_token"],
    }).status_code == 200
    assert client.post("/api/v1/auth/login", json={"email": data["email"], "password": new}).status_code == 200



@pytest.mark.parametrize("operation", ["change", "reset"])
def test_password_rotation_closes_open_websockets(client, operation):
    auth, profile, old_token = account(client, f"ws-{operation}")
    _, other_profile, other_token = account(client, f"ws-other-{operation}")
    if operation == "reset":
        setup = client.put("/api/v1/auth/recovery", headers=auth, json={
            "question": "¿Cuál era tu primera mascota?",
            "answer": "Cookie",
        })
        assert setup.status_code == 200

    path = "/api/v1/ws"
    with (
        client.websocket_connect(path) as other,
        client.websocket_connect(path) as old,
    ):
        other.send_json({"type": "auth", "token": other_token})
        assert other.receive_json() == {"event": "authenticated"}
        old.send_json({"type": "auth", "token": old_token})
        assert old.receive_json() == {"event": "authenticated"}
        if operation == "change":
            rotated = client.put("/api/v1/auth/password", headers=auth, json={
                "current_password": "ChatPassword123",
                "new_password": "NewChatPassword123",
            })
        else:
            rotated = client.post("/api/v1/auth/recovery/reset", json={
                "email": profile["email"],
                "answer": "Cookie",
                "new_password": "NewChatPassword123",
            })
        assert rotated.status_code == 200, rotated.text
        with client.websocket_connect(path) as fresh:
            fresh.send_json({"type": "auth", "token": rotated.json()["access_token"]})
            assert fresh.receive_json() == {"event": "authenticated"}
            client.portal.call(manager.notify, uuid.UUID(profile["id"]), "session-test")
            with pytest.raises(WebSocketDisconnect) as closed:
                old.receive_json()
            assert closed.value.code == 1008
            assert not closed.value.reason
            assert fresh.receive_json()["event"] == "session-test"
            client.portal.call(manager.notify, uuid.UUID(other_profile["id"]), "session-test")
            assert other.receive_json()["event"] == "session-test"

    with client.websocket_connect(path) as rejected_ws:
        rejected_ws.send_json({"type": "auth", "token": old_token})
        with pytest.raises(WebSocketDisconnect) as rejected:
            rejected_ws.receive_text()
        assert rejected.value.code == 1008



def test_active_websocket_revalidates_after_rotation_in_another_worker(client, monkeypatch):
    # Separate managers model two workers sharing the same database.
    monkeypatch.setattr(auth_routes, "manager", ConnectionManager())
    monkeypatch.setattr(realtime, "_KEEPALIVE_SECONDS", 0.5)
    headers, profile, token = account(client, "ws-other-worker")
    user_id = uuid.UUID(profile["id"])

    async def publish_continuously():
        while True:
            manager.notify(user_id, "activity")
            await asyncio.sleep(0.02)

    with client.websocket_connect("/api/v1/ws") as socket:
        socket.send_json({"type": "auth", "token": token})
        assert socket.receive_json() == {"event": "authenticated"}
        publisher = client.portal.start_task_soon(publish_continuously)
        try:
            assert socket.receive_json()["event"] == "activity"
            rotated = client.put("/api/v1/auth/password", headers=headers, json={
                "current_password": "ChatPassword123",
                "new_password": "NewWorkerPassword123",
            })
            assert rotated.status_code == 200, rotated.text
            with pytest.raises(WebSocketDisconnect) as closed:
                for _ in range(150):
                    socket.receive_json()
                pytest.fail("Active socket never revalidated its token")
            assert closed.value.code == 1008
            assert not closed.value.reason
        finally:
            publisher.cancel()

    assert not client.portal.call(manager.is_online, user_id)
