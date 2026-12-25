"""Consulta del registro inmutable de auditoría administrativa."""
from __future__ import annotations

from datetime import datetime

from fastapi import APIRouter, Depends, Query
from sqlalchemy import select

from app.api.deps import DbSession, require_admin
from app.models.admin import AdminAuditLog
from app.models.user import User
from app.schemas.admin import AdminAuditLogRead

router = APIRouter(prefix="/audit", tags=["admin-audit"])


@router.get("", response_model=list[AdminAuditLogRead])
async def list_audit_logs(
    db: DbSession,
    action: str | None = None,
    target_type: str | None = None,
    actor_email: str | None = None,
    since: datetime | None = None,
    until: datetime | None = None,
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    _admin: User = Depends(require_admin("audit.read")),
) -> list[AdminAuditLog]:
    stmt = select(AdminAuditLog)
    if action:
        stmt = stmt.where(AdminAuditLog.action.ilike(f"%{action.strip()}%"))
    if target_type:
        stmt = stmt.where(AdminAuditLog.target_type == target_type.strip())
    if actor_email:
        stmt = stmt.where(AdminAuditLog.actor_email.ilike(f"%{actor_email.strip()}%"))
    if since is not None:
        stmt = stmt.where(AdminAuditLog.created_at >= since)
    if until is not None:
        stmt = stmt.where(AdminAuditLog.created_at <= until)
    stmt = stmt.order_by(AdminAuditLog.created_at.desc()).offset(offset).limit(limit)
    return list((await db.scalars(stmt)).all())
