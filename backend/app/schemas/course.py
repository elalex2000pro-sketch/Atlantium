"""Esquemas de cursos/asignaturas (gestion manual)."""
from __future__ import annotations

import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field

from app.models.enums import SourcePlatform
from app.schemas.academic_input import CourseOrTaskName, required_when_present


class CourseRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    source: SourcePlatform
    external_id: str
    name: str
    code: str | None
    color: str | None
    teacher: str | None = None
    archived_at: datetime | None = None


class CourseCreate(BaseModel):
    name: CourseOrTaskName
    code: str | None = Field(default=None, max_length=120)
    color: str | None = Field(default=None, max_length=16)
    teacher: str | None = Field(default=None, max_length=200)


class CourseUpdate(BaseModel):
    name: CourseOrTaskName | None = None
    code: str | None = Field(default=None, max_length=120)
    color: str | None = Field(default=None, max_length=16)
    teacher: str | None = Field(default=None, max_length=200)

    _required_values = required_when_present("name")
