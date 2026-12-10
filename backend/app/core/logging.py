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
_JSON_SECRET_RE = re.compile(
    r"""(?i)(["'](?:token|access_token|refresh_token|id_token|jwt|auth_token|ws_token|ticket|secret|api_key|apikey|password)["']\s*:\s*["'])(?!\[REDACTED\])([^"']+)(["'])"""
)
_AUTH_SCHEME_RE = re.compile(
    r"(?i)((?:Bearer|Basic)\s+)(?!\[REDACTED\])([A-Za-z0-9\-._~+/=:]+)"
)
_JWT_RE = re.compile(r"\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b")


def redact_sensitive_text(value: str) -> str:
    """Enmascara tokens y credenciales en cadenas de log conservando el contexto."""
    redacted = _QUERY_SECRET_RE.sub(r"\1[REDACTED]", value)
    redacted = _JSON_SECRET_RE.sub(r"\1[REDACTED]\3", redacted)
    redacted = _AUTH_SCHEME_RE.sub(r"\1[REDACTED]", redacted)
    redacted = _JWT_RE.sub("[REDACTED_JWT]", redacted)
    return redacted


def _redact_arg(value: object) -> object:
    if isinstance(value, str):
        return redact_sensitive_text(value)
    if isinstance(value, bytes):
        decoded = value.decode("utf-8", errors="replace")
        redacted = redact_sensitive_text(decoded)
        return redacted.encode("utf-8") if redacted != decoded else value
    if isinstance(value, tuple):
        return tuple(_redact_arg(item) for item in value)
    if isinstance(value, list):
        return [_redact_arg(item) for item in value]
    if isinstance(value, dict):
        return {k: _redact_arg(v) for k, v in value.items()}
    return value


class CredentialRedactionFilter(logging.Filter):
    """Filtro de logging que redacta credenciales antes de formatear el registro."""

    def filter(self, record: logging.LogRecord) -> bool:
        if getattr(record, "_atlantium_redacted", False):
            return True
        if not record.args and isinstance(record.msg, str):
            record.msg = redact_sensitive_text(record.msg)
        if isinstance(record.args, tuple):
            record.args = tuple(_redact_arg(arg) for arg in record.args)
        elif isinstance(record.args, dict):
            record.args = {k: _redact_arg(v) for k, v in record.args.items()}
        if isinstance(record.exc_text, str):
            record.exc_text = redact_sensitive_text(record.exc_text)
        record._atlantium_redacted = True  # type: ignore[attr-defined]
        return True


class RedactingFormatter(logging.Formatter):
    """Envuelve un formatter existente para redactar mensajes y tracebacks al formatear."""

    def __init__(self, wrapped: logging.Formatter) -> None:
        super().__init__()
        self._wrapped = wrapped

    def format(self, record: logging.LogRecord) -> str:
        if record.exc_info and not record.exc_text:
            record.exc_text = redact_sensitive_text(
                self._wrapped.formatException(record.exc_info)
            )
        elif isinstance(record.exc_text, str):
            record.exc_text = redact_sensitive_text(record.exc_text)
        return redact_sensitive_text(self._wrapped.format(record))

    def formatException(self, ei) -> str:
        return redact_sensitive_text(self._wrapped.formatException(ei))

    def formatStack(self, stack_info) -> str:
        return redact_sensitive_text(self._wrapped.formatStack(stack_info))

    def usesTime(self) -> bool:
        return self._wrapped.usesTime()

    def __getattr__(self, name: str):
        return getattr(self._wrapped, name)


_REDACTION_FILTER = CredentialRedactionFilter()
_UVICORN_LOGGERS = ("uvicorn", "uvicorn.error", "uvicorn.access", "uvicorn.asgi")


def _attach_filter(target: logging.Logger | logging.Handler) -> None:
    if _REDACTION_FILTER not in target.filters:
        target.addFilter(_REDACTION_FILTER)
    if isinstance(target, logging.Handler):
        formatter = target.formatter
        if formatter is not None and not isinstance(formatter, RedactingFormatter):
            target.setFormatter(RedactingFormatter(formatter))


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
