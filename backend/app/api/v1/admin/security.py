"""Gestión de 2FA TOTP para administradores (setup, activar, verificar y desactivar)."""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Request, status

from app.api.deps import DbSession, require_admin
from app.core.config import settings
from app.core.crypto import decrypt, encrypt
from app.core.security import create_access_token, verify_password
from app.core.totp import (
    build_otpauth_uri,
    generate_recovery_codes,
    generate_totp_secret,
    hash_recovery_code,
    verify_recovery_code,
    verify_totp,
)
from app.db.base import utcnow
from app.models.user import User
from app.schemas.admin import (
    TwoFactorCodeRequest,
    TwoFactorDisableRequest,
    TwoFactorSetupRead,
    TwoFactorStatusRead,
)
from app.schemas.auth import Token
from app.services.admin_audit import log_admin_action

router = APIRouter(prefix="/security/2fa", tags=["admin-security"])

AdminNoMfa = Depends(require_admin(allow_without_2fa=True))


def _issue_mfa_token(user: User) -> Token:
    return Token(
        access_token=create_access_token(
            str(user.id),
            {"ver": int(user.token_version or 0), "mfa": True},
        )
    )


def _check_code_or_recovery(user: User, code: str) -> tuple[bool, bool]:
    """Devuelve (valido, uso_recovery)."""
    secret = decrypt(user.totp_secret_encrypted)
    if secret and verify_totp(secret, code):
        return True, False
    hashes = list(user.totp_recovery_hashes or [])
    idx = verify_recovery_code(code, hashes)
    if idx is not None:
        hashes.pop(idx)
        user.totp_recovery_hashes = hashes
        return True, True
    return False, False


@router.get("/status", response_model=TwoFactorStatusRead)
async def get_2fa_status(request: Request, admin: User = AdminNoMfa) -> TwoFactorStatusRead:
    payload = getattr(request.state, "jwt_payload", None) or {}
    return TwoFactorStatusRead(
        totp_enabled=bool(admin.totp_enabled),
        require_2fa_global=bool(settings.admin_require_2fa),
        mfa_verified_in_session=bool(payload.get("mfa")),
        recovery_codes_remaining=len(admin.totp_recovery_hashes or []),
    )


@router.post("/setup", response_model=TwoFactorSetupRead)
async def setup_2fa(
    request: Request, db: DbSession, admin: User = AdminNoMfa
) -> TwoFactorSetupRead:
    secret = generate_totp_secret()
    recovery_codes = generate_recovery_codes(8)
    admin.totp_secret_encrypted = encrypt(secret)
    admin.totp_recovery_hashes = [hash_recovery_code(c) for c in recovery_codes]
    admin.totp_enabled = False
    await log_admin_action(
        db, admin, "security.2fa.setup", "user", admin.id, request=request
    )
    await db.commit()
    return TwoFactorSetupRead(
        secret=secret,
        otpauth_uri=build_otpauth_uri(secret, admin.email),
        recovery_codes=recovery_codes,
    )


@router.post("/enable", response_model=Token)
async def enable_2fa(
    request: Request,
    payload: TwoFactorCodeRequest,
    db: DbSession,
    admin: User = AdminNoMfa,
) -> Token:
    secret = decrypt(admin.totp_secret_encrypted)
    if not secret:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Primero genera una clave de configuración 2FA.",
        )
    if not verify_totp(secret, payload.code):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="El código de verificación no es válido.",
        )
    admin.totp_enabled = True
    admin.totp_verified_at = utcnow()
    await log_admin_action(
        db, admin, "security.2fa.enable", "user", admin.id, request=request
    )
    await db.commit()
    return _issue_mfa_token(admin)


@router.post("/verify", response_model=Token)
async def verify_2fa(
    request: Request,
    payload: TwoFactorCodeRequest,
    db: DbSession,
    admin: User = AdminNoMfa,
) -> Token:
    if not admin.totp_enabled or not admin.totp_secret_encrypted:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Esta cuenta aún no tiene 2FA activado.",
        )
    valid, used_recovery = _check_code_or_recovery(admin, payload.code)
    if not valid:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Código 2FA o código de respaldo inválido.",
        )
    admin.totp_verified_at = utcnow()
    await log_admin_action(
        db,
        admin,
        "security.2fa.verify_recovery" if used_recovery else "security.2fa.verify",
        "user",
        admin.id,
        request=request,
    )
    await db.commit()
    return _issue_mfa_token(admin)


@router.post("/disable", status_code=status.HTTP_200_OK)
async def disable_2fa(
    request: Request,
    payload: TwoFactorDisableRequest,
    db: DbSession,
    admin: User = AdminNoMfa,
) -> dict[str, bool]:
    if not verify_password(payload.password, admin.hashed_password):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="La contraseña actual no es correcta.",
        )
    valid, _ = _check_code_or_recovery(admin, payload.code)
    if not valid:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="El código 2FA no es válido.",
        )
    admin.totp_enabled = False
    admin.totp_secret_encrypted = None
    admin.totp_recovery_hashes = []
    await log_admin_action(
        db, admin, "security.2fa.disable", "user", admin.id, request=request
    )
    await db.commit()
    return {"totp_enabled": False}
