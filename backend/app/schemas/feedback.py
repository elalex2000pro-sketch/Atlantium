"""Esquemas Pydantic para reportes de fallos y sugerencias (ATL-095)."""
from __future__ import annotations

import uuid
from datetime import datetime
from typing import Literal
from urllib.parse import urlsplit

from pydantic import BaseModel, ConfigDict, field_validator

BugReportCategory = Literal["bug", "suggestion", "other"]
BugReportPlatform = Literal["web", "desktop"]


def _sanitize_route(value: str | None) -> str | None:
    if value is None:
        return None
    cleaned = value.strip()
    if not cleaned:
        return None
    # Extrae únicamente el pathname sin dominio, query string (?...) ni fragmento (#...).
    pathname = urlsplit(cleaned).path
    pathname = pathname.split("?", 1)[0].split("#", 1)[0].strip()
    # Elimina caracteres de control o saltos de línea.
    pathname = "".join(ch for ch in pathname if ch >= " " and ch != "\x7f")
    if not pathname:
        return None
    return pathname[:200]


class BugReportCreate(BaseModel):
    category: BugReportCategory = "bug"
    message: str
    route: str | None = None
    app_version: str | None = None
    platform: BugReportPlatform = "web"

    @field_validator("message")
    @classmethod
    def validate_message(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 10:
            raise ValueError("El mensaje debe tener al menos 10 caracteres.")
        if len(cleaned) > 2000:
            raise ValueError("El mensaje no puede superar los 2000 caracteres.")
        return cleaned

    @field_validator("route")
    @classmethod
    def validate_route(cls, value: str | None) -> str | None:
        return _sanitize_route(value)

    @field_validator("app_version")
    @classmethod
    def validate_app_version(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            return None
        if len(cleaned) > 32:
            raise ValueError("La versión de la app no puede superar los 32 caracteres.")
        return cleaned


class BugReportRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    category: BugReportCategory
    message: str
    route: str | None
    app_version: str | None
    platform: BugReportPlatform
    created_at: datetime


class BugReportMineRead(BugReportRead):
    """Lectura extendida para /feedback/mine con el estado y respuesta de administración."""

    status: str = "open"
    resolution_message: str | None = None
    resolved_at: datetime | None = None
