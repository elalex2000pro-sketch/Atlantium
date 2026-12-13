"""Esquemas para importacion manual de calendarios iCal (.ics) (ATL-008)."""
from __future__ import annotations

from pydantic import BaseModel, Field, model_validator

from app.services.ical_service import MAX_ICS_BYTES


class IcalImportRequest(BaseModel):
    """Peticion de importacion iCal: acepta enlace HTTPS o contenido .ics."""

    url: str | None = Field(default=None, max_length=2048)
    ics_content: str | None = Field(default=None)

    @model_validator(mode="after")
    def _validate_exactly_one_source(self) -> "IcalImportRequest":
        cleaned_url = self.url.strip() if isinstance(self.url, str) else ""
        cleaned_content = self.ics_content if isinstance(self.ics_content, str) else ""
        has_url = bool(cleaned_url)
        has_content = bool(cleaned_content.strip())

        if has_url and has_content:
            raise ValueError(
                "Indica un enlace HTTPS o un archivo .ics, pero no ambos a la vez."
            )
        if not has_url and not has_content:
            raise ValueError(
                "Pega un enlace HTTPS de calendario o sube un archivo .ics."
            )

        if has_content and len(cleaned_content.encode("utf-8")) > MAX_ICS_BYTES:
            raise ValueError(
                "El archivo .ics supera el tamaño maximo permitido (2 MB)."
            )

        self.url = cleaned_url if has_url else None
        self.ics_content = cleaned_content if has_content else None
        return self


class IcalImportResponse(BaseModel):
    """Resumen de tareas importadas desde un calendario .ics."""

    imported: int
    already_present: int
    skipped_past: int
    total_found: int
