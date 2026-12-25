"""Endpoints de autenticacion (registro, login, perfil y recuperacion)."""

import re
from datetime import UTC, datetime
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, HTTPException, Query, Request, status
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError

from app.api.deps import (
    CurrentUser,
    DbSession,
    is_effective_superadmin,
    user_has_admin_access,
)
from app.core.config import settings
from app.core.logging import get_logger
from app.core.rate_limit import limiter
from app.core.security import (
    create_access_token,
    hash_password,
    normalize_recovery_answer,
    verify_password,
)
from app.models.user import User
from app.schemas.auth import (
    AccountDeleteRequest,
    AccountPasswordUpdate,
    AccountProfileUpdate,
    PasswordResetRequest,
    RecoveryQuestionRead,
    RecoveryQuestionRequest,
    RecoverySetup,
    Token,
    UserLogin,
    UserRead,
    UserRegister,
    VerificationRequest,
)
from app.schemas.chat import UsernameAvailability, UsernameUpdate
from app.services.account_deletion import delete_user_account_by_id
from app.services.realtime import manager

router = APIRouter(prefix="/auth", tags=["auth"])
logger = get_logger(__name__)

_DELETE_CONFIRMATION_TEXT = "ELIMINAR"

_MAX_RECOVERY_ANSWER_BYTES = 72  # limite de bcrypt

# Nombre publico del chat: minusculas, numeros y guion bajo.
_USERNAME_RE = re.compile(r"^[a-z0-9_]{3,24}$")


def _clean_username(value: str) -> str:
    return (value or "").strip().lstrip("@").lower()


def _serialize_user(user: User) -> UserRead:
    superadmin = is_effective_superadmin(user)
    return UserRead(
        id=user.id,
        email=user.email,
        full_name=user.full_name,
        username=user.username,
        timezone=user.timezone,
        created_at=user.created_at,
        recovery_question=user.recovery_question,
        has_recovery=user.has_recovery,
        is_verified=bool(user.is_verified),
        institutional_email=user.institutional_email,
        is_admin=user_has_admin_access(user),
        is_superadmin=superadmin,
        admin_permissions=list(user.admin_permissions or []),
        totp_enabled=bool(user.totp_enabled),
        is_suspended=bool(user.is_suspended),
    )


def _normalize_recovery_pair(
    question: str | None, answer: str | None
) -> tuple[str | None, str | None]:
    """Valida y normaliza la pareja pregunta/respuesta de seguridad."""
    clean_question = (question or "").strip()
    clean_answer = normalize_recovery_answer(answer or "")

    if not clean_question and not clean_answer:
        return None, None
    if not clean_question or not clean_answer:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="La pregunta y la respuesta de seguridad deben ir juntas",
        )
    if len(clean_question) < 4:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="La pregunta de seguridad debe tener al menos 4 caracteres",
        )
    if len(clean_answer) < 2:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="La respuesta de seguridad debe tener al menos 2 caracteres",
        )
    if len(clean_answer.encode("utf-8")) > _MAX_RECOVERY_ANSWER_BYTES:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="La respuesta de seguridad es demasiado larga",
        )
    return clean_question, clean_answer


def _token_for(user: User, *, mfa: bool = False) -> Token:
    """Emite un JWT ligado a la version de contrasena y estado MFA del usuario."""
    return Token(
        access_token=create_access_token(
            user.id,
            {"ver": int(user.token_version or 0), "mfa": bool(mfa)},
        )
    )


def _validated_timezone(value: str) -> str:
    name = value.strip()
    try:
        ZoneInfo(name)
    except (ZoneInfoNotFoundError, ValueError):
        raise HTTPException(status_code=422, detail="Introduce una zona horaria válida, como Europe/Madrid.") from None
    return name


@router.post("/register", response_model=Token, status_code=status.HTTP_201_CREATED)
@limiter.limit("10/minute")
async def register(request: Request, payload: UserRegister, db: DbSession) -> Token:
    """Crea una cuenta y devuelve un token de acceso."""
    email_lower = payload.email.lower()
    existing = await db.execute(select(User).where(User.email == email_lower))
    if existing.scalar_one_or_none() is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Ya existe una cuenta con ese email",
        )

    recovery_question, recovery_answer = _normalize_recovery_pair(
        payload.recovery_question, payload.recovery_answer
    )

    timezone = _validated_timezone(payload.timezone)
    user = User(
        email=email_lower,
        hashed_password=hash_password(payload.password),
        full_name=payload.full_name,
        timezone=timezone,
        recovery_question=recovery_question,
        recovery_answer_hash=(
            hash_password(recovery_answer) if recovery_answer is not None else None
        ),
        is_superadmin=email_lower in settings.admin_emails_list,
        last_seen_at=datetime.now(UTC),
    )
    db.add(user)
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(
            status_code=409, detail="Ya existe una cuenta con ese email o identificador"
        ) from None
    await db.refresh(user)
    return _token_for(user, mfa=False)


@router.post("/login", response_model=Token)
@limiter.limit("20/minute")
async def login(request: Request, payload: UserLogin, db: DbSession) -> Token:
    """Valida credenciales y emite un JWT."""
    email_lower = payload.email.lower()
    result = await db.execute(select(User).where(User.email == email_lower))
    user = result.scalar_one_or_none()
    if user is None or not verify_password(payload.password, user.hashed_password):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Email o contrasena incorrectos",
        )
    if user.is_suspended:
        reason = f" Motivo: {user.suspended_reason}" if user.suspended_reason else ""
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Tu cuenta está suspendida.{reason}",
        )
    dirty = False
    if email_lower in settings.admin_emails_list and not user.is_superadmin:
        user.is_superadmin = True
        dirty = True
    user.last_seen_at = datetime.now(UTC)
    dirty = True
    if dirty:
        await db.commit()
        await db.refresh(user)
    return _token_for(user, mfa=False)


@router.get("/me", response_model=UserRead)
async def me(current_user: CurrentUser) -> UserRead:
    """Devuelve el perfil del usuario autenticado."""
    return _serialize_user(current_user)


@router.patch("/me", response_model=UserRead)
async def update_account_profile(
    payload: AccountProfileUpdate, current_user: CurrentUser, db: DbSession
) -> UserRead:
    timezone = _validated_timezone(payload.timezone)
    current_user.full_name = payload.full_name.strip() or None
    current_user.timezone = timezone
    await db.commit()
    await db.refresh(current_user)
    return _serialize_user(current_user)


@router.delete("/me", status_code=status.HTTP_200_OK)
@limiter.limit("5/minute")
async def delete_account(
    request: Request,
    payload: AccountDeleteRequest,
    current_user: CurrentUser,
    db: DbSession,
) -> dict[str, bool]:
    """Elimina definitivamente la cuenta autenticada y sus datos propios."""
    if payload.confirmation.strip() != _DELETE_CONFIRMATION_TEXT:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail='Escribe "ELIMINAR" para confirmar el borrado definitivo de tu cuenta.',
        )

    await db.refresh(current_user, with_for_update=True)
    raw_password = payload.password.get_secret_value()
    if (
        not raw_password
        or len(raw_password) > 128
        or not verify_password(raw_password, current_user.hashed_password)
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="La contraseña actual no es correcta.",
        )

    await delete_user_account_by_id(db, current_user, commit=True)
    return {"deleted": True}


@router.put("/password", response_model=Token)
@limiter.limit("5/minute")
async def change_account_password(
    request: Request, payload: AccountPasswordUpdate, current_user: CurrentUser, db: DbSession,
) -> Token:
    current = payload.current_password.get_secret_value()
    replacement = payload.new_password.get_secret_value()
    if len(replacement) < 8 or len(replacement.encode("utf-8")) > 72:
        raise HTTPException(status_code=422, detail="Usa al menos 8 caracteres y un máximo de 72 bytes.")
    await db.refresh(current_user, with_for_update=True)
    if len(current) > 128 or not verify_password(current, current_user.hashed_password):
        raise HTTPException(status_code=400, detail="La contraseña actual no es correcta.")
    current_user.hashed_password = hash_password(replacement)
    current_user.token_version = int(current_user.token_version or 0) + 1
    await db.commit()
    manager.revoke_older(current_user.id, current_user.token_version)
    return _token_for(current_user)


@router.post("/recovery/question", response_model=RecoveryQuestionRead)
@limiter.limit("10/minute")
async def recovery_question(
    request: Request, payload: RecoveryQuestionRequest, db: DbSession
) -> RecoveryQuestionRead:
    """Devuelve la pregunta de seguridad de una cuenta, si existe.

    La respuesta es generica para no confirmar si un email esta registrado.
    """
    result = await db.execute(select(User).where(User.email == payload.email.lower()))
    user = result.scalar_one_or_none()
    if user is None or not user.has_recovery:
        return RecoveryQuestionRead(available=False)
    return RecoveryQuestionRead(available=True, question=user.recovery_question)


@router.post("/recovery/reset", response_model=Token)
@limiter.limit("5/minute")
async def reset_password(request: Request, payload: PasswordResetRequest, db: DbSession) -> Token:
    """Restablece la contrasena con la respuesta de seguridad."""
    result = await db.execute(select(User).where(User.email == payload.email.lower()).with_for_update())
    user = result.scalar_one_or_none()

    generic_error = HTTPException(
        status_code=status.HTTP_400_BAD_REQUEST,
        detail=(
            "No se pudo restablecer la contrasena. Revisa el email o configura "
            "una pregunta de seguridad desde Ajustes."
        ),
    )
    if user is None or not user.recovery_answer_hash:
        raise generic_error

    answer = normalize_recovery_answer(payload.answer)
    if (
        len(answer) < 2
        or len(answer.encode("utf-8")) > _MAX_RECOVERY_ANSWER_BYTES
        or not verify_password(answer, user.recovery_answer_hash)
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="La respuesta de seguridad no es correcta.",
        )

    user.hashed_password = hash_password(payload.new_password)
    user.token_version = int(user.token_version or 0) + 1
    await db.commit()
    manager.revoke_older(user.id, user.token_version)
    return _token_for(user)


@router.put("/recovery", response_model=UserRead)
async def set_recovery(payload: RecoverySetup, current_user: CurrentUser, db: DbSession) -> UserRead:
    """Configura o actualiza la pregunta de seguridad de la cuenta."""
    question, answer = _normalize_recovery_pair(payload.question, payload.answer)
    assert question is not None and answer is not None

    current_user.recovery_question = question
    current_user.recovery_answer_hash = hash_password(answer)
    await db.commit()
    await db.refresh(current_user)
    return _serialize_user(current_user)


# Dominios educativos habituales que no siguen el patrón .edu / .ac.
_ACADEMIC_DOMAIN_SUFFIXES = (
    ".unam.mx",
    ".ipn.mx",
    ".itesm.mx",
    ".tec.mx",
    ".us.es",
    ".ucm.es",
    ".upv.es",
    ".ull.es",
    ".ugr.es",
    ".unizar.es",
    ".uam.es",
    ".uma.es",
    ".usal.es",
    ".unex.es",
    ".uvigo.es",
    ".upf.edu",
    ".uoc.edu",
    ".uned.es",
    ".uchile.cl",
    ".puc.cl",
    ".usach.cl",
    ".udec.cl",
    ".uv.cl",
    ".uba.ar",
    ".unlp.edu.ar",
    ".unal.edu.co",
    ".uniandes.edu.co",
    ".udelar.edu.uy",
    ".unmsm.edu.pe",
    ".ulima.edu.pe",
)
_EDU_DOMAIN_RE = re.compile(r"\.edu(\.[a-z]{2,3})?$")
_AC_DOMAIN_RE = re.compile(r"\.ac\.[a-z]{2,3}$")


def _is_academic_domain(email: str) -> bool:
    """Comprueba que el correo pertenece a una institución educativa."""
    domain = email.rsplit("@", 1)[-1].strip().lower()
    if not domain or "." not in domain:
        return False
    return bool(
        _EDU_DOMAIN_RE.search(domain)
        or _AC_DOMAIN_RE.search(domain)
        or domain.endswith(_ACADEMIC_DOMAIN_SUFFIXES)
    )


@router.post("/verification", response_model=UserRead)
async def request_verification(
    payload: VerificationRequest, current_user: CurrentUser, db: DbSession
) -> UserRead:
    """Acredita la cuenta con un correo institucional y activa el tick."""
    email = str(payload.institutional_email).strip().lower()
    if not _is_academic_domain(email):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                "Usa un correo de tu institución educativa "
                "(por ejemplo, tu.nombre@universidad.edu)."
            ),
        )
    current_user.is_verified = True
    current_user.verified_at = datetime.now(UTC)
    current_user.institutional_email = email
    await db.commit()
    await db.refresh(current_user)
    return _serialize_user(current_user)


@router.get("/username/available", response_model=UsernameAvailability)
async def username_available(
    db: DbSession, value: str = Query(..., min_length=1, max_length=40)
) -> UsernameAvailability:
    """Comprueba si un @usuario del chat esta libre."""
    username = _clean_username(value)
    if not _USERNAME_RE.fullmatch(username):
        return UsernameAvailability(
            username=username,
            valid=False,
            available=False,
            reason="Entre 3 y 24 caracteres: minusculas, numeros o guion bajo",
        )
    taken = (await db.execute(select(User.id).where(func.lower(User.username) == username))).first()
    return UsernameAvailability(
        username=username,
        valid=True,
        available=taken is None,
        reason=None if taken is None else "Ese @usuario ya esta en uso",
    )


@router.put("/username", response_model=UserRead)
async def update_username(
    payload: UsernameUpdate, current_user: CurrentUser, db: DbSession
) -> UserRead:
    """Elige el @usuario publico con el que te encuentran en el chat."""
    username = _clean_username(payload.username)
    if not _USERNAME_RE.fullmatch(username):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Entre 3 y 24 caracteres: minusculas, numeros o guion bajo",
        )
    existing = (
        await db.execute(
            select(User).where(func.lower(User.username) == username, User.id != current_user.id)
        )
    ).scalar_one_or_none()
    if existing is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Ese @usuario ya esta en uso",
        )
    current_user.username = username
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(status_code=409, detail="Ese @usuario ya esta en uso") from None
    await db.refresh(current_user)
    return _serialize_user(current_user)
