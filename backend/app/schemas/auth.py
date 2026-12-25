"""Esquemas de autenticacion."""
from __future__ import annotations

import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, EmailStr, Field, SecretStr


class UserRegister(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    full_name: str | None = Field(default=None, max_length=200)
    timezone: str = Field(default="UTC", min_length=1, max_length=64)
    # Recuperacion opcional en el momento del registro.
    recovery_question: str | None = Field(default=None, max_length=200)
    recovery_answer: str | None = Field(default=None, max_length=72)


class UserLogin(BaseModel):
    email: EmailStr
    password: str


class Token(BaseModel):
    access_token: str
    token_type: str = "bearer"


class UserRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    email: EmailStr
    full_name: str | None
    # Nombre publico del chat (@usuario); opcional hasta que se elige.
    username: str | None = None
    timezone: str
    created_at: datetime
    recovery_question: str | None = None
    has_recovery: bool = False
    # Tick azul del chat: la cuenta acreditó un correo institucional.
    is_verified: bool = False
    institutional_email: str | None = None
    # Acceso administrativo y estado (sin notas internas ni secretos TOTP).
    is_admin: bool = False
    is_superadmin: bool = False
    admin_permissions: list[str] = Field(default_factory=list)
    totp_enabled: bool = False
    is_suspended: bool = False


class VerificationRequest(BaseModel):
    """Correo institucional con el que se pide la verificación de la cuenta."""

    institutional_email: EmailStr


class RecoveryQuestionRequest(BaseModel):
    email: EmailStr


class RecoveryQuestionRead(BaseModel):
    available: bool
    question: str | None = None


class PasswordResetRequest(BaseModel):
    email: EmailStr
    answer: str = Field(min_length=2, max_length=72)
    new_password: str = Field(min_length=8, max_length=128)


class RecoverySetup(BaseModel):
    question: str = Field(min_length=4, max_length=200)
    answer: str = Field(min_length=2, max_length=72)


class AccountProfileUpdate(BaseModel):
    full_name: str = Field(max_length=200)
    timezone: str = Field(min_length=1, max_length=64)


class AccountPasswordUpdate(BaseModel):
    current_password: SecretStr
    new_password: SecretStr


class AccountDeleteRequest(BaseModel):
    """Solicitud de borrado definitivo de cuenta con contraseña y confirmación."""

    password: SecretStr
    confirmation: str = Field(min_length=1, max_length=64)

