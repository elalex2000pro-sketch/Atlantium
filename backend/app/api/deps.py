"""Dependencias compartidas de la API (autenticacion y sesion)."""
from __future__ import annotations

import uuid
from typing import Annotated

import jwt
from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.security import decode_access_token
from app.db.session import get_db
from app.models.course import Course
from app.models.user import User

_bearer = HTTPBearer(auto_error=False)

DbSession = Annotated[AsyncSession, Depends(get_db)]


def is_effective_superadmin(user: User) -> bool:
    """Superadmin por columna en BD o por variable de entorno ADMIN_EMAILS."""
    return bool(user.is_superadmin or user.email.lower() in settings.admin_emails_list)


def user_has_admin_access(user: User) -> bool:
    return is_effective_superadmin(user) or bool(user.admin_permissions)


def user_has_permission(user: User, permission: str) -> bool:
    return is_effective_superadmin(user) or permission in (user.admin_permissions or [])


async def get_current_user(
    request: Request,
    db: DbSession,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)],
) -> User:
    """Resuelve el usuario autenticado a partir del JWT Bearer."""
    unauthorized = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Credenciales invalidas o ausentes",
        headers={"WWW-Authenticate": "Bearer"},
    )
    if credentials is None:
        raise unauthorized

    try:
        payload = decode_access_token(credentials.credentials)
        user_id = uuid.UUID(str(payload.get("sub")))
        token_version = int(payload.get("ver", 0) or 0)
    except (jwt.PyJWTError, ValueError, TypeError):
        raise unauthorized from None

    user = await db.get(User, user_id)
    if user is None:
        raise unauthorized
    # Un restablecimiento de contrasena o cierre forzado incrementa token_version.
    if token_version != int(user.token_version or 0):
        raise unauthorized
    if user.is_suspended:
        reason = f" Motivo: {user.suspended_reason}" if user.suspended_reason else ""
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Tu cuenta está suspendida.{reason}",
        )
    request.state.jwt_payload = payload
    return user


CurrentUser = Annotated[User, Depends(get_current_user)]


def require_admin(permission: str | None = None, *, allow_without_2fa: bool = False):
    """Dependencia FastAPI que valida acceso admin, permiso granular y 2FA si aplica."""

    async def _dependency(request: Request, current_user: CurrentUser) -> User:
        if not user_has_admin_access(current_user):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Acceso restringido a administradores.",
            )
        if permission and not user_has_permission(current_user, permission):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"No tienes permiso para esta acción ({permission}).",
            )
        if not allow_without_2fa and (settings.admin_require_2fa or current_user.totp_enabled):
            payload = getattr(request.state, "jwt_payload", None) or {}
            if not bool(payload.get("mfa")):
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail={
                        "code": "ADMIN_2FA_REQUIRED",
                        "totp_enabled": bool(current_user.totp_enabled),
                        "message": "Verifica tu segundo factor (2FA) para acceder al panel.",
                    },
                )
        return current_user

    return _dependency


async def get_owned_course(
    db: DbSession, user_id: uuid.UUID, course_id: uuid.UUID
) -> Course:
    result = await db.execute(
        select(Course).where(Course.id == course_id, Course.user_id == user_id)
    )
    course = result.scalar_one_or_none()
    if course is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Asignatura no encontrada")
    return course
