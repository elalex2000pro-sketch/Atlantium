"""Gestión administrativa de comunicados, novedades y nuevas versiones."""
from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import func, select

from app.api.deps import DbSession, require_admin
from app.db.base import utcnow
from app.models.admin import AdminAnnouncement, AnnouncementReceipt
from app.models.user import User
from app.schemas.admin import (
    AdminAnnouncementCreate,
    AdminAnnouncementRead,
    AdminAnnouncementUpdate,
)
from app.services.admin_audit import log_admin_action

router = APIRouter(prefix="/announcements", tags=["admin-announcements"])


async def _serialize_announcement(
    db: DbSession, ann: AdminAnnouncement
) -> AdminAnnouncementRead:
    read_count = int(
        await db.scalar(
            select(func.count(AnnouncementReceipt.user_id)).where(
                AnnouncementReceipt.announcement_id == ann.id
            )
        )
        or 0
    )
    return AdminAnnouncementRead(
        id=ann.id,
        title=ann.title,
        body=ann.body,
        kind=ann.kind,
        severity=ann.severity,
        href=ann.href,
        status=ann.status,
        target_groups=list(ann.target_groups or []),
        target_user_ids=list(ann.target_user_ids or []),
        app_version=ann.app_version,
        published_at=ann.published_at,
        expires_at=ann.expires_at,
        read_count=read_count,
        created_at=ann.created_at,
        updated_at=ann.updated_at,
    )


@router.get("", response_model=list[AdminAnnouncementRead])
async def list_announcements(
    db: DbSession,
    _admin: User = Depends(require_admin("announcements.manage")),
) -> list[AdminAnnouncementRead]:
    rows = list(
        (
            await db.scalars(
                select(AdminAnnouncement).order_by(AdminAnnouncement.created_at.desc())
            )
        ).all()
    )
    return [await _serialize_announcement(db, a) for a in rows]


@router.post("", response_model=AdminAnnouncementRead, status_code=status.HTTP_201_CREATED)
async def create_announcement(
    request: Request,
    payload: AdminAnnouncementCreate,
    db: DbSession,
    admin: User = Depends(require_admin("announcements.manage")),
) -> AdminAnnouncementRead:
    ann = AdminAnnouncement(
        title=payload.title.strip(),
        body=payload.body.strip(),
        kind=payload.kind,
        severity=payload.severity,
        href=(payload.href or "").strip() or None,
        status=payload.status,
        target_groups=[g.strip().lower() for g in payload.target_groups if g.strip()],
        target_user_ids=[u.strip() for u in payload.target_user_ids if u.strip()],
        app_version=(payload.app_version or "").strip() or None,
        published_at=utcnow() if payload.status == "published" else None,
        expires_at=payload.expires_at,
        created_by_id=admin.id,
    )
    db.add(ann)
    await db.flush()
    await log_admin_action(
        db,
        admin,
        "announcement.create",
        "announcement",
        ann.id,
        after={"title": ann.title, "status": ann.status, "kind": ann.kind},
        request=request,
    )
    await db.commit()
    await db.refresh(ann)
    return await _serialize_announcement(db, ann)


@router.patch("/{announcement_id}", response_model=AdminAnnouncementRead)
async def update_announcement(
    request: Request,
    announcement_id: uuid.UUID,
    payload: AdminAnnouncementUpdate,
    db: DbSession,
    admin: User = Depends(require_admin("announcements.manage")),
) -> AdminAnnouncementRead:
    ann = await db.get(AdminAnnouncement, announcement_id)
    if ann is None:
        raise HTTPException(status_code=404, detail="Comunicado no encontrado.")
    before = {"title": ann.title, "status": ann.status}
    if payload.title is not None:
        ann.title = payload.title.strip()
    if payload.body is not None:
        ann.body = payload.body.strip()
    if payload.kind is not None:
        ann.kind = payload.kind
    if payload.severity is not None:
        ann.severity = payload.severity
    if payload.href is not None:
        ann.href = payload.href.strip() or None
    if payload.status is not None:
        ann.status = payload.status
        if payload.status == "published" and ann.published_at is None:
            ann.published_at = utcnow()
    if payload.target_groups is not None:
        ann.target_groups = [g.strip().lower() for g in payload.target_groups if g.strip()]
    if payload.target_user_ids is not None:
        ann.target_user_ids = [u.strip() for u in payload.target_user_ids if u.strip()]
    if payload.app_version is not None:
        ann.app_version = payload.app_version.strip() or None
    if payload.expires_at is not None:
        ann.expires_at = payload.expires_at
    await log_admin_action(
        db,
        admin,
        "announcement.update",
        "announcement",
        ann.id,
        before=before,
        after={"title": ann.title, "status": ann.status},
        request=request,
    )
    await db.commit()
    await db.refresh(ann)
    return await _serialize_announcement(db, ann)


@router.delete("/{announcement_id}")
async def delete_announcement(
    request: Request,
    announcement_id: uuid.UUID,
    db: DbSession,
    admin: User = Depends(require_admin("announcements.manage")),
) -> dict[str, bool]:
    ann = await db.get(AdminAnnouncement, announcement_id)
    if ann is None:
        raise HTTPException(status_code=404, detail="Comunicado no encontrado.")
    await log_admin_action(
        db,
        admin,
        "announcement.delete",
        "announcement",
        ann.id,
        before={"title": ann.title},
        request=request,
    )
    await db.delete(ann)
    await db.commit()
    return {"deleted": True}
