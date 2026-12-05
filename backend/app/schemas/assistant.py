"""Esquemas de recuperación, confirmación y exportación del asistente."""
from __future__ import annotations

import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class MessageAttachment(BaseModel):
    """Adjunto tal y como se guarda y se muestra en el historial."""

    name: str = Field(..., min_length=1, max_length=200)
    mime_type: str = Field(..., max_length=60)
    # Miniatura en data URL (nunca la imagen completa: pesa demasiado en la BD).
    preview: str | None = Field(default=None, max_length=400_000)
    page: int | None = Field(default=None, ge=1)
    total_pages: int | None = Field(default=None, ge=1)


class PendingAction(BaseModel):
    """Accion destructiva que espera confirmacion del usuario."""

    proposal_id: uuid.UUID
    tool: str
    args: dict = Field(default_factory=dict)


class ConfirmRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    proposal_id: uuid.UUID
    approve: bool


class AssistantMessageRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    role: str
    content: str
    source: str | None = None
    document_id: uuid.UUID | None = None
    attachments: list[MessageAttachment] = Field(default_factory=list)
    created_at: datetime


class ChatResponse(BaseModel):
    reply: str
    source: str  # ai | heuristic | error
    error_code: str | None = None
    created_at: datetime
    document_id: uuid.UUID | None = None
    pending_action: PendingAction | None = None


class ProposalStatus(BaseModel):
    """Estado de solo lectura de una propuesta pendiente o ya decidida."""

    status: Literal["pending", "decided"]
    pending_action: PendingAction | None = None
    decision: bool | None = None
    response: ChatResponse | None = None
