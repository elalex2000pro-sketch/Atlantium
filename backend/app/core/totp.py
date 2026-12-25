"""Utilidades TOTP (RFC 6238) y códigos de recuperación sin dependencias externas."""
from __future__ import annotations

import base64
import hashlib
import hmac
import re
import secrets
import struct
import time
from urllib.parse import quote

from app.core.config import settings

_ALPHANUM_RE = re.compile(r"[^A-Z0-9]+")


def generate_totp_secret(num_bytes: int = 20) -> str:
    """Genera un secreto Base32 de 160 bits sin relleno."""
    return base64.b32encode(secrets.token_bytes(num_bytes)).decode("ascii").rstrip("=")


def _decode_base32_secret(secret: str) -> bytes:
    cleaned = "".join(secret.strip().upper().split())
    padding = "=" * ((8 - len(cleaned) % 8) % 8)
    return base64.b32decode(cleaned + padding, casefold=True)


def build_otpauth_uri(secret: str, email: str, issuer: str = "Atlantium") -> str:
    """Construye la URI estándar otpauth:// compatible con Google Authenticator y Authy."""
    label = quote(f"{issuer}:{email}", safe=":")
    return (
        f"otpauth://totp/{label}"
        f"?secret={quote(secret, safe='')}"
        f"&issuer={quote(issuer, safe='')}"
        "&algorithm=SHA1&digits=6&period=30"
    )


def generate_totp_code(
    secret: str,
    for_time: int | None = None,
    step: int = 30,
    digits: int = 6,
) -> str:
    """Calcula el código TOTP (RFC 6238) para un instante UNIX dado."""
    key = _decode_base32_secret(secret)
    timestamp = int(time.time() if for_time is None else for_time)
    counter = timestamp // step
    msg = struct.pack(">Q", counter)
    digest = hmac.new(key, msg, hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    code_int = struct.unpack(">I", digest[offset : offset + 4])[0] & 0x7FFFFFFF
    return str(code_int % (10**digits)).zfill(digits)


def verify_totp(
    secret: str,
    code: str,
    window: int = 1,
    for_time: int | None = None,
    step: int = 30,
    digits: int = 6,
) -> bool:
    """Valida un código TOTP tolerando +/- `window` intervalos en tiempo constante."""
    normalized = "".join(ch for ch in str(code or "") if ch.isdigit())
    if len(normalized) != digits:
        return False
    try:
        base_time = int(time.time() if for_time is None else for_time)
        matched = False
        for offset in range(-window, window + 1):
            candidate = generate_totp_code(secret, base_time + (offset * step), step, digits)
            if hmac.compare_digest(candidate, normalized):
                matched = True
        return matched
    except (ValueError, base64.binascii.Error):
        return False


def generate_recovery_codes(count: int = 8) -> list[str]:
    """Genera códigos de recuperación de un solo uso con formato XXXX-XXXX."""
    codes: list[str] = []
    for _ in range(count):
        token = secrets.token_hex(4).upper()
        codes.append(f"{token[:4]}-{token[4:]}")
    return codes


def normalize_recovery_code(code: str) -> str:
    """Normaliza un código de recuperación ignorando guiones y espacios."""
    return _ALPHANUM_RE.sub("", str(code or "").upper())


def hash_recovery_code(code: str) -> str:
    """Genera un HMAC-SHA256 ligado a `SECRET_KEY` para un código de respaldo."""
    normalized = normalize_recovery_code(code)
    return hmac.new(
        settings.secret_key.encode("utf-8"),
        normalized.encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()


def verify_recovery_code(code: str, stored_hashes: list[str]) -> int | None:
    """Devuelve el índice del hash coincidente en tiempo constante o None."""
    normalized = normalize_recovery_code(code)
    if len(normalized) < 6 or not stored_hashes:
        return None
    candidate = hash_recovery_code(normalized)
    match_idx: int | None = None
    for idx, stored in enumerate(stored_hashes):
        if isinstance(stored, str) and hmac.compare_digest(stored, candidate):
            match_idx = idx
    return match_idx
