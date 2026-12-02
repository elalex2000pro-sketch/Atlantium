"""Esquemas del chat de IA Studio."""
from __future__ import annotations

import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, SecretStr

AiProvider = Literal["local", "gemini", "openai", "claude", "openrouter", "custom"]
CatalogProvider = Literal["gemini", "openai", "claude", "openrouter", "custom"]


class MessageAttachment(BaseModel):
    """Adjunto tal y como se guarda y se muestra en el historial."""

    name: str = Field(..., min_length=1, max_length=200)
    mime_type: str = Field(..., max_length=60)
    # Miniatura en data URL (nunca la imagen completa: pesa demasiado en la BD).
    preview: str | None = Field(default=None, max_length=400_000)
    page: int | None = Field(default=None, ge=1)
    total_pages: int | None = Field(default=None, ge=1)


class ChatAttachment(MessageAttachment):
    """Imagen o página de PDF renderizada que se envía al modelo."""

    data: str = Field(..., min_length=1, max_length=12_000_000)


class ChatRequest(BaseModel):
    request_id: uuid.UUID | None = None
    message: str = Field(default="", max_length=4000)
    # Imagen adjunta (documento subido antes mediante /files). Opcional.
    document_id: uuid.UUID | None = None
    # Fotos y páginas de PDF renderizadas en el navegador (máximo 6).
    attachments: list[ChatAttachment] = Field(default_factory=list, max_length=6)
    # Texto del PDF abierto en la Biblioteca. Se inyecta en el prompt del modelo
    # como contexto, pero NUNCA se guarda en el historial visible.
    page_context: str | None = Field(default=None, max_length=60_000)
    page_context_label: str | None = Field(default=None, max_length=300)


PanelContextItem = Literal["history", "tasks", "schedule", "grades", "document", "attachments"]


class PanelHistoryMessage(BaseModel):
    model_config = ConfigDict(extra="forbid")

    role: Literal["user", "assistant"]
    content: str = Field(max_length=48_000)


class PanelContext(BaseModel):
    model_config = ConfigDict(extra="forbid")

    selected: list[PanelContextItem] = Field(default_factory=list, max_length=6)
    history: list[PanelHistoryMessage] = Field(default_factory=list, max_length=120)
    task_id: uuid.UUID | None = None
    document_id: uuid.UUID | None = None
    page_text: str | None = Field(default=None, max_length=48_000)
    page_label: str | None = Field(default=None, max_length=300)
    attachments: list[ChatAttachment] = Field(default_factory=list, max_length=6)


class PanelPreviewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    message: str = Field(min_length=1, max_length=4000)
    provider: AiProvider
    context: PanelContext = Field(default_factory=PanelContext)


class PanelChatRequest(PanelPreviewRequest):
    approval: str = Field(max_length=100)


class PanelPreview(BaseModel):
    provider: AiProvider
    model: str
    sections: dict[str, list[dict]]
    characters: int
    image_bytes: int
    approval: str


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


class AssistantStatus(BaseModel):
    enabled: bool
    configured: bool
    model: str
    vision_model: str
    tools_enabled: bool
    base_url: str
    provider: str = "local"  # local | gemini
    has_api_key: bool = False
    providers_with_key: list[str] = Field(default_factory=list)
    custom_base_url: str = ""
    default_model: str | None = None


class AiProfileUpdate(BaseModel):
    """Cambio de proveedor de IA desde Ajustes."""

    provider: AiProvider
    # Clave de API del proveedor. Si no se envia, se conserva la guardada.
    api_key: SecretStr | None = None
    # Modelo concreto (opcional; vacio = modelo por defecto del proveedor).
    model: str | None = Field(default=None, max_length=120)
    # Endpoint personalizado (solo para "custom"; los presets ya lo definen).
    base_url: str | None = Field(default=None, max_length=300)
    expected_provider: AiProvider | None = None


class CatalogModel(BaseModel):
    id: str
    name: str
    capabilities: list[Literal["generate_content", "image_input", "tools", "structured_outputs"]] = Field(
        default_factory=list,
    )


class ModelCatalog(BaseModel):
    models: list[CatalogModel]
    stale: bool = False
    warning: str | None = None


class AssistantImportMessage(BaseModel):
    """Mensaje de una conversacion exportada (transportar los chats)."""

    role: str = Field(..., pattern="^(user|assistant)$")
    content: str = Field(min_length=1, max_length=8000)
    created_at: datetime | None = None


class AssistantImportRequest(BaseModel):
    messages: list[AssistantImportMessage] = Field(..., min_length=1, max_length=2000)



class GeminiCredentialWrite(BaseModel):
    label: str = Field(min_length=1, max_length=80)
    api_key: SecretStr | None = None


class GeminiCredentialRead(BaseModel):
    id: uuid.UUID
    label: str
    active: bool


class GeminiCredentialsRead(BaseModel):
    credentials: list[GeminiCredentialRead]
    primary_present: bool
    primary_active: bool


class GeminiCredentialSelection(BaseModel):
    # null selects the existing key stored by the original profile API.
    id: uuid.UUID | None


class GeminiConnectionRead(BaseModel):
    model: str
    input_token_limit: int | None = None
    output_token_limit: int | None = None
