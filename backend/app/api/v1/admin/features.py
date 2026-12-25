"""Gestión de feature flags, modo mantenimiento, interruptor de emergencia y grupos de prueba."""
from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import delete, select

from app.api.deps import DbSession, require_admin
from app.models.admin import FeatureFlag, UserGroup, UserGroupMember
from app.models.user import User
from app.schemas.admin import (
    EmergencyToggleRequest,
    FeatureFlagRead,
    FeatureFlagUpdate,
    UserGroupCreate,
    UserGroupRead,
    UserGroupUpdate,
)
from app.services.admin_audit import log_admin_action
from app.services.feature_flags import (
    DEFAULT_FEATURES,
    EMERGENCY_FLAG_KEY,
    ensure_default_features,
)

router = APIRouter(tags=["admin-features"])


@router.get("/features", response_model=list[FeatureFlagRead])
async def list_features(
    db: DbSession,
    _admin: User = Depends(require_admin("maintenance.manage")),
) -> list[FeatureFlag]:
    flags = await ensure_default_features(db)
    order = {key: idx for idx, (key, _, _) in enumerate(DEFAULT_FEATURES)}
    return sorted(flags, key=lambda f: order.get(f.key, 999))


@router.post("/features/emergency", response_model=FeatureFlagRead)
async def toggle_emergency_lock(
    request: Request,
    payload: EmergencyToggleRequest,
    db: DbSession,
    admin: User = Depends(require_admin("maintenance.manage")),
) -> FeatureFlag:
    await ensure_default_features(db)
    flag = await db.scalar(select(FeatureFlag).where(FeatureFlag.key == EMERGENCY_FLAG_KEY))
    assert flag is not None
    before = {"mode": flag.mode, "reason": flag.reason, "eta_text": flag.eta_text}
    flag.mode = payload.mode
    flag.reason = payload.reason.strip() if payload.mode != "active" else None
    flag.eta_text = (payload.eta_text or "").strip() or None
    flag.updated_by_id = admin.id
    await log_admin_action(
        db,
        admin,
        f"feature.emergency.{payload.mode}",
        "feature_flag",
        flag.key,
        reason=payload.reason,
        before=before,
        after={"mode": flag.mode, "reason": flag.reason, "eta_text": flag.eta_text},
        request=request,
    )
    await db.commit()
    await db.refresh(flag)
    return flag


@router.patch("/features/{feature_key}", response_model=FeatureFlagRead)
async def update_feature(
    request: Request,
    feature_key: str,
    payload: FeatureFlagUpdate,
    db: DbSession,
    admin: User = Depends(require_admin("maintenance.manage")),
) -> FeatureFlag:
    await ensure_default_features(db)
    flag = await db.scalar(select(FeatureFlag).where(FeatureFlag.key == feature_key))
    if flag is None:
        raise HTTPException(status_code=404, detail="Apartado no encontrado.")
    before = {
        "mode": flag.mode,
        "reason": flag.reason,
        "eta_text": flag.eta_text,
        "enabled_for_groups": list(flag.enabled_for_groups or []),
        "enabled_for_user_ids": list(flag.enabled_for_user_ids or []),
        "blocked_user_ids": list(flag.blocked_user_ids or []),
    }
    flag.mode = payload.mode
    flag.reason = (payload.reason or "").strip() or None
    flag.eta_text = (payload.eta_text or "").strip() or None
    flag.enabled_for_groups = [g.strip().lower() for g in payload.enabled_for_groups if g.strip()]
    flag.enabled_for_user_ids = [u.strip() for u in payload.enabled_for_user_ids if u.strip()]
    flag.blocked_user_ids = [u.strip() for u in payload.blocked_user_ids if u.strip()]
    flag.updated_by_id = admin.id
    await log_admin_action(
        db,
        admin,
        "feature.update",
        "feature_flag",
        flag.key,
        reason=payload.audit_reason or payload.reason,
        before=before,
        after={
            "mode": flag.mode,
            "reason": flag.reason,
            "eta_text": flag.eta_text,
            "enabled_for_groups": flag.enabled_for_groups,
            "enabled_for_user_ids": flag.enabled_for_user_ids,
            "blocked_user_ids": flag.blocked_user_ids,
        },
        request=request,
    )
    await db.commit()
    await db.refresh(flag)
    return flag


@router.get("/groups", response_model=list[UserGroupRead])
async def list_groups(
    db: DbSession,
    _admin: User = Depends(require_admin("maintenance.manage")),
) -> list[UserGroupRead]:
    groups = list((await db.scalars(select(UserGroup).order_by(UserGroup.name.asc()))).all())
    if not groups:
        return []
    members_rows = (
        await db.execute(select(UserGroupMember.group_id, UserGroupMember.user_id))
    ).all()
    by_group: dict[uuid.UUID, list[uuid.UUID]] = {}
    for gid, uid in members_rows:
        by_group.setdefault(gid, []).append(uid)
    return [
        UserGroupRead(
            id=g.id,
            name=g.name,
            description=g.description,
            member_count=len(by_group.get(g.id, [])),
            member_ids=by_group.get(g.id, []),
            created_at=g.created_at,
        )
        for g in groups
    ]


@router.post("/groups", response_model=UserGroupRead, status_code=status.HTTP_201_CREATED)
async def create_group(
    request: Request,
    payload: UserGroupCreate,
    db: DbSession,
    admin: User = Depends(require_admin("maintenance.manage")),
) -> UserGroupRead:
    clean_name = payload.name.strip().lower()
    existing = await db.scalar(select(UserGroup).where(UserGroup.name == clean_name))
    if existing is not None:
        raise HTTPException(status_code=409, detail="Ya existe un grupo con ese nombre.")
    group = UserGroup(
        name=clean_name,
        description=(payload.description or "").strip() or None,
        created_by_id=admin.id,
    )
    db.add(group)
    await db.flush()
    await log_admin_action(
        db,
        admin,
        "group.create",
        "user_group",
        group.id,
        after={"name": group.name, "description": group.description},
        request=request,
    )
    await db.commit()
    await db.refresh(group)
    return UserGroupRead(
        id=group.id,
        name=group.name,
        description=group.description,
        member_count=0,
        member_ids=[],
        created_at=group.created_at,
    )


@router.patch("/groups/{group_id}", response_model=UserGroupRead)
async def update_group(
    request: Request,
    group_id: uuid.UUID,
    payload: UserGroupUpdate,
    db: DbSession,
    admin: User = Depends(require_admin("maintenance.manage")),
) -> UserGroupRead:
    group = await db.get(UserGroup, group_id)
    if group is None:
        raise HTTPException(status_code=404, detail="Grupo no encontrado.")
    if payload.name is not None:
        clean_name = payload.name.strip().lower()
        conflict = await db.scalar(
            select(UserGroup).where(UserGroup.name == clean_name, UserGroup.id != group.id)
        )
        if conflict is not None:
            raise HTTPException(status_code=409, detail="Ya existe otro grupo con ese nombre.")
        group.name = clean_name
    if payload.description is not None:
        group.description = payload.description.strip() or None
    await log_admin_action(
        db,
        admin,
        "group.update",
        "user_group",
        group.id,
        after={"name": group.name, "description": group.description},
        request=request,
    )
    await db.commit()
    await db.refresh(group)
    member_ids = list(
        (
            await db.scalars(
                select(UserGroupMember.user_id).where(UserGroupMember.group_id == group.id)
            )
        ).all()
    )
    return UserGroupRead(
        id=group.id,
        name=group.name,
        description=group.description,
        member_count=len(member_ids),
        member_ids=member_ids,
        created_at=group.created_at,
    )


@router.delete("/groups/{group_id}")
async def delete_group(
    request: Request,
    group_id: uuid.UUID,
    db: DbSession,
    admin: User = Depends(require_admin("maintenance.manage")),
) -> dict[str, bool]:
    group = await db.get(UserGroup, group_id)
    if group is None:
        raise HTTPException(status_code=404, detail="Grupo no encontrado.")
    await log_admin_action(
        db,
        admin,
        "group.delete",
        "user_group",
        group.id,
        before={"name": group.name},
        request=request,
    )
    await db.execute(delete(UserGroupMember).where(UserGroupMember.group_id == group.id))
    await db.delete(group)
    await db.commit()
    return {"deleted": True}
