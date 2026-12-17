"""Pruebas de autenticacion WebSocket por primer mensaje (ATL-139 fase 2A)."""

from __future__ import annotations

import asyncio
import io
import json
import logging
import socket
import threading
import time
import uuid
from datetime import UTC, datetime, timedelta

import jwt
import pytest
import uvicorn
import websockets
from fastapi import WebSocketDisconnect
from sqlalchemy import event
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.ext.compiler import compiles
from sqlalchemy.pool import StaticPool

import app.core.logging as app_logging
import app.db.session as db_session
from app.api.v1 import auth as auth_routes
from app.api.v1 import realtime
from app.core.config import settings
from app.core.logging import configure_logging, install_log_redaction
from app.core.security import create_access_token, hash_password
from app.db.base import Base
from app.main import app
from app.models.user import User
from app.services.realtime import ConnectionManager, manager

from test_chat_flow import account, direct
from test_peer_classwork import client  # noqa: F401


@pytest.fixture(autouse=True)
def _restore_logging_state():
    """Snapshot and restore global loggers, handlers, formatters, and _CONFIGURED."""
    logger_names = ("", "uvicorn", "uvicorn.error", "uvicorn.access", "uvicorn.asgi")
    snapshots: dict[str, dict[str, object]] = {}
    handler_formatters: dict[int, tuple[logging.Handler, logging.Formatter | None, list[logging.Filter]]] = {}

    for name in logger_names:
        lg = logging.getLogger(name)
        snapshots[name] = {
            "handlers": list(lg.handlers),
            "filters": list(lg.filters),
            "level": lg.level,
            "propagate": lg.propagate,
        }
        for handler in lg.handlers:
            handler_formatters[id(handler)] = (handler, handler.formatter, list(handler.filters))

    prev_configured = app_logging._CONFIGURED
    try:
        yield
    finally:
        app_logging._CONFIGURED = prev_configured
        for handler, fmt, flts in handler_formatters.values():
            handler.setFormatter(fmt)
            handler.filters[:] = flts
        for name, snap in snapshots.items():
            lg = logging.getLogger(name)
            lg.handlers[:] = snap["handlers"]  # type: ignore[index]
            lg.filters[:] = snap["filters"]  # type: ignore[index]
            lg.setLevel(snap["level"])  # type: ignore[arg-type]
            lg.propagate = bool(snap["propagate"])


def _make_token(user_id: str, *, ver: int = 0, expires_in_seconds: int = 300) -> str:
    now = datetime.now(tz=UTC)
    payload = {
        "sub": user_id,
        "ver": ver,
        "iat": int(now.timestamp()),
        "exp": int(now.timestamp()) + expires_in_seconds,
    }
    return jwt.encode(payload, settings.secret_key, algorithm=settings.jwt_algorithm)


def _wait_offline(client, user_id: uuid.UUID, timeout: float = 2.0) -> None:
    deadline = time.monotonic() + timeout
    while client.portal.call(manager.is_online, user_id):
        assert time.monotonic() < deadline, "User remained online after WebSocket close"
        time.sleep(0.02)


def test_first_message_auth_confirms_delivers_events_and_reconnects(client):
    alice, a_profile, a_token = account(client, "ws2a-alice")
    bob, b_profile, b_token = account(client, "ws2a-bob")
    conversation = direct(client, alice, b_profile["username"])
    alice_id = uuid.UUID(a_profile["id"])
    bob_id = uuid.UUID(b_profile["id"])

    with client.websocket_connect("/api/v1/ws") as a_ws:
        # Antes de autenticar no debe figurar online ni recibir eventos.
        assert not client.portal.call(manager.is_online, alice_id)
        client.portal.call(manager.notify, alice_id, "pre-auth-should-drop")

        a_ws.send_json({"type": "auth", "token": a_token})
        assert a_ws.receive_json() == {"event": "authenticated"}
        assert client.portal.call(manager.is_online, alice_id)

        with client.websocket_connect("/api/v1/ws") as b_ws:
            b_ws.send_json({"type": "auth", "token": b_token})
            assert b_ws.receive_json() == {"event": "authenticated"}
            assert client.portal.call(manager.is_online, bob_id)

            # Alice recibe presencia de Bob, nunca el evento previo a su auth.
            presence = a_ws.receive_json()
            assert presence["event"] == "chat"
            assert presence["data"]["action"] == "presence"
            assert presence["data"]["online"] is True

            sent = client.post(
                f"/api/v1/chat/conversations/{conversation}/messages",
                headers=alice,
                data={"content": "Hola fase 2A"},
            )
            assert sent.status_code == 201
            received = b_ws.receive_json()
            while received.get("data", {}).get("action") != "message":
                received = b_ws.receive_json()
            assert received["data"]["message"]["id"] == sent.json()["id"]

    # Desconectado: presencia vuelve a offline.
    _wait_offline(client, alice_id)
    _wait_offline(client, bob_id)

    # Reconexion tras cierre limpio usando el flujo nuevo.
    with client.websocket_connect("/api/v1/ws") as a_reconnected:
        a_reconnected.send_json({"type": "auth", "token": a_token})
        assert a_reconnected.receive_json() == {"event": "authenticated"}
        client.portal.call(manager.notify, alice_id, "after-reconnect")
        event = a_reconnected.receive_json()
        while event.get("event") == "chat":
            event = a_reconnected.receive_json()
        assert event["event"] == "after-reconnect"


def test_query_token_rejected_with_1008_without_presence_or_events(client):
    _, profile, token = account(client, "ws2b-query-rejected")
    user_id = uuid.UUID(profile["id"])
    expired = _make_token(profile["id"], ver=0, expires_in_seconds=-10)

    for suffix in (token, "", expired):
        with pytest.raises(WebSocketDisconnect) as rejected:
            with client.websocket_connect("/api/v1/ws?token=" + suffix) as ws:
                ws.receive_text()
        assert rejected.value.code == 1008
        assert not client.portal.call(manager.is_online, user_id)

    client.portal.call(manager.notify, user_id, "should-not-deliver")
    with client.websocket_connect("/api/v1/ws") as ws:
        ws.send_json({"type": "auth", "token": token})
        assert ws.receive_json() == {"event": "authenticated"}
        client.portal.call(manager.notify, user_id, "clean-auth-ok")
        assert ws.receive_json()["event"] == "clean-auth-ok"

    _wait_offline(client, user_id)


def test_invalid_and_malformed_first_messages_rejected_without_logging_content(client, caplog):
    _, profile, _ = account(client, "ws2a-bad")
    user_id = uuid.UUID(profile["id"])
    secret_marker = "SYNTHETIC_BAD_PAYLOAD_MARKER_998877"

    bad_payloads = [
        f"not-json-{secret_marker}",
        json.dumps({"type": "ping", "token": secret_marker}),
        json.dumps({"type": "auth", "token": ""}),
        json.dumps({"type": "auth", "token": f"invalid.jwt.{secret_marker}"}),
        json.dumps({"type": "auth", "token": secret_marker + ("x" * realtime._MAX_AUTH_MESSAGE_BYTES)}),
    ]

    with caplog.at_level(logging.DEBUG):
        for payload in bad_payloads:
            with client.websocket_connect("/api/v1/ws") as ws:
                ws.send_text(payload)
                with pytest.raises(WebSocketDisconnect) as closed:
                    ws.receive_text()
                assert closed.value.code == 1008
            assert not client.portal.call(manager.is_online, user_id)

        # Frame binario tambien se rechaza con 1008 sin registrar contenido.
        with client.websocket_connect("/api/v1/ws") as ws:
            ws.send_bytes(secret_marker.encode("utf-8"))
            with pytest.raises(WebSocketDisconnect) as closed:
                ws.receive_text()
            assert closed.value.code == 1008

    assert secret_marker not in caplog.text


def test_auth_timeout_closes_with_1008_and_never_registers_presence(client, monkeypatch):
    monkeypatch.setattr(realtime, "_AUTH_TIMEOUT_SECONDS", 0.15)
    _, profile, _ = account(client, "ws2a-timeout")
    user_id = uuid.UUID(profile["id"])

    with client.websocket_connect("/api/v1/ws") as ws:
        with pytest.raises(WebSocketDisconnect) as closed:
            ws.receive_text()
        assert closed.value.code == 1008

    assert not client.portal.call(manager.is_online, user_id)


def test_expired_token_rejected_at_connect(client):
    _, profile, _ = account(client, "ws2b-exp-connect")
    expired = _make_token(profile["id"], ver=0, expires_in_seconds=-10)
    user_id = uuid.UUID(profile["id"])

    with client.websocket_connect("/api/v1/ws") as ws:
        ws.send_json({"type": "auth", "token": expired})
        with pytest.raises(WebSocketDisconnect) as rejected:
            ws.receive_text()
        assert rejected.value.code == 1008

    assert not client.portal.call(manager.is_online, user_id)


def test_token_expiration_during_active_connection_closes_socket(client):
    _, profile, _ = account(client, "ws2b-exp-active")
    user_id = uuid.UUID(profile["id"])
    short_lived = _make_token(profile["id"], ver=0, expires_in_seconds=2)

    with client.websocket_connect("/api/v1/ws") as ws:
        ws.send_json({"type": "auth", "token": short_lived})
        assert ws.receive_json() == {"event": "authenticated"}
        assert client.portal.call(manager.is_online, user_id)
        with pytest.raises(WebSocketDisconnect) as closed:
            ws.receive_text()
        assert closed.value.code == 1008

    _wait_offline(client, user_id)


def test_revocation_and_account_isolation_on_first_message_auth(client):
    alice_auth, alice_profile, alice_token = account(client, "ws2a-iso-alice")
    _, bob_profile, bob_token = account(client, "ws2a-iso-bob")
    alice_id = uuid.UUID(alice_profile["id"])
    bob_id = uuid.UUID(bob_profile["id"])

    with (
        client.websocket_connect("/api/v1/ws") as alice_ws,
        client.websocket_connect("/api/v1/ws") as bob_ws,
    ):
        alice_ws.send_json({"type": "auth", "token": alice_token})
        assert alice_ws.receive_json() == {"event": "authenticated"}
        bob_ws.send_json({"type": "auth", "token": bob_token})
        assert bob_ws.receive_json() == {"event": "authenticated"}

        # Evento de Bob no llega a Alice.
        client.portal.call(manager.notify, bob_id, "bob-private-event")
        assert bob_ws.receive_json()["event"] == "bob-private-event"

        # Rotar contrasena de Alice cierra solo la sesion de Alice, no la de Bob.
        rotated = client.put(
            "/api/v1/auth/password",
            headers=alice_auth,
            json={
                "current_password": "ChatPassword123",
                "new_password": "NewPhase2APassword123",
            },
        )
        assert rotated.status_code == 200
        new_alice_token = rotated.json()["access_token"]

        with pytest.raises(WebSocketDisconnect) as closed:
            alice_ws.receive_json()
        assert closed.value.code == 1008

        client.portal.call(manager.notify, bob_id, "bob-still-online")
        assert bob_ws.receive_json()["event"] == "bob-still-online"

        # El token antiguo de Alice ya no autentica; el nuevo si.
        with client.websocket_connect("/api/v1/ws") as rejected_ws:
            rejected_ws.send_json({"type": "auth", "token": alice_token})
            with pytest.raises(WebSocketDisconnect) as rejected:
                rejected_ws.receive_text()
            assert rejected.value.code == 1008

        with client.websocket_connect("/api/v1/ws") as fresh_ws:
            fresh_ws.send_json({"type": "auth", "token": new_alice_token})
            assert fresh_ws.receive_json() == {"event": "authenticated"}
            client.portal.call(manager.notify, alice_id, "alice-fresh-ok")
            assert fresh_ws.receive_json()["event"] == "alice-fresh-ok"


def test_cross_worker_revocation_closes_first_message_socket(client, monkeypatch):
    monkeypatch.setattr(auth_routes, "manager", ConnectionManager())
    monkeypatch.setattr(realtime, "_KEEPALIVE_SECONDS", 0.3)
    headers, profile, token = account(client, "ws2a-cross-worker")
    user_id = uuid.UUID(profile["id"])

    with client.websocket_connect("/api/v1/ws") as ws:
        ws.send_json({"type": "auth", "token": token})
        assert ws.receive_json() == {"event": "authenticated"}
        rotated = client.put(
            "/api/v1/auth/password",
            headers=headers,
            json={
                "current_password": "ChatPassword123",
                "new_password": "CrossWorkerPass123",
            },
        )
        assert rotated.status_code == 200
        with pytest.raises(WebSocketDisconnect) as closed:
            for _ in range(20):
                ws.receive_json()
        assert closed.value.code == 1008

    assert not client.portal.call(manager.is_online, user_id)


def test_heartbeat_checks_each_session_and_checkpoints_shared_presence(client, monkeypatch):
    now = datetime.now(tz=UTC)

    class PresenceClock(datetime):
        @classmethod
        def now(cls, tz=None):
            return now

    monkeypatch.setattr(realtime, "datetime", PresenceClock)
    monkeypatch.setattr(realtime, "_KEEPALIVE_SECONDS", 0.1)
    _, _, token = account(client, "ws-presence-checkpoint")
    reads = 0
    writes = 0

    def count(_, cursor, statement, *args):
        nonlocal reads, writes
        if statement.startswith("SELECT") and "FROM users" in statement:
            reads += 1
        if statement.startswith("UPDATE users") and "last_seen_at=" in statement:
            writes += cursor.rowcount

    engine = realtime.AsyncSessionLocal.kw["bind"].sync_engine
    event.listen(engine, "after_cursor_execute", count)
    try:
        with client.websocket_connect("/api/v1/ws") as first, client.websocket_connect("/api/v1/ws") as second:
            for ws in (first, second):
                ws.send_json({"type": "auth", "token": token})
                assert ws.receive_json() == {"event": "authenticated"}

            reads = writes = 0
            for ws in (first, second):
                assert ws.receive_json() == {"event": "ping"}
            assert reads >= 2
            assert writes == 0

            now += timedelta(minutes=1)
            for ws in (first, second):
                assert ws.receive_json() == {"event": "ping"}
            assert writes == 1
    finally:
        event.remove(engine, "after_cursor_execute", count)


def test_real_uvicorn_first_message_auth_has_no_token_in_url_or_logs(monkeypatch):
    @compiles(JSONB, "sqlite")
    def _sqlite_jsonb(type_, compiler, **kwargs):
        return "JSON"

    async_engine = create_async_engine(
        "sqlite+aiosqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    session_factory = async_sessionmaker(async_engine, class_=AsyncSession, expire_on_commit=False)

    monkeypatch.setattr(db_session, "engine", async_engine)
    monkeypatch.setattr(db_session, "AsyncSessionLocal", session_factory)
    monkeypatch.setattr(realtime, "AsyncSessionLocal", session_factory)

    user_id = uuid.uuid4()

    async def seed_user():
        async with async_engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        async with session_factory() as db:
            db.add(
                User(
                    id=user_id,
                    email="synthetic-ws2a@example.invalid",
                    hashed_password=hash_password("SyntheticPass123!"),
                    full_name="Synthetic WS2A",
                    token_version=0,
                )
            )
            await db.commit()

    asyncio.run(seed_user())
    valid_token = create_access_token(str(user_id), {"ver": 0})
    opaque_secret = "synthetic-opaque-invalid-secret-774411"

    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    port = sock.getsockname()[1]
    sock.close()

    configure_logging()
    config = uvicorn.Config(app=app, host="127.0.0.1", port=port, log_level=5, use_colors=False)
    server = uvicorn.Server(config)

    stream = io.StringIO()
    config.configure_logging()
    for logger_name in ("uvicorn", "uvicorn.access", "uvicorn.asgi"):
        lg = logging.getLogger(logger_name)
        lg.setLevel(5)
        capture_handler = logging.StreamHandler(stream)
        if lg.handlers and lg.handlers[0].formatter is not None:
            capture_handler.setFormatter(lg.handlers[0].formatter)
        lg.handlers[:] = [capture_handler]
    install_log_redaction()

    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()

    try:
        deadline = time.monotonic() + 10.0
        while not server.started:
            assert time.monotonic() < deadline, "Uvicorn server did not start"
            time.sleep(0.05)

        async def exercise():
            async with websockets.connect(f"ws://127.0.0.1:{port}/api/v1/ws") as ws:
                await ws.send(json.dumps({"type": "auth", "token": valid_token}))
                reply = json.loads(await ws.recv())
                assert reply == {"event": "authenticated"}

            async with websockets.connect(f"ws://127.0.0.1:{port}/api/v1/ws") as ws:
                await ws.send(json.dumps({"type": "auth", "token": opaque_secret}))
                with pytest.raises(websockets.exceptions.ConnectionClosed) as exc_info:
                    await ws.recv()
                assert exc_info.value.rcvd is not None
                assert exc_info.value.rcvd.code == 1008

        asyncio.run(exercise())
    finally:
        server.should_exit = True
        thread.join(timeout=10.0)
        asyncio.run(async_engine.dispose())

    output = stream.getvalue()
    assert valid_token not in output
    assert opaque_secret not in output
    assert '"WebSocket /api/v1/ws" [accepted]' in output
    assert "/api/v1/ws?token=" not in output
