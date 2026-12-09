"""Logging estructurado y sencillo para toda la app."""
from __future__ import annotations

import logging
import re
import sys

from app.core.config import settings

_CONFIGURED = False

_QUERY_SECRET_RE = re.compile(
    r"(?i)((?:token|access_token|refresh_token|id_token|jwt|auth_token|ws_token|ticket|secret|api_key|apikey|password)(?:=|%3D))(?!\[REDACTED\])([^&\s\"'`\)]+)"
)
_BEARER_RE = re.compile(r"(?i)(Bearer\s+)(?!\[REDACTED\])([A-Za-z0-9\-._~+/]+=*)")
_JWT_RE = re.compile(r"\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b")


def redact_sensitive_text(value: str) -> str:
    """Enmascara tokens y credenciales en cadenas de log conservando el contexto."""
    redacted = _QUERY_SECRET_RE.sub(r"\1[REDACTED]", value)
    redacted = _BEARER_RE.sub(r"\1[REDACTED]", redacted)
    redacted = _JWT_RE.sub("[REDACTED_JWT]", redacted)
    return redacted


class CredentialRedactionFilter(logging.Filter):
    """Filtro de logging que redacta credenciales antes de formatear el registro."""

    def filter(self, record: logging.LogRecord) -> bool:
        if isinstance(record.msg, str):
            record.msg = redact_sensitive_text(record.msg)
        if isinstance(record.args, tuple):
            record.args = tuple(
                redact_sensitive_text(arg) if isinstance(arg, str) else arg
                for arg in record.args
            )
        elif isinstance(record.args, dict):
            record.args = {
                k: redact_sensitive_text(v) if isinstance(v, str) else v
                for k, v in record.args.items()
            }
        if isinstance(record.exc_text, str):
            record.exc_text = redact_sensitive_text(record.exc_text)
        return True


_REDACTION_FILTER = CredentialRedactionFilter()
_UVICORN_LOGGERS = ("uvicorn", "uvicorn.error", "uvicorn.access", "uvicorn.asgi")


def _attach_filter(target: logging.Logger | logging.Handler) -> None:
    if _REDACTION_FILTER not in target.filters:
        target.addFilter(_REDACTION_FILTER)


def install_log_redaction() -> None:
    """Asegura el filtro de redaccion en el logger raiz, Uvicorn y sus handlers."""
    root = logging.getLogger()
    _attach_filter(root)
    for handler in root.handlers:
        _attach_filter(handler)

    for name in _UVICORN_LOGGERS:
        uv_logger = logging.getLogger(name)
        _attach_filter(uv_logger)
        for handler in uv_logger.handlers:
            _attach_filter(handler)


def configure_logging() -> None:
    """Configura el logger raiz una sola vez."""
    global _CONFIGURED
    if _CONFIGURED:
        install_log_redaction()
        return

    level = logging.DEBUG if settings.debug else logging.INFO
    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(
        logging.Formatter(
            fmt="%(asctime)s | %(levelname)-8s | %(name)s | %(message)s",
            datefmt="%Y-%m-%d %H:%M:%S",
        )
    )
    root = logging.getLogger()
    root.handlers.clear()
    root.addHandler(handler)
    root.setLevel(level)

    # Silenciar el ruido de librerias de terceros.
    for noisy in ("httpx", "httpcore", "googleapiclient", "apscheduler"):
        logging.getLogger(noisy).setLevel(logging.WARNING)

    install_log_redaction()
    _CONFIGURED = True


def get_logger(name: str) -> logging.Logger:
    configure_logging()
    return logging.getLogger(name)
