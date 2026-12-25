"""Operación: salud de servicios, almacenamiento, exportaciones CSV seguras e informe semanal."""
from __future__ import annotations

import csv
import io
import time
from datetime import timedelta
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import StreamingResponse
from sqlalchemy import func, select, text

from app.api.deps import DbSession, require_admin
from app.api.v1.admin.reports import escape_csv_cell
from app.core.config import settings
from app.db.base import utcnow
from app.models.admin import (
    AdminAuditLog,
    AdminSurvey,
    FeatureFlag,
    UserActivityEvent,
)
from app.models.bug_report import BugReport
from app.models.document import Document
from app.models.shared_class import SharedClass
from app.models.storage_cleanup import StorageCleanup
from app.models.user import User
from app.services.feature_flags import EMERGENCY_FLAG_KEY, ensure_default_features
from app.services.realtime import manager
from app.services.sheets_sync import get_sheets_queue_summary

router = APIRouter(prefix="/operations", tags=["admin-operations"])


@router.get("/health")
async def get_operations_health(
    db: DbSession,
    _admin: User = Depends(require_admin("operations.manage")),
) -> dict[str, Any]:
    start = time.perf_counter()
    await db.execute(text("SELECT 1"))
    db_latency_ms = round((time.perf_counter() - start) * 1000, 2)

    await ensure_default_features(db)
    emergency = await db.scalar(select(FeatureFlag).where(FeatureFlag.key == EMERGENCY_FLAG_KEY))

    total_users = int(await db.scalar(select(func.count(User.id))) or 0)
    active_7d = int(
        await db.scalar(
            select(func.count(User.id)).where(User.last_seen_at >= utcnow() - timedelta(days=7))
        )
        or 0
    )
    inactive_7d = max(0, total_users - active_7d)
    open_reports = int(
        await db.scalar(
            select(func.count(BugReport.id)).where(
                BugReport.status.in_(("open", "in_review", "planned"))
            )
        )
        or 0
    )
    active_surveys = int(
        await db.scalar(select(func.count(AdminSurvey.id)).where(AdminSurvey.status == "active"))
        or 0
    )
    total_classes = int(await db.scalar(select(func.count(SharedClass.id))) or 0)
    total_documents = int(await db.scalar(select(func.count(Document.id))) or 0)
    storage_bytes = int(
        await db.scalar(select(func.coalesce(func.sum(Document.size_bytes), 0))) or 0
    )
    cleanup_pending = int(await db.scalar(select(func.count(StorageCleanup.id))) or 0)
    sheets = await get_sheets_queue_summary(db)

    ws_connected = 0
    if hasattr(manager, "_connections"):
        ws_connected = sum(len(conns) for conns in manager._connections.values())  # type: ignore[attr-defined]

    return {
        "environment": settings.environment,
        "storage_backend": settings.storage_backend,
        "db_latency_ms": db_latency_ms,
        "ws_connections": ws_connected,
        "emergency_mode": emergency.mode if emergency else "active",
        "emergency_reason": emergency.reason if emergency else None,
        "admin_require_2fa": bool(settings.admin_require_2fa),
        "counts": {
            "users_total": total_users,
            "users_active_7d": active_7d,
            "users_inactive_7d": inactive_7d,
            "reports_open": open_reports,
            "surveys_active": active_surveys,
            "classes_total": total_classes,
            "documents_total": total_documents,
            "storage_used_mb": round(storage_bytes / (1024 * 1024), 2),
            "storage_limit_mb": settings.storage_max_project_mb,
            "cleanup_pending": cleanup_pending,
        },
        "sheets": sheets,
    }


@router.get("/weekly-report")
async def get_weekly_report(
    db: DbSession,
    format: str = Query(default="json", pattern="^(json|markdown)$"),
    _admin: User = Depends(require_admin("operations.manage")),
):
    now = utcnow()
    since = now - timedelta(days=7)

    new_users = int(
        await db.scalar(select(func.count(User.id)).where(User.created_at >= since)) or 0
    )
    wau = int(
        await db.scalar(select(func.count(User.id)).where(User.last_seen_at >= since)) or 0
    )
    reports_new = int(
        await db.scalar(select(func.count(BugReport.id)).where(BugReport.created_at >= since)) or 0
    )
    reports_resolved = int(
        await db.scalar(select(func.count(BugReport.id)).where(BugReport.resolved_at >= since)) or 0
    )
    errors_7d = int(
        await db.scalar(
            select(func.count(UserActivityEvent.id)).where(
                UserActivityEvent.created_at >= since,
                UserActivityEvent.event_type == "client_error",
            )
        )
        or 0
    )
    audit_actions = int(
        await db.scalar(
            select(func.count(AdminAuditLog.id)).where(AdminAuditLog.created_at >= since)
        )
        or 0
    )
    top_sections = (
        await db.execute(
            select(
                UserActivityEvent.section,
                func.coalesce(func.sum(UserActivityEvent.duration_seconds), 0),
            )
            .where(
                UserActivityEvent.created_at >= since,
                UserActivityEvent.section.is_not(None),
            )
            .group_by(UserActivityEvent.section)
            .order_by(func.coalesce(func.sum(UserActivityEvent.duration_seconds), 0).desc())
            .limit(8)
        )
    ).all()

    report_data = {
        "generated_at": now.isoformat(),
        "window_days": 7,
        "new_users": new_users,
        "wau": wau,
        "reports_new": reports_new,
        "reports_resolved": reports_resolved,
        "client_errors": errors_7d,
        "audit_actions": audit_actions,
        "top_sections": [
            {"section": str(sec), "active_minutes": round(int(secs) / 60, 1)}
            for sec, secs in top_sections
        ],
    }

    if format == "markdown":
        lines = [
            f"# Informe semanal de Atlantium ({now.strftime('%Y-%m-%d')})",
            "",
            f"- Nuevos usuarios (7d): **{new_users}**",
            f"- Usuarios activos semanales (WAU): **{wau}**",
            f"- Reportes recibidos: **{reports_new}** (resueltos: **{reports_resolved}**)",
            f"- Errores de cliente registrados: **{errors_7d}**",
            f"- Acciones administrativas auditadas: **{audit_actions}**",
            "",
            "## Apartados más usados",
        ]
        if report_data["top_sections"]:
            for item in report_data["top_sections"]:
                lines.append(f"- `{item['section']}`: {item['active_minutes']} min")
        else:
            lines.append("- Sin datos suficientes en los últimos 7 días.")
        md_body = "\n".join(lines) + "\n"
        return StreamingResponse(
            iter([md_body]),
            media_type="text/markdown; charset=utf-8",
            headers={"Content-Disposition": 'attachment; filename="atlantium-informe-semanal.md"'},
        )
    return report_data


@router.get("/export/{kind}.csv")
async def export_operations_csv(
    kind: str,
    db: DbSession,
    _admin: User = Depends(require_admin("operations.manage")),
) -> StreamingResponse:
    buf = io.StringIO()
    writer = csv.writer(buf)

    if kind == "users":
        rows = list((await db.scalars(select(User).order_by(User.created_at.desc()))).all())
        writer.writerow(
            [
                "id",
                "email",
                "nombre",
                "username",
                "verificado",
                "superadmin",
                "suspendido",
                "creado",
                "ultima_conexion",
            ]
        )
        for u in rows:
            writer.writerow(
                [
                    escape_csv_cell(u.id),
                    escape_csv_cell(u.email),
                    escape_csv_cell(u.full_name),
                    escape_csv_cell(u.username),
                    escape_csv_cell(u.is_verified),
                    escape_csv_cell(u.is_superadmin),
                    escape_csv_cell(u.is_suspended),
                    escape_csv_cell(u.created_at.isoformat() if u.created_at else ""),
                    escape_csv_cell(u.last_seen_at.isoformat() if u.last_seen_at else ""),
                ]
            )
    elif kind == "audit":
        rows = list(
            (
                await db.scalars(
                    select(AdminAuditLog).order_by(AdminAuditLog.created_at.desc()).limit(2000)
                )
            ).all()
        )
        writer.writerow(["id", "fecha", "actor", "accion", "tipo", "objetivo", "motivo", "ip"])
        for a in rows:
            writer.writerow(
                [
                    escape_csv_cell(a.id),
                    escape_csv_cell(a.created_at.isoformat() if a.created_at else ""),
                    escape_csv_cell(a.actor_email),
                    escape_csv_cell(a.action),
                    escape_csv_cell(a.target_type),
                    escape_csv_cell(a.target_id),
                    escape_csv_cell(a.reason),
                    escape_csv_cell(a.ip_prefix),
                ]
            )
    elif kind == "analytics":
        rows = (
            await db.execute(
                select(
                    UserActivityEvent.section,
                    UserActivityEvent.event_type,
                    func.count(UserActivityEvent.id),
                    func.coalesce(func.sum(UserActivityEvent.duration_seconds), 0),
                )
                .group_by(UserActivityEvent.section, UserActivityEvent.event_type)
                .order_by(UserActivityEvent.section.asc())
            )
        ).all()
        writer.writerow(["apartado", "tipo_evento", "eventos", "segundos_activos"])
        for sec, ev_type, cnt, secs in rows:
            writer.writerow(
                [
                    escape_csv_cell(sec or "other"),
                    escape_csv_cell(ev_type),
                    escape_csv_cell(cnt),
                    escape_csv_cell(secs),
                ]
            )
    else:
        raise HTTPException(status_code=404, detail="Tipo de exportación no válido.")

    buf.seek(0)
    return StreamingResponse(
        iter([buf.getvalue()]),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="atlantium-{kind}.csv"'},
    )
