"""Esquemas de fechas importantes del planificador."""
from __future__ import annotations

import datetime as dt
import uuid

from pydantic import BaseModel, ConfigDict, Field, field_validator


class ImportantDateBase(BaseModel):
    title: str = Field(min_length=1, max_length=300)
    date: dt.date
    notes: str | None = None


class ImportantDateCreate(ImportantDateBase):
    pass


class ImportantDateUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=300)
    date: dt.date | None = None
    notes: str | None = None

    @field_validator("title")
    @classmethod
    def validate_title(cls, value: str | None) -> str:
        if value is None:
            raise ValueError("El título no puede estar vacío")
        stripped = value.strip()
        if not stripped:
            raise ValueError("El título no puede estar vacío")
        return stripped


class ImportantDateRead(ImportantDateBase):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    created_at: dt.datetime
    updated_at: dt.datetime
