"""Regression tests for credential redaction in application and Uvicorn logs."""

from __future__ import annotations

import io
import logging

from uvicorn.config import Config
from uvicorn.logging import AccessFormatter, DefaultFormatter

from app.core.logging import (
    CredentialRedactionFilter,
    install_log_redaction,
    redact_sensitive_text,
)
from app.main import app

SYNTHETIC_JWT = (
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9."
    "eyJzdWIiOiJzeW50aGV0aWMtdXNlciIsInZlciI6MH0."
    "syntheticSignatureForTestOnly12345"
)


def test_redact_sensitive_text_preserves_diagnostics():
    ws_url = f"/api/v1/ws?token={SYNTHETIC_JWT}&client=web"
    redacted_ws = redact_sensitive_text(ws_url)
    assert redacted_ws == "/api/v1/ws?token=[REDACTED]&client=web"
    assert SYNTHETIC_JWT not in redacted_ws

    bearer_msg = f"Authorization: Bearer {SYNTHETIC_JWT} failed with 401"
    redacted_bearer = redact_sensitive_text(bearer_msg)
    assert redacted_bearer == "Authorization: Bearer [REDACTED] failed with 401"
    assert SYNTHETIC_JWT not in redacted_bearer

    raw_jwt_msg = f"Unexpected token {SYNTHETIC_JWT} in payload"
    redacted_raw = redact_sensitive_text(raw_jwt_msg)
    assert redacted_raw == "Unexpected token [REDACTED_JWT] in payload"
    assert SYNTHETIC_JWT not in redacted_raw


def test_uvicorn_access_formatter_redacts_query_token():
    formatter = AccessFormatter(
        fmt='%(levelprefix)s %(client_addr)s - "%(request_line)s" %(status_code)s',
        use_colors=False,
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
    assert '127.0.0.1:51234 - "GET /api/v1/ws?token=[REDACTED] HTTP/1.1" 403' in formatted


def test_uvicorn_error_websocket_accepted_and_rejected_logs_redacted():
    formatter = DefaultFormatter(fmt="%(levelprefix)s %(message)s", use_colors=False)
    redactor = CredentialRedactionFilter()

    for suffix in ("[accepted]", "403"):
        record = logging.LogRecord(
            name="uvicorn.error",
            level=logging.INFO,
            pathname=__file__,
            lineno=1,
            msg=f'%s - "WebSocket %s" {suffix}',
            args=(("127.0.0.1", 54321), f"/api/v1/ws?token={SYNTHETIC_JWT}"),
            exc_info=None,
        )
        assert redactor.filter(record)
        formatted = formatter.format(record)
        assert SYNTHETIC_JWT not in formatted
        assert "('127.0.0.1', 54321)" in formatted
        assert f'"WebSocket /api/v1/ws?token=[REDACTED]" {suffix}' in formatted


def test_uvicorn_dictconfig_and_lifespan_keep_redaction_active():
    config = Config(app=app, host="127.0.0.1", port=8000, use_colors=False)
    config.configure_logging()
    install_log_redaction()

    stream = io.StringIO()
    uv_error = logging.getLogger("uvicorn.error")
    uv_parent = logging.getLogger("uvicorn")
    uv_access = logging.getLogger("uvicorn.access")

    for handler in (*uv_parent.handlers, *uv_access.handlers):
        handler.setStream(stream)

    uv_error.info(
        '%s - "WebSocket %s" [accepted]',
        ("127.0.0.1", 40001),
        f"/api/v1/ws?token={SYNTHETIC_JWT}",
    )
    uv_error.info(
        '%s - "WebSocket %s" 403',
        ("127.0.0.1", 40002),
        f"/api/v1/ws?token={SYNTHETIC_JWT}",
    )
    uv_access.info(
        '%s - "%s %s HTTP/%s" %d',
        "127.0.0.1:40003",
        "GET",
        f"/api/v1/ws?token={SYNTHETIC_JWT}",
        "1.1",
        403,
    )

    output = stream.getvalue()
    assert SYNTHETIC_JWT not in output
    assert '"WebSocket /api/v1/ws?token=[REDACTED]" [accepted]' in output
    assert '"WebSocket /api/v1/ws?token=[REDACTED]" 403' in output
    assert '"GET /api/v1/ws?token=[REDACTED] HTTP/1.1" 403' in output
