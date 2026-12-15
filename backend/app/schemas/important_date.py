"""Esquemas de fechas importantes del planificador."""
from __future__ import annotations

import datetime as dt
import uuid

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.academic_input import AcademicTitle, required_when_present


class ImportantDateBase(BaseModel):
    title: str = Field(min_length=1, max_length=300)
    date: dt.date
    notes: str | None = None


class ImportantDateCreate(ImportantDateBase):
    title: AcademicTitle


class ImportantDateUpdate(BaseModel):
    title: AcademicTitle | None = None
    date: dt.date | None = None
    notes: str | None = None

    _required_values = required_when_present("title")


class ImportantDateRead(ImportantDateBase):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    created_at: dt.datetime
    updated_at: dt.datetime
