"""Regression tests for credential redaction in application and Uvicorn logs."""

from __future__ import annotations

import asyncio
import base64
import io
import json
import logging
import socket
import sys
import threading
import time
import uuid

import pytest
import uvicorn
import websockets
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

import app.core.logging as app_logging
import app.db.session as db_session
from app.core.logging import (
    CredentialRedactionFilter,
    RedactingFormatter,
    configure_logging,
    install_log_redaction,
    redact_sensitive_text,
)
from app.core.security import create_access_token, hash_password
from app.db.base import Base
from app.main import app
from app.models.user import User

SYNTHETIC_JWT = (
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9."
    "eyJzdWIiOiJzeW50aGV0aWMtdXNlciIsInZlciI6MH0."
    "syntheticSignatureForTestOnly12345"
)
SYNTHETIC_BASIC = base64.b64encode(b"synthetic-student:synthetic-pass-only").decode("ascii")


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


def test_redact_sensitive_text_covers_query_bearer_basic_and_jwt():
    ws_url = f"/api/v1/ws?token={SYNTHETIC_JWT}&client=web"
    assert redact_sensitive_text(ws_url) == "/api/v1/ws?token=[REDACTED]&client=web"

    bearer_msg = f"Authorization: Bearer {SYNTHETIC_JWT} failed with 401"
    assert redact_sensitive_text(bearer_msg) == "Authorization: Bearer [REDACTED] failed with 401"

    basic_msg = f"Authorization: Basic {SYNTHETIC_BASIC} rejected"
    assert redact_sensitive_text(basic_msg) == "Authorization: Basic [REDACTED] rejected"
    assert SYNTHETIC_BASIC not in redact_sensitive_text(basic_msg)

    raw_jwt_msg = f"Unexpected token {SYNTHETIC_JWT} in payload"
    assert redact_sensitive_text(raw_jwt_msg) == "Unexpected token [REDACTED_JWT] in payload"


def test_exception_traceback_is_redacted_at_format_time():
    stream = io.StringIO()
    handler = logging.StreamHandler(stream)
    handler.setFormatter(
        RedactingFormatter(logging.Formatter("%(levelname)s | %(message)s"))
    )
    handler.addFilter(CredentialRedactionFilter())

    test_logger = logging.getLogger("test.atl139.exc")
    test_logger.handlers[:] = [handler]
    test_logger.propagate = False
    test_logger.setLevel(logging.INFO)

    try:
        raise RuntimeError(
            f"WS failed for /api/v1/ws?token={SYNTHETIC_JWT} with Basic {SYNTHETIC_BASIC}"
        )
    except RuntimeError:
        test_logger.exception("Unhandled error during handshake")

    output = stream.getvalue()
    assert "Traceback" in output
    assert "RuntimeError" in output
    assert SYNTHETIC_JWT not in output
    assert SYNTHETIC_BASIC not in output
    assert "token=[REDACTED]" in output
    assert "Basic [REDACTED]" in output


def test_percent_formatting_preserved_and_no_stderr_leak(capsys):
    stream = io.StringIO()
    handler = logging.StreamHandler(stream)
    handler.setFormatter(
        RedactingFormatter(logging.Formatter("%(levelname)s | %(message)s"))
    )
    handler.addFilter(CredentialRedactionFilter())

    test_logger = logging.getLogger("test.atl139.pct")
    test_logger.handlers[:] = [handler]
    test_logger.propagate = False
    test_logger.setLevel(logging.INFO)

    test_logger.info("GET /api/v1/ws?token=%s", SYNTHETIC_JWT)
    test_logger.info(
        "Auth %(path)s?secret=%(secret)s",
        {"path": "/api/v1/ws", "secret": SYNTHETIC_JWT},
    )
    test_logger.info("Header Authorization: Basic %s", SYNTHETIC_BASIC)

    captured = capsys.readouterr()
    assert "Logging error" not in captured.err
    assert SYNTHETIC_JWT not in captured.err
    assert SYNTHETIC_BASIC not in captured.err

    output = stream.getvalue()
    assert "GET /api/v1/ws?token=[REDACTED]" in output
    assert "Auth /api/v1/ws?secret=[REDACTED]" in output
    assert "Header Authorization: Basic [REDACTED]" in output
    assert SYNTHETIC_JWT not in output
    assert SYNTHETIC_BASIC not in output


def test_uvicorn_access_formatter_compatible():
    formatter = RedactingFormatter(
        uvicorn.logging.AccessFormatter(
            fmt='%(levelprefix)s %(client_addr)s - "%(request_line)s" %(status_code)s',
            use_colors=False,
        )
    )
    record = logging.LogRecord(
        name="uvicorn.access",
        level=logging.INFO,
        pathname=__file__,
        lineno=1,
        msg='%s - "%s %s HTTP/%s" %d',
        args=("127.0.0.1:51234", "GET", f"/api/v1/ws?token={SYNTHETIC_JWT}", "1.1", 403),
        exc_info=None,
    )
    assert CredentialRedactionFilter().filter(record)
    formatted = formatter.format(record)
    assert SYNTHETIC_JWT not in formatted
    assert '127.0.0.1:51234 - "GET /api/v1/ws?token=[REDACTED] HTTP/1.1" 403 Forbidden' in formatted


def test_uvicorn_asgi_trace_structured_scope_redacted_without_mutating_live_scope():
    stream = io.StringIO()
    handler = logging.StreamHandler(stream)
    handler.setFormatter(RedactingFormatter(logging.Formatter("%(levelname)s | %(message)s")))
    handler.addFilter(CredentialRedactionFilter())

    asgi_logger = logging.getLogger("uvicorn.asgi")
    asgi_logger.handlers[:] = [handler]
    asgi_logger.propagate = False
    asgi_logger.setLevel(5)  # uvicorn TRACE_LOG_LEVEL

    live_headers = [
        (b"authorization", f"Bearer {SYNTHETIC_JWT}".encode("ascii")),
        (b"proxy-authorization", f"Basic {SYNTHETIC_BASIC}".encode("ascii")),
    ]
    live_scope = {
        "type": "websocket",
        "path": "/api/v1/ws",
        "query_string": f"token={SYNTHETIC_JWT}".encode("ascii"),
        "headers": live_headers,
    }
    logged_scope = live_scope.copy()

    asgi_logger.log(5, "%s [%d] Started scope=%s", "127.0.0.1:50000", 1, logged_scope)

    output = stream.getvalue()
    assert SYNTHETIC_JWT not in output
    assert SYNTHETIC_BASIC not in output
    assert "token=[REDACTED]" in output
    assert "Bearer [REDACTED]" in output
    assert "Basic [REDACTED]" in output
    # Live ASGI scope/headers must remain untouched.
    assert live_scope["query_string"] == f"token={SYNTHETIC_JWT}".encode("ascii")
    assert live_headers[0][1] == f"Bearer {SYNTHETIC_JWT}".encode("ascii")


def test_uvicorn_asgi_trace_ws_auth_message_redacted_without_mutating_event():
    stream = io.StringIO()
    handler = logging.StreamHandler(stream)
    handler.setFormatter(RedactingFormatter(logging.Formatter("%(levelname)s | %(message)s")))
    handler.addFilter(CredentialRedactionFilter())

    asgi_logger = logging.getLogger("uvicorn.asgi")
    asgi_logger.handlers[:] = [handler]
    asgi_logger.propagate = False
    asgi_logger.setLevel(5)

    opaque_secret = "synthetic-opaque-ws-token-value"
    jwt_event = {
        "type": "websocket.receive",
        "text": f'{{"type":"auth","token":"{SYNTHETIC_JWT}"}}',
    }
    opaque_event = {
        "type": "websocket.receive",
        "text": f'{{"type":"auth","token":"{opaque_secret}"}}',
    }

    asgi_logger.log(5, "%s [%d] Receive %s", "127.0.0.1:50000", 1, jwt_event)
    asgi_logger.log(5, "%s [%d] Receive %s", "127.0.0.1:50000", 1, opaque_event)

    output = stream.getvalue()
    assert SYNTHETIC_JWT not in output
    assert opaque_secret not in output
    assert '"token":"[REDACTED]"' in output
    assert jwt_event["text"] == f'{{"type":"auth","token":"{SYNTHETIC_JWT}"}}'
    assert opaque_event["text"] == f'{{"type":"auth","token":"{opaque_secret}"}}'


def test_filter_runs_once_across_logger_and_handler(monkeypatch):
    calls = 0
    original = app_logging.redact_sensitive_text

    def spy(value: str) -> str:
        nonlocal calls
        calls += 1
        return original(value)

    monkeypatch.setattr(app_logging, "redact_sensitive_text", spy)

    stream = io.StringIO()
    handler = logging.StreamHandler(stream)
    handler.setFormatter(logging.Formatter("%(message)s"))
    redactor = CredentialRedactionFilter()
    handler.addFilter(redactor)

    child = logging.getLogger("test.atl139.once")
    child.handlers[:] = [handler]
    child.addFilter(redactor)
    child.propagate = False
    child.setLevel(logging.INFO)

    child.info("/api/v1/ws?token=%s", SYNTHETIC_JWT)
    assert calls == 1
    assert stream.getvalue().strip() == "/api/v1/ws?token=[REDACTED_JWT]"


def test_real_lifespan_and_isolated_websocket_accept_and_reject_logs(monkeypatch):
    from sqlalchemy.dialects.postgresql import JSONB
    from sqlalchemy.ext.compiler import compiles

    @compiles(JSONB, "sqlite")
    def _sqlite_jsonb(type_, compiler, **kwargs):
        return "JSON"

    # Isolated in-memory SQLite DB for real FastAPI lifespan + Uvicorn WS handshake.
    async_engine = create_async_engine(
        "sqlite+aiosqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    session_factory = async_sessionmaker(async_engine, class_=AsyncSession, expire_on_commit=False)

    monkeypatch.setattr(db_session, "engine", async_engine)
    monkeypatch.setattr(db_session, "AsyncSessionLocal", session_factory)

    import app.api.v1.realtime as realtime_module

    monkeypatch.setattr(realtime_module, "AsyncSessionLocal", session_factory)

    user_id = uuid.uuid4()

    async def seed_synthetic_user():
        async with async_engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        async with session_factory() as db:
            db.add(
                User(
                    id=user_id,
                    email="synthetic-ws-test@example.invalid",
                    hashed_password=hash_password("SyntheticPass123!"),
                    full_name="Synthetic Student",
                    token_version=0,
                )
            )
            await db.commit()

    asyncio.run(seed_synthetic_user())
    valid_token = create_access_token(str(user_id), {"ver": 0})
    invalid_token = SYNTHETIC_JWT

    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    port = sock.getsockname()[1]
    sock.close()

    configure_logging()
    config = uvicorn.Config(app=app, host="127.0.0.1", port=port, log_level="info", use_colors=False)
    server = uvicorn.Server(config)

    stream = io.StringIO()
    config.configure_logging()
    install_log_redaction()
    for logger_name in ("uvicorn", "uvicorn.access"):
        for h in logging.getLogger(logger_name).handlers:
            h.setStream(stream)

    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()

    try:
        deadline = time.monotonic() + 10.0
        while not server.started:
            assert time.monotonic() < deadline, "Uvicorn server did not start"
            time.sleep(0.05)

        async def exercise_websockets():
            async with websockets.connect(
                f"ws://127.0.0.1:{port}/api/v1/ws"
            ) as ws:
                await ws.send(json.dumps({"type": "auth", "token": valid_token}))
                assert json.loads(await ws.recv()) == {"event": "authenticated"}
            for candidate in (valid_token, invalid_token):
                with pytest.raises(websockets.exceptions.WebSocketException):
                    async with websockets.connect(
                        f"ws://127.0.0.1:{port}/api/v1/ws?token={candidate}"
                    ):
                        pass

        asyncio.run(exercise_websockets())
    finally:
        server.should_exit = True
        thread.join(timeout=10.0)
        asyncio.run(async_engine.dispose())

    output = stream.getvalue()
    assert valid_token not in output
    assert invalid_token not in output
    assert '"WebSocket /api/v1/ws" [accepted]' in output
    assert '"WebSocket /api/v1/ws?token=[REDACTED]" 403' in output
    assert "connection rejected (403 Forbidden)" in output or "403" in output
    if sys.exc_info()[0] is not None:
        pytest.fail("Unexpected exception")
