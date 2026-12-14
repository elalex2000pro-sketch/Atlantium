"""Conversión de instantes de estudio entre la base de datos y la interfaz."""
from datetime import datetime, timezone


def as_utc(value: datetime) -> datetime:
    """Garantiza que un datetime es timezone-aware en UTC."""
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)
