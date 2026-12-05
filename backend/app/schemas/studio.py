"""Esquema de los materiales históricos de Studio."""
from __future__ import annotations

import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict


class AiOutputRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    source_document_id: uuid.UUID | None
    output_document_id: uuid.UUID | None
    kind: str
    title: str
    content: str
    source: str | None = None
    created_at: datetime
