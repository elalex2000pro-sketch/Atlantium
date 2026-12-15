"""Conversión de instantes de estudio entre la base de datos y la interfaz."""
from datetime import datetime, timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError


def as_utc(value: datetime) -> datetime:
    """Garantiza que un datetime es timezone-aware en UTC."""
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def account_zone(name: str | None) -> ZoneInfo:
    """Permite abrir la agenda de cuentas antiguas con una zona desconocida."""
    try:
        return ZoneInfo((name or "").strip() or "UTC")
    except (ZoneInfoNotFoundError, ValueError):
        return ZoneInfo("UTC")
