"""Gestión administrativa de cuentas, actividad operativa (sin contenido privado) y permisos."""
from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import delete, func, or_, select

from app.api.deps import (
    DbSession,
    is_effective_superadmin,
    require_admin,
    user_has_admin_access,
)
from app.core.config import settings
from app.db.base import utcnow
from app.models.admin import UserActivityEvent, UserGroup, UserGroupMember
from app.models.bug_report import BugReport
from app.models.user import User
from app.schemas.admin import (
    AdminActivityPoint,
    AdminDeleteUserRequest,
    AdminNotesUpdate,
    AdminPermissionsUpdate,
    AdminReasonRequest,
    AdminSuspendRequest,
    AdminUserDetail,
    AdminUserGroupsUpdate,
    AdminUserSummary,
    AdminVerificationUpdate,
)
from app.services.account_deletion import delete_user_account_by_id
from app.services.admin_audit import ALL_ADMIN_PERMISSIONS_SET, log_admin_action
from app.services.realtime import manager

router = APIRouter(prefix="/users", tags=["admin-users"])

_DELETE_CONFIRMATION = "ELIMINAR"


def _ensure_utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    return dt.replace(tzinfo=UTC) if dt.tzinfo is None else dt.astimezone(UTC)


async def _count_effective_superadmins(db: DbSession) -> int:
    rows = list((await db.scalars(select(User))).all())
    return sum(1 for u in rows if is_effective_superadmin(u) and not u.is_suspended)


async def _load_user_groups_map(
    db: DbSession, user_ids: list[uuid.UUID]
) -> dict[uuid.UUID, list[str]]:
    if not user_ids:
        return {}
    rows = (
        await db.execute(
            select(UserGroupMember.user_id, UserGroup.name)
            .join(UserGroup, UserGroup.id == UserGroupMember.group_id)
            .where(UserGroupMember.user_id.in_(user_ids))
            .order_by(UserGroup.name.asc())
        )
    ).all()
    mapping: dict[uuid.UUID, list[str]] = {}
    for uid, name in rows:
        mapping.setdefault(uid, []).append(name)
    return mapping


def _build_summary(
    user: User,
    *,
    now: datetime,
    active_seconds_7d: int,
    groups: list[str],
    reports_count: int,
) -> AdminUserSummary:
    last_seen = _ensure_utc(user.last_seen_at)
    days_inactive = (now - last_seen).days if last_seen is not None else None
    superadmin = is_effective_superadmin(user)
    return AdminUserSummary(
        id=user.id,
        email=user.email,
        full_name=user.full_name,
        username=user.username,
        timezone=user.timezone,
        is_verified=bool(user.is_verified),
        is_superadmin=superadmin,
        is_admin=user_has_admin_access(user),
        admin_permissions=list(user.admin_permissions or []),
        is_suspended=bool(user.is_suspended),
        suspended_at=user.suspended_at,
        suspended_reason=user.suspended_reason,
        totp_enabled=bool(user.totp_enabled),
        created_at=user.created_at,
        last_seen_at=user.last_seen_at,
        days_inactive=days_inactive,
        active_seconds_7d=active_seconds_7d,
        groups=groups,
        reports_count=reports_count,
    )


@router.get("", response_model=list[AdminUserSummary])
async def list_users(
    db: DbSession,
    search: str | None = None,
    filter_by: str = Query(
        default="all",
        pattern="^(all|active_7d|inactive_7d|inactive_30d|suspended|verified|admins)$",
    ),
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    _admin: User = Depends(require_admin("users.read")),
) -> list[AdminUserSummary]:
    now = utcnow()
    stmt = select(User)
    if search:
        term = f"%{search.strip().lower()}%"
        stmt = stmt.where(
            or_(
                func.lower(User.email).like(term),
                func.lower(func.coalesce(User.full_name, "")).like(term),
                func.lower(User.username).like(term),
            )
        )
    if filter_by == "active_7d":
        stmt = stmt.where(User.last_seen_at >= now - timedelta(days=7))
    elif filter_by == "inactive_7d":
        cutoff = now - timedelta(days=7)
        stmt = stmt.where(or_(User.last_seen_at.is_(None), User.last_seen_at < cutoff))
    elif filter_by == "inactive_30d":
        cutoff = now - timedelta(days=30)
        stmt = stmt.where(or_(User.last_seen_at.is_(None), User.last_seen_at < cutoff))
    elif filter_by == "suspended":
        stmt = stmt.where(User.is_suspended.is_(True))
    elif filter_by == "verified":
        stmt = stmt.where(User.is_verified.is_(True))

    stmt = stmt.order_by(User.created_at.desc()).offset(offset).limit(limit)
    users = list((await db.scalars(stmt)).all())
    if filter_by == "admins":
        users = [u for u in users if user_has_admin_access(u)]
    if not users:
        return []

    user_ids = [u.id for u in users]
    groups_map = await _load_user_groups_map(db, user_ids)

    sec_rows = (
        await db.execute(
            select(
                UserActivityEvent.user_id,
                func.coalesce(func.sum(UserActivityEvent.duration_seconds), 0),
            )
            .where(
                UserActivityEvent.user_id.in_(user_ids),
                UserActivityEvent.created_at >= now - timedelta(days=7),
            )
            .group_by(UserActivityEvent.user_id)
        )
    ).all()
    seconds_map = {uid: int(total) for uid, total in sec_rows}

    rep_rows = (
        await db.execute(
            select(BugReport.user_id, func.count(BugReport.id))
            .where(BugReport.user_id.in_(user_ids))
            .group_by(BugReport.user_id)
        )
    ).all()
    reports_map = {uid: int(cnt) for uid, cnt in rep_rows}

    return [
        _build_summary(
            u,
            now=now,
            active_seconds_7d=seconds_map.get(u.id, 0),
            groups=groups_map.get(u.id, []),
            reports_count=reports_map.get(u.id, 0),
        )
        for u in users
    ]


@router.get("/{user_id}", response_model=AdminUserDetail)
async def get_user_detail(
    user_id: uuid.UUID,
    db: DbSession,
    _admin: User = Depends(require_admin("users.read")),
) -> AdminUserDetail:
    user = await db.get(User, user_id)
    if user is None:
        raise HTTPException(status_code=404, detail="Usuario no encontrado.")
    now = utcnow()
    groups_map = await _load_user_groups_map(db, [user.id])
    active_7d = int(
        await db.scalar(
            select(func.coalesce(func.sum(UserActivityEvent.duration_seconds), 0)).where(
                UserActivityEvent.user_id == user.id,
                UserActivityEvent.created_at >= now - timedelta(days=7),
            )
        )
        or 0
    )
    reports_count = int(
        await db.scalar(select(func.count(BugReport.id)).where(BugReport.user_id == user.id))
        or 0
    )
    recent_rows = list(
        (
            await db.scalars(
                select(UserActivityEvent)
                .where(UserActivityEvent.user_id == user.id)
                .order_by(UserActivityEvent.created_at.desc())
                .limit(40)
            )
        ).all()
    )
    section_rows = (
        await db.execute(
            select(
                UserActivityEvent.section,
                func.coalesce(func.sum(UserActivityEvent.duration_seconds), 0),
            )
            .where(
                UserActivityEvent.user_id == user.id,
                UserActivityEvent.created_at >= now - timedelta(days=30),
                UserActivityEvent.section.is_not(None),
            )
            .group_by(UserActivityEvent.section)
        )
    ).all()
    summary = _build_summary(
        user,
        now=now,
        active_seconds_7d=active_7d,
        groups=groups_map.get(user.id, []),
        reports_count=reports_count,
    )
    return AdminUserDetail(
        **summary.model_dump(),
        admin_notes=user.admin_notes,
        verified_at=user.verified_at,
        recent_activity=[
            AdminActivityPoint(
                event_type=ev.event_type,
                section=ev.section,
                duration_seconds=int(ev.duration_seconds or 0),
                app_version=ev.app_version,
                platform=ev.platform,
                meta_json=ev.meta_json,
                created_at=ev.created_at,
            )
            for ev in recent_rows
        ],
        section_seconds_30d={str(sec): int(total) for sec, total in section_rows if sec},
    )


@router.post("/{user_id}/suspend")
async def suspend_user(
    request: Request,
    user_id: uuid.UUID,
    payload: AdminSuspendRequest,
    db: DbSession,
    admin: User = Depends(require_admin("users.manage")),
) -> dict[str, object]:
    if user_id == admin.id:
        raise HTTPException(status_code=400, detail="No puedes suspender tu propia cuenta.")
    user = await db.get(User, user_id)
    if user is None:
        raise HTTPException(status_code=404, detail="Usuario no encontrado.")
    if is_effective_superadmin(user) and await _count_effective_superadmins(db) <= 1:
        raise HTTPException(status_code=400, detail="No puedes suspender al último superadmin.")
    before = {"is_suspended": bool(user.is_suspended), "suspended_reason": user.suspended_reason}
    user.is_suspended = True
    user.suspended_at = utcnow()
    user.suspended_reason = payload.reason.strip()
    user.token_version = int(user.token_version or 0) + 1
    next_ver = user.token_version
    await log_admin_action(
        db,
        admin,
        "user.suspend",
        "user",
        user.id,
        reason=payload.reason,
        before=before,
        after={"is_suspended": True, "suspended_reason": user.suspended_reason},
        request=request,
    )
    await db.commit()
    manager.revoke_older(user.id, next_ver)
    return {"id": str(user.id), "is_suspended": True}


@router.post("/{user_id}/reactivate")
async def reactivate_user(
    request: Request,
    user_id: uuid.UUID,
    payload: AdminReasonRequest,
    db: DbSession,
    admin: User = Depends(require_admin("users.manage")),
) -> dict[str, object]:
    user = await db.get(User, user_id)
    if user is None:
        raise HTTPException(status_code=404, detail="Usuario no encontrado.")
    before = {"is_suspended": bool(user.is_suspended), "suspended_reason": user.suspended_reason}
    user.is_suspended = False
    user.suspended_at = None
    user.suspended_reason = None
    await log_admin_action(
        db,
        admin,
        "user.reactivate",
        "user",
        user.id,
        reason=payload.reason,
        before=before,
        after={"is_suspended": False},
        request=request,
    )
    await db.commit()
    return {"id": str(user.id), "is_suspended": False}


@router.post("/{user_id}/force-logout")
async def force_logout_user(
    request: Request,
    user_id: uuid.UUID,
    payload: AdminReasonRequest,
    db: DbSession,
    admin: User = Depends(require_admin("users.manage")),
) -> dict[str, object]:
    user = await db.get(User, user_id)
    if user is None:
        raise HTTPException(status_code=404, detail="Usuario no encontrado.")
    user.token_version = int(user.token_version or 0) + 1
    next_ver = user.token_version
    await log_admin_action(
        db,
        admin,
        "user.force_logout",
        "user",
        user.id,
        reason=payload.reason,
        after={"token_version": next_ver},
        request=request,
    )
    await db.commit()
    manager.revoke_older(user.id, next_ver)
    return {"id": str(user.id), "token_version": next_ver}


@router.patch("/{user_id}/verification")
async def update_user_verification(
    request: Request,
    user_id: uuid.UUID,
    payload: AdminVerificationUpdate,
    db: DbSession,
    admin: User = Depends(require_admin("users.manage")),
) -> dict[str, object]:
    user = await db.get(User, user_id)
    if user is None:
        raise HTTPException(status_code=404, detail="Usuario no encontrado.")
    before = {"is_verified": bool(user.is_verified)}
    user.is_verified = payload.is_verified
    user.verified_at = utcnow() if payload.is_verified else None
    await log_admin_action(
        db,
        admin,
        "user.verification",
        "user",
        user.id,
        reason=payload.reason,
        before=before,
        after={"is_verified": bool(user.is_verified)},
        request=request,
    )
    await db.commit()
    return {"id": str(user.id), "is_verified": bool(user.is_verified)}


@router.patch("/{user_id}/notes")
async def update_user_notes(
    request: Request,
    user_id: uuid.UUID,
    payload: AdminNotesUpdate,
    db: DbSession,
    admin: User = Depends(require_admin("users.manage")),
) -> dict[str, object]:
    user = await db.get(User, user_id)
    if user is None:
        raise HTTPException(status_code=404, detail="Usuario no encontrado.")
    user.admin_notes = (payload.admin_notes or "").strip() or None
    await log_admin_action(
        db,
        admin,
        "user.notes",
        "user",
        user.id,
        after={"has_notes": user.admin_notes is not None},
        request=request,
    )
    await db.commit()
    return {"id": str(user.id), "admin_notes": user.admin_notes}


@router.put("/{user_id}/groups")
async def update_user_groups(
    request: Request,
    user_id: uuid.UUID,
    payload: AdminUserGroupsUpdate,
    db: DbSession,
    admin: User = Depends(require_admin("users.manage")),
) -> dict[str, object]:
    user = await db.get(User, user_id)
    if user is None:
        raise HTTPException(status_code=404, detail="Usuario no encontrado.")
    valid_groups = list(
        (await db.scalars(select(UserGroup).where(UserGroup.id.in_(payload.group_ids)))).all()
        if payload.group_ids
        else []
    )
    if len(valid_groups) != len(set(payload.group_ids)):
        raise HTTPException(status_code=404, detail="Alguno de los grupos seleccionados no existe.")
    await db.execute(delete(UserGroupMember).where(UserGroupMember.user_id == user.id))
    for group in valid_groups:
        db.add(UserGroupMember(group_id=group.id, user_id=user.id))
    names = sorted(g.name for g in valid_groups)
    await log_admin_action(
        db,
        admin,
        "user.groups",
        "user",
        user.id,
        reason=payload.reason,
        after={"groups": names},
        request=request,
    )
    await db.commit()
    return {"id": str(user.id), "groups": names}


@router.put("/{user_id}/permissions")
async def update_user_permissions(
    request: Request,
    user_id: uuid.UUID,
    payload: AdminPermissionsUpdate,
    db: DbSession,
    admin: User = Depends(require_admin("permissions.manage")),
) -> dict[str, object]:
    if not is_effective_superadmin(admin):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Solo un superadmin puede modificar permisos administrativos.",
        )
    user = await db.get(User, user_id)
    if user is None:
        raise HTTPException(status_code=404, detail="Usuario no encontrado.")
    unknown = set(payload.admin_permissions) - ALL_ADMIN_PERMISSIONS_SET
    if unknown:
        raise HTTPException(
            status_code=422, detail=f"Permisos desconocidos: {sorted(unknown)}"
        )
    if user.id == admin.id and not payload.is_superadmin:
        raise HTTPException(
            status_code=400, detail="No puedes quitarte a ti mismo el rol superadmin."
        )
    env_superadmin = user.email.lower() in settings.admin_emails_list
    if is_effective_superadmin(user) and not payload.is_superadmin and not env_superadmin:
        if await _count_effective_superadmins(db) <= 1:
            raise HTTPException(
                status_code=400, detail="Debe permanecer al menos un superadmin activo."
            )
    before = {
        "is_superadmin": bool(user.is_superadmin),
        "admin_permissions": list(user.admin_permissions or []),
    }
    user.is_superadmin = payload.is_superadmin or env_superadmin
    user.admin_permissions = sorted(set(payload.admin_permissions))
    await log_admin_action(
        db,
        admin,
        "user.permissions",
        "user",
        user.id,
        reason=payload.reason,
        before=before,
        after={
            "is_superadmin": bool(user.is_superadmin),
            "admin_permissions": user.admin_permissions,
        },
        request=request,
    )
    await db.commit()
    return {
        "id": str(user.id),
        "is_superadmin": bool(user.is_superadmin),
        "admin_permissions": user.admin_permissions,
    }


@router.delete("/{user_id}")
async def delete_user_by_admin(
    request: Request,
    user_id: uuid.UUID,
    payload: AdminDeleteUserRequest,
    db: DbSession,
    admin: User = Depends(require_admin("users.delete")),
) -> dict[str, bool]:
    if payload.confirmation.strip() != _DELETE_CONFIRMATION:
        raise HTTPException(
            status_code=400,
            detail='Escribe "ELIMINAR" para confirmar la eliminación definitiva.',
        )
    if user_id == admin.id:
        raise HTTPException(
            status_code=400,
            detail="Usa Ajustes para eliminar tu propia cuenta.",
        )
    target = await db.get(User, user_id)
    if target is None:
        raise HTTPException(status_code=404, detail="Usuario no encontrado.")
    if is_effective_superadmin(target) and await _count_effective_superadmins(db) <= 1:
        raise HTTPException(status_code=400, detail="No puedes eliminar al último superadmin.")
    target_email = target.email
    await log_admin_action(
        db,
        admin,
        "user.delete",
        "user",
        target.id,
        reason=payload.reason,
        before={"email": target_email},
        after={"deleted": True},
        request=request,
    )
    await delete_user_account_by_id(db, target, commit=True)
    return {"deleted": True}
