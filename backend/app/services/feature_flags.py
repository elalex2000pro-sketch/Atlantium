"""Catálogo y evaluación de feature flags, grupos de prueba, mantenimiento y bloqueo de emergencia."""
from __future__ import annotations

import uuid
from dataclasses import dataclass

import jwt
from fastapi import Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.requests import HTTPConnection

from app.core.config import settings
from app.core.security import decode_access_token
from app.db.session import get_db
from app.models.admin import FeatureFlag, UserGroup, UserGroupMember
from app.models.user import User

VALID_FEATURE_MODES: tuple[str, ...] = ("active", "read_only", "maintenance", "hidden")
EMERGENCY_FLAG_KEY = "emergency_lock"

DEFAULT_FEATURES: tuple[tuple[str, str, str], ...] = (
    ("emergency_lock", "Interruptor de emergencia", "Bloquea o pone en solo lectura toda la plataforma para alumnos."),
    ("dashboard", "Inicio", "Panel principal del alumno."),
    ("planner", "Planificador", "Calendario, tareas y planificación de estudio."),
    ("schedule", "Horario", "Horario semanal e importación."),
    ("focus", "Enfoque", "Temporizador Pomodoro y sesiones de estudio."),
    ("library", "Biblioteca", "Lectura de libros y biblioteca local."),
    ("academics", "Académico", "Asignaturas, notas y exámenes."),
    ("documents", "Documentos", "Archivos, cuadernos y pizarras."),
    ("office", "Academic Office", "Editor de documentos y hojas de cálculo."),
    ("review", "Repaso", "Tarjetas, cuestionarios y minijuegos."),
    ("classes", "Aulas", "Aulas compartidas entre compañeros."),
    ("chat", "Chat", "Mensajería privada y grupos."),
    ("localsend", "Envío local", "Transferencia rápida en red local."),
    ("feedback", "Reportes", "Envío de fallos y sugerencias (ATL-095)."),
    ("surveys", "Encuestas", "Encuestas y votaciones emergentes."),
)

DEFAULT_FEATURES_BY_KEY: dict[str, tuple[str, str, str]] = {
    item[0]: item for item in DEFAULT_FEATURES
}

API_PREFIX_TO_FEATURE: tuple[tuple[str, str], ...] = (
    ("/api/v1/tasks", "planner"),
    ("/api/v1/schedule", "planner"),
    ("/api/v1/timetable", "schedule"),
    ("/api/v1/focus", "focus"),
    ("/api/v1/books", "library"),
    ("/api/v1/courses", "academics"),
    ("/api/v1/grades", "academics"),
    ("/api/v1/important-dates", "academics"),
    ("/api/v1/documents", "documents"),
    ("/api/v1/files", "documents"),
    ("/api/v1/uploads", "documents"),
    ("/api/v1/notebooks", "documents"),
    ("/api/v1/exports", "documents"),
    ("/api/v1/office", "office"),
    ("/api/v1/flashcards", "review"),
    ("/api/v1/quizzes", "review"),
    ("/api/v1/classes", "classes"),
    ("/api/v1/chat", "chat"),
)

EXEMPT_PATH_PREFIXES: tuple[str, ...] = (
    "/api/v1/auth",
    "/api/v1/admin",
    "/api/v1/platform",
    "/api/v1/feedback",
    "/api/v1/ws",
    "/health",
)


@dataclass(frozen=True, slots=True)
class EffectiveFeatureState:
    key: str
    label: str
    description: str
    mode: str
    reason: str | None
    eta_text: str | None
    source: str  # emergency | user_block | user_allow | group_allow | global


async def ensure_default_features(db: AsyncSession) -> list[FeatureFlag]:
    """Inicializa de forma idempotente el catálogo de apartados en `feature_flags`."""
    existing = list((await db.scalars(select(FeatureFlag))).all())
    existing_keys = {flag.key for flag in existing}
    added = False
    for key, label, description in DEFAULT_FEATURES:
        if key not in existing_keys:
            flag = FeatureFlag(
                key=key,
                label=label,
                description=description,
                mode="active",
                enabled_for_groups=[],
                enabled_for_user_ids=[],
                blocked_user_ids=[],
            )
            db.add(flag)
            existing.append(flag)
            added = True
    if added:
        try:
            await db.commit()
        except IntegrityError:
            await db.rollback()
        existing = list((await db.scalars(select(FeatureFlag))).all())
    return existing


async def get_user_group_names(db: AsyncSession, user_id: uuid.UUID) -> set[str]:
    rows = await db.scalars(
        select(UserGroup.name)
        .join(UserGroupMember, UserGroupMember.group_id == UserGroup.id)
        .where(UserGroupMember.user_id == user_id)
    )
    return {name.lower() for name in rows.all() if name}


def resolve_feature_for_user(
    flag: FeatureFlag,
    user_id_str: str,
    user_group_names: set[str],
    emergency_flag: FeatureFlag | None,
) -> EffectiveFeatureState:
    """Evalúa el estado efectivo de un apartado con precedencia determinista."""
    if (
        flag.key != EMERGENCY_FLAG_KEY
        and emergency_flag is not None
        and emergency_flag.mode in ("maintenance", "read_only")
    ):
        return EffectiveFeatureState(
            key=flag.key,
            label=flag.label,
            description=flag.description,
            mode=emergency_flag.mode,
            reason=emergency_flag.reason
            or "Atlantium está temporalmente en mantenimiento.",
            eta_text=emergency_flag.eta_text,
            source="emergency",
        )

    blocked_ids = {str(x) for x in (flag.blocked_user_ids or [])}
    allowed_ids = {str(x) for x in (flag.enabled_for_user_ids or [])}
    allowed_groups = {str(x).lower() for x in (flag.enabled_for_groups or [])}

    if user_id_str in blocked_ids:
        return EffectiveFeatureState(
            key=flag.key,
            label=flag.label,
            description=flag.description,
            mode="maintenance",
            reason=flag.reason or f"{flag.label} no está disponible para tu cuenta en este momento.",
            eta_text=flag.eta_text,
            source="user_block",
        )

    if user_id_str in allowed_ids:
        return EffectiveFeatureState(
            key=flag.key,
            label=flag.label,
            description=flag.description,
            mode="active",
            reason=None,
            eta_text=None,
            source="user_allow",
        )

    if allowed_groups and (user_group_names & allowed_groups):
        return EffectiveFeatureState(
            key=flag.key,
            label=flag.label,
            description=flag.description,
            mode="active",
            reason=None,
            eta_text=None,
            source="group_allow",
        )

    return EffectiveFeatureState(
        key=flag.key,
        label=flag.label,
        description=flag.description,
        mode=flag.mode,
        reason=flag.reason,
        eta_text=flag.eta_text,
        source="global",
    )


def map_api_path_to_feature(path: str) -> str | None:
    if any(path.startswith(prefix) for prefix in EXEMPT_PATH_PREFIXES):
        return None
    for prefix, feature_key in API_PREFIX_TO_FEATURE:
        if path == prefix or path.startswith(prefix + "/"):
            return feature_key
    return None


def _user_can_bypass_maintenance(user: User) -> bool:
    if user.is_superadmin or user.email.lower() in settings.admin_emails_list:
        return True
    return "maintenance.manage" in (user.admin_permissions or [])


async def enforce_platform_access(
    connection: HTTPConnection,
    db: AsyncSession = Depends(get_db),
) -> None:
    """Guardia de servidor que bloquea apartados en mantenimiento o solo lectura."""
    if connection.scope.get("type") != "http":
        return
    feature_key = map_api_path_to_feature(connection.url.path)
    if feature_key is None:
        return

    await enforce_feature_access(connection, db, feature_key)


async def enforce_feature_access(connection: HTTPConnection, db: AsyncSession, feature_key: str) -> None:
    """También aplica las restricciones a vistas que agregan varios módulos."""
    # Carga rápida: si no hay ningún flag ni bloqueo de emergencia, salir enseguida.
    flags = list(
        (
            await db.scalars(
                select(FeatureFlag).where(
                    FeatureFlag.key.in_((feature_key, EMERGENCY_FLAG_KEY))
                )
            )
        ).all()
    )
    if not flags:
        return

    by_key = {flag.key: flag for flag in flags}
    target = by_key.get(feature_key)
    emergency = by_key.get(EMERGENCY_FLAG_KEY)

    has_possible_restriction = (
        emergency is not None and emergency.mode in ("maintenance", "read_only")
    ) or (
        target is not None
        and (target.mode != "active" or bool(target.blocked_user_ids))
    )
    if not has_possible_restriction:
        return

    # Solo evaluamos si existe un Bearer token válido; si no, el endpoint devolverá 401.
    auth_header = connection.headers.get("authorization", "")
    if not auth_header.lower().startswith("bearer "):
        return
    raw_token = auth_header.split(" ", 1)[1].strip()
    if not raw_token:
        return
    try:
        payload = decode_access_token(raw_token)
        user_id = uuid.UUID(str(payload.get("sub")))
    except (jwt.PyJWTError, ValueError, TypeError):
        return

    user = await db.get(User, user_id)
    if user is None or user.is_suspended:
        return
    if _user_can_bypass_maintenance(user):
        return

    group_names = await get_user_group_names(db, user.id)
    if target is None:
        if emergency is not None and emergency.mode in ("maintenance", "read_only"):
            meta = DEFAULT_FEATURES_BY_KEY.get(feature_key, (feature_key, feature_key, ""))
            effective = EffectiveFeatureState(
                key=feature_key,
                label=meta[1],
                description=meta[2],
                mode=emergency.mode,
                reason=emergency.reason or "Atlantium está temporalmente en mantenimiento.",
                eta_text=emergency.eta_text,
                source="emergency",
            )
        else:
            return
    else:
        effective = resolve_feature_for_user(target, str(user.id), group_names, emergency)

    if effective.mode in ("maintenance", "hidden"):
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "FEATURE_MAINTENANCE",
                "feature": effective.key,
                "label": effective.label,
                "reason": effective.reason
                or f"{effective.label} está temporalmente desactivado mientras corregimos un error.",
                "eta_text": effective.eta_text,
            },
        )

    method = str(connection.scope.get("method", "GET")).upper()
    if effective.mode == "read_only" and method not in ("GET", "HEAD", "OPTIONS"):
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "FEATURE_READ_ONLY",
                "feature": effective.key,
                "label": effective.label,
                "reason": effective.reason
                or f"{effective.label} está temporalmente en modo solo lectura.",
                "eta_text": effective.eta_text,
            },
        )
