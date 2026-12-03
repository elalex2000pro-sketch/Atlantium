"""Cuotas configurables de almacenamiento y reservas concurrentes sin doble conteo.

Limites iniciales configurables via entorno:
- Por archivo: `MAX_UPLOAD_MB` (100 MB)
- Por usuario: `STORAGE_MAX_USER_MB` (200 MB)
- Por proyecto: `STORAGE_MAX_PROJECT_MB` (4096 MB / 4 GB)

Garantias:
1. Concurrencia: en PostgreSQL usa `pg_advisory_xact_lock` (compatible con el
   pooler en modo transaccion de Neon) + bloqueo `FOR UPDATE` sobre la fila del
   usuario; en SQLite (pruebas aisladas) serializa mediante `asyncio.Lock`.
2. Sin doble contabilizacion: solo suman las `UploadSession` activas
   (`status IN ('pending', 'completing')` y `document_id IS NULL`) no expiradas,
   usando `reserved_bytes` (o `size_bytes` en sesiones heredadas previas a 0034).
   Al completar la subida, en la misma transaccion se crea el `Document` y se
   fija `session.status = 'completed'` y `session.reserved_bytes = 0`.
"""
from __future__ import annotations

import asyncio
import uuid
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from dataclasses import dataclass
from datetime import datetime

from sqlalchemy import case, func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.db.base import utcnow
from app.models.chat import ChatMessage
from app.models.classwork import ClassAssignmentCompletion, ClassWorkFile
from app.models.document import Document
from app.models.upload_session import UploadSession
from app.models.user import User

_MB = 1024 * 1024
_PROJECT_QUOTA_ADVISORY_LOCK_KEY = 748_291_038_471
_sqlite_quota_lock = asyncio.Lock()


@dataclass(frozen=True, slots=True)
class StorageLimits:
    max_file_bytes: int
    max_user_bytes: int
    max_project_bytes: int


@dataclass(frozen=True, slots=True)
class UsageSnapshot:
    user_committed_bytes: int
    user_reserved_bytes: int
    project_committed_bytes: int
    project_reserved_bytes: int

    @property
    def user_total_bytes(self) -> int:
        return self.user_committed_bytes + self.user_reserved_bytes

    @property
    def project_total_bytes(self) -> int:
        return self.project_committed_bytes + self.project_reserved_bytes


class QuotaExceededError(Exception):
    """Error al superar alguno de los limites configurados de almacenamiento."""

    def __init__(
        self,
        *,
        scope: str,  # "file" | "user" | "project"
        limit_bytes: int,
        used_bytes: int,
        requested_bytes: int,
        detail: str,
    ) -> None:
        super().__init__(detail)
        self.scope = scope
        self.limit_bytes = limit_bytes
        self.used_bytes = used_bytes
        self.requested_bytes = requested_bytes
        self.detail = detail


def get_storage_limits_for_backend(backend_name: str | None = None) -> StorageLimits:
    target = (backend_name or settings.storage_backend or "local").strip().lower()
    file_mb = settings.max_upload_mb
    if target == "s3":
        file_mb = min(file_mb, settings.s3_max_upload_mb)
    return StorageLimits(
        max_file_bytes=file_mb * _MB,
        max_user_bytes=settings.storage_max_user_mb * _MB,
        max_project_bytes=settings.storage_max_project_mb * _MB,
    )


def get_storage_limits() -> StorageLimits:
    return get_storage_limits_for_backend(settings.storage_backend)


def _dialect_name(db: AsyncSession) -> str:
    bind = db.get_bind()
    return bind.dialect.name if bind is not None else "sqlite"


@asynccontextmanager
async def quota_lock(db: AsyncSession, user_id: uuid.UUID) -> AsyncIterator[None]:
    """Serializa verificacion y reserva de cuota en la transaccion actual."""
    if _dialect_name(db) == "postgresql":
        await db.execute(
            text("SELECT pg_advisory_xact_lock(:key)"),
            {"key": _PROJECT_QUOTA_ADVISORY_LOCK_KEY},
        )
        await db.execute(
            select(User.id).where(User.id == user_id).with_for_update()
        )
        yield
        return

    async with _sqlite_quota_lock:
        yield


def _active_session_filter(now: datetime):
    return (
        UploadSession.status.in_(("pending", "completing")),
        UploadSession.document_id.is_(None),
        (UploadSession.expires_at.is_(None) | (UploadSession.expires_at > now)),
    )


def _effective_reserved_expr():
    return case(
        (UploadSession.reserved_bytes > 0, UploadSession.reserved_bytes),
        else_=UploadSession.size_bytes,
    )


async def get_usage_snapshot(
    db: AsyncSession,
    user_id: uuid.UUID,
    *,
    now: datetime | None = None,
) -> UsageSnapshot:
    """Devuelve uso confirmado y reservado para usuario y proyecto sin doble conteo."""
    ref_now = now or utcnow()

    user_docs = int(
        (
            await db.execute(
                select(func.coalesce(func.sum(Document.size_bytes), 0)).where(
                    Document.user_id == user_id
                )
            )
        ).scalar_one()
    )
    user_chat = int(
        (
            await db.execute(
                select(func.coalesce(func.sum(ChatMessage.attachment_size), 0)).where(
                    ChatMessage.sender_id == user_id,
                    ChatMessage.attachment_path.is_not(None),
                    ChatMessage.attachment_size.is_not(None),
                )
            )
        ).scalar_one()
    )
    user_classwork = int(
        (
            await db.execute(
                select(func.coalesce(func.sum(ClassWorkFile.size), 0))
                .select_from(ClassWorkFile)
                .join(
                    ClassAssignmentCompletion,
                    ClassWorkFile.work_id == ClassAssignmentCompletion.id,
                )
                .where(ClassAssignmentCompletion.user_id == user_id)
            )
        ).scalar_one()
    )

    project_docs = int(
        (
            await db.execute(
                select(func.coalesce(func.sum(Document.size_bytes), 0))
            )
        ).scalar_one()
    )
    project_chat = int(
        (
            await db.execute(
                select(func.coalesce(func.sum(ChatMessage.attachment_size), 0)).where(
                    ChatMessage.attachment_path.is_not(None),
                    ChatMessage.attachment_size.is_not(None),
                )
            )
        ).scalar_one()
    )
    project_classwork = int(
        (
            await db.execute(
                select(func.coalesce(func.sum(ClassWorkFile.size), 0))
            )
        ).scalar_one()
    )

    reserved_expr = _effective_reserved_expr()
    user_reserved = int(
        (
            await db.execute(
                select(func.coalesce(func.sum(reserved_expr), 0)).where(
                    UploadSession.user_id == user_id,
                    *_active_session_filter(ref_now),
                )
            )
        ).scalar_one()
    )
    project_reserved = int(
        (
            await db.execute(
                select(func.coalesce(func.sum(reserved_expr), 0)).where(
                    *_active_session_filter(ref_now),
                )
            )
        ).scalar_one()
    )

    return UsageSnapshot(
        user_committed_bytes=user_docs + user_chat + user_classwork,
        user_reserved_bytes=user_reserved,
        project_committed_bytes=project_docs + project_chat + project_classwork,
        project_reserved_bytes=project_reserved,
    )


def validate_quota(
    snapshot: UsageSnapshot,
    requested_bytes: int,
    limits: StorageLimits | None = None,
) -> None:
    """Valida archivo, usuario y proyecto; lanza QuotaExceededError si excede."""
    cfg = limits or get_storage_limits()
    if requested_bytes < 0:
        raise ValueError("requested_bytes debe ser >= 0")

    if requested_bytes > cfg.max_file_bytes:
        max_mb = max(1, cfg.max_file_bytes // _MB)
        raise QuotaExceededError(
            scope="file",
            limit_bytes=cfg.max_file_bytes,
            used_bytes=0,
            requested_bytes=requested_bytes,
            detail=f"El archivo supera el limite de {max_mb} MB",
        )

    if snapshot.user_total_bytes + requested_bytes > cfg.max_user_bytes:
        max_mb = max(1, cfg.max_user_bytes // _MB)
        raise QuotaExceededError(
            scope="user",
            limit_bytes=cfg.max_user_bytes,
            used_bytes=snapshot.user_total_bytes,
            requested_bytes=requested_bytes,
            detail=(
                f"Has alcanzado el limite de almacenamiento de tu cuenta ({max_mb} MB). "
                "Elimina archivos que ya no necesites e intentalo de nuevo."
            ),
        )

    if snapshot.project_total_bytes + requested_bytes > cfg.max_project_bytes:
        max_mb = max(1, cfg.max_project_bytes // _MB)
        raise QuotaExceededError(
            scope="project",
            limit_bytes=cfg.max_project_bytes,
            used_bytes=snapshot.project_total_bytes,
            requested_bytes=requested_bytes,
            detail=(
                f"El almacenamiento global del proyecto ha alcanzado su limite ({max_mb} MB)."
            ),
        )


async def ensure_quota_available(
    db: AsyncSession,
    user_id: uuid.UUID,
    requested_bytes: int,
    *,
    limits: StorageLimits | None = None,
) -> UsageSnapshot:
    """Comprueba cuota (debe llamarse dentro de `quota_lock` para operaciones de escritura)."""
    cfg = limits or get_storage_limits()
    if requested_bytes > cfg.max_file_bytes:
        # Comprobacion rapida sin consultar BD
        validate_quota(UsageSnapshot(0, 0, 0, 0), requested_bytes, cfg)
    snapshot = await get_usage_snapshot(db, user_id)
    validate_quota(snapshot, requested_bytes, cfg)
    return snapshot
