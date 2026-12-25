"""Analíticas agregadas y actividad operativa por cuenta (sin contenido privado ni pulsaciones)."""
from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, or_, select

from app.api.deps import DbSession, require_admin
from app.db.base import utcnow
from app.models.admin import UserActivityEvent
from app.models.bug_report import BugReport
from app.models.user import User

router = APIRouter(prefix="/analytics", tags=["admin-analytics"])


def _ensure_utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    return dt.replace(tzinfo=UTC) if dt.tzinfo is None else dt.astimezone(UTC)


@router.get("/overview")
async def get_analytics_overview(
    db: DbSession,
    days: int = Query(default=30, ge=1, le=180),
    _admin: User = Depends(require_admin("analytics.read")),
) -> dict[str, Any]:
    now = utcnow()
    since = now - timedelta(days=days)
    d1 = now - timedelta(days=1)
    d7 = now - timedelta(days=7)
    d30 = now - timedelta(days=30)

    total_users = int(await db.scalar(select(func.count(User.id))) or 0)
    suspended_users = int(
        await db.scalar(select(func.count(User.id)).where(User.is_suspended.is_(True))) or 0
    )
    dau = int(await db.scalar(select(func.count(User.id)).where(User.last_seen_at >= d1)) or 0)
    wau = int(await db.scalar(select(func.count(User.id)).where(User.last_seen_at >= d7)) or 0)
    mau = int(await db.scalar(select(func.count(User.id)).where(User.last_seen_at >= d30)) or 0)
    inactive_7d = int(
        await db.scalar(
            select(func.count(User.id)).where(or_(User.last_seen_at.is_(None), User.last_seen_at < d7))
        )
        or 0
    )
    inactive_30d = int(
        await db.scalar(
            select(func.count(User.id)).where(
                or_(User.last_seen_at.is_(None), User.last_seen_at < d30)
            )
        )
        or 0
    )
    new_users_period = int(
        await db.scalar(select(func.count(User.id)).where(User.created_at >= since)) or 0
    )

    # Retención simple: % de cuentas creadas hace >= 7 días que volvieron en los últimos 7 días.
    cohort_7d_total = int(
        await db.scalar(select(func.count(User.id)).where(User.created_at <= d7)) or 0
    )
    cohort_7d_retained = int(
        await db.scalar(
            select(func.count(User.id)).where(User.created_at <= d7, User.last_seen_at >= d7)
        )
        or 0
    )
    retention_7d_pct = (
        round((cohort_7d_retained / cohort_7d_total) * 100, 1) if cohort_7d_total else 0.0
    )

    total_active_seconds = int(
        await db.scalar(
            select(func.coalesce(func.sum(UserActivityEvent.duration_seconds), 0)).where(
                UserActivityEvent.created_at >= since
            )
        )
        or 0
    )

    section_rows = (
        await db.execute(
            select(
                UserActivityEvent.section,
                func.count(UserActivityEvent.id),
                func.coalesce(func.sum(UserActivityEvent.duration_seconds), 0),
                func.count(func.distinct(UserActivityEvent.user_id)),
            )
            .where(
                UserActivityEvent.created_at >= since,
                UserActivityEvent.section.is_not(None),
            )
            .group_by(UserActivityEvent.section)
            .order_by(func.coalesce(func.sum(UserActivityEvent.duration_seconds), 0).desc())
        )
    ).all()

    error_rows = (
        await db.execute(
            select(
                UserActivityEvent.section,
                UserActivityEvent.app_version,
                UserActivityEvent.platform,
                func.count(UserActivityEvent.id),
            )
            .where(
                UserActivityEvent.created_at >= since,
                UserActivityEvent.event_type == "client_error",
            )
            .group_by(
                UserActivityEvent.section,
                UserActivityEvent.app_version,
                UserActivityEvent.platform,
            )
            .order_by(func.count(UserActivityEvent.id).desc())
            .limit(20)
        )
    ).all()

    # Actividad operativa por cuenta (decisión 2-A: sin contenido privado ni pulsaciones).
    user_activity_rows = (
        await db.execute(
            select(
                User.id,
                User.email,
                User.full_name,
                User.last_seen_at,
                func.count(UserActivityEvent.id),
                func.coalesce(func.sum(UserActivityEvent.duration_seconds), 0),
            )
            .outerjoin(
                UserActivityEvent,
                (UserActivityEvent.user_id == User.id) & (UserActivityEvent.created_at >= since),
            )
            .group_by(User.id, User.email, User.full_name, User.last_seen_at)
            .order_by(func.coalesce(func.sum(UserActivityEvent.duration_seconds), 0).desc())
            .limit(30)
        )
    ).all()

    open_reports = int(
        await db.scalar(
            select(func.count(BugReport.id)).where(
                BugReport.status.in_(("open", "in_review", "planned"))
            )
        )
        or 0
    )

    return {
        "period_days": days,
        "privacy_scope": "operational_only_no_private_content",
        "kpis": {
            "total_users": total_users,
            "new_users_period": new_users_period,
            "suspended_users": suspended_users,
            "dau": dau,
            "wau": wau,
            "mau": mau,
            "inactive_7d": inactive_7d,
            "inactive_30d": inactive_30d,
            "retention_7d_pct": retention_7d_pct,
            "active_minutes_period": round(total_active_seconds / 60, 1),
            "open_reports": open_reports,
        },
        "sections": [
            {
                "section": str(sec),
                "events": int(cnt),
                "active_seconds": int(secs),
                "active_minutes": round(int(secs) / 60, 1),
                "unique_users": int(uniq),
            }
            for sec, cnt, secs, uniq in section_rows
        ],
        "errors_by_version": [
            {
                "section": sec or "other",
                "app_version": ver or "desconocida",
                "platform": plat,
                "count": int(cnt),
            }
            for sec, ver, plat, cnt in error_rows
        ],
        "users_activity": [
            {
                "user_id": str(uid),
                "email": email,
                "full_name": full_name,
                "last_seen_at": last_seen.isoformat() if last_seen else None,
                "days_inactive": (
                    (now - _ensure_utc(last_seen)).days  # type: ignore[operator]
                    if last_seen is not None
                    else None
                ),
                "events": int(ev_cnt),
                "active_minutes": round(int(secs) / 60, 1),
            }
            for uid, email, full_name, last_seen, ev_cnt, secs in user_activity_rows
        ],
    }
