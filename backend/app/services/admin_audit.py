"""Registro inmutable de auditoría administrativa con redacción de secretos."""
from __future__ import annotations

import ipaddress
import uuid
from typing import Any

from fastapi import Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.admin import AdminAuditLog
from app.models.user import User

ALL_ADMIN_PERMISSIONS: tuple[str, ...] = (
    "users.read",
    "users.manage",
    "users.delete",
    "permissions.manage",
    "maintenance.manage",
    "surveys.manage",
    "reports.manage",
    "announcements.manage",
    "analytics.read",
    "operations.manage",
    "audit.read",
    "sheets.manage",
)

ALL_ADMIN_PERMISSIONS_SET: frozenset[str] = frozenset(ALL_ADMIN_PERMISSIONS)

_SENSITIVE_KEYWORDS = (
    "password",
    "secret",
    "token",
    "hash",
    "totp",
    "credential",
    "recovery_answer",
    "private_key",
)


def sanitize_audit_payload(value: Any, *, depth: int = 0) -> Any:
    """Redacta recursivamente claves sensibles antes de guardar en auditoría."""
    if depth > 6:
        return "[truncado]"
    if isinstance(value, dict):
        cleaned: dict[str, Any] = {}
        for k, v in value.items():
            key_str = str(k)
            lowered = key_str.lower()
            if any(marker in lowered for marker in _SENSITIVE_KEYWORDS):
                cleaned[key_str] = "[redacted]"
            else:
                cleaned[key_str] = sanitize_audit_payload(v, depth=depth + 1)
        return cleaned
    if isinstance(value, (list, tuple)):
        return [sanitize_audit_payload(item, depth=depth + 1) for item in value[:100]]
    if isinstance(value, uuid.UUID):
        return str(value)
    if isinstance(value, (str, int, float, bool)) or value is None:
        if isinstance(value, str) and len(value) > 1000:
            return value[:1000] + "…"
        return value
    return str(value)[:500]


def anonymize_ip(raw_ip: str | None) -> str | None:
    """Conserva solo el prefijo de red (IPv4 /24 o IPv6 /48) por privacidad."""
    if not raw_ip:
        return None
    candidate = raw_ip.split(",", 1)[0].strip()
    try:
        ip = ipaddress.ip_address(candidate)
    except ValueError:
        return None
    if isinstance(ip, ipaddress.IPv4Address):
        network = ipaddress.ip_network(f"{ip}/24", strict=False)
        return str(network)
    network = ipaddress.ip_network(f"{ip}/48", strict=False)
    return str(network)


def extract_request_ip_prefix(request: Request | None) -> str | None:
    if request is None:
        return None
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return anonymize_ip(forwarded)
    client_host = request.client.host if request.client else None
    return anonymize_ip(client_host)


async def log_admin_action(
    db: AsyncSession,
    actor: User,
    action: str,
    target_type: str,
    target_id: str | uuid.UUID | None = None,
    *,
    reason: str | None = None,
    before: dict[str, Any] | None = None,
    after: dict[str, Any] | None = None,
    request: Request | None = None,
) -> AdminAuditLog:
    """Inserta una entrada inmutable en `admin_audit_logs` dentro de la transacción actual."""
    entry = AdminAuditLog(
        actor_id=actor.id,
        actor_email=actor.email,
        action=action[:80],
        target_type=target_type[:48],
        target_id=str(target_id)[:64] if target_id is not None else None,
        reason=(reason or "").strip()[:500] or None,
        before_json=sanitize_audit_payload(before) if before is not None else None,
        after_json=sanitize_audit_payload(after) if after is not None else None,
        ip_prefix=extract_request_ip_prefix(request),
    )
    db.add(entry)
    return entry
