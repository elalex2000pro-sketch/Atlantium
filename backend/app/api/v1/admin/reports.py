"""Triaje administrativo de reportes (ATL-095), respuestas al alumno, CSV y Google Sheets."""
from __future__ import annotations

import csv
import io
import uuid
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import StreamingResponse
from sqlalchemy import func, or_, select

from app.api.deps import DbSession, require_admin
from app.db.base import utcnow
from app.models.admin import AdminAnnouncement
from app.models.bug_report import BugReport
from app.models.user import User
from app.schemas.admin import AdminReportRead, AdminReportUpdate
from app.services.admin_audit import log_admin_action
from app.services.sheets_sync import (
    enqueue_report_sync,
    get_sheets_queue_summary,
    sync_pending_sheets_jobs,
)

router = APIRouter(prefix="/reports", tags=["admin-reports"])


def escape_csv_cell(value: Any) -> str:
    """Neutraliza inyección de fórmulas en Excel/Sheets prefijando apóstrofo."""
    text = str("" if value is None else value)
    if text and text[0] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + text
    return text


def _serialize_report(report: BugReport, email: str) -> AdminReportRead:
    return AdminReportRead(
        id=report.id,
        user_id=report.user_id,
        user_email=email,
        category=report.category,
        message=report.message,
        route=report.route,
        app_version=report.app_version,
        platform=report.platform,
        status=report.status,
        priority=report.priority,
        duplicate_of_id=report.duplicate_of_id,
        internal_notes=report.internal_notes,
        resolution_message=report.resolution_message,
        resolved_at=report.resolved_at,
        sheet_sync_status=report.sheet_sync_status,
        sheet_synced_at=report.sheet_synced_at,
        sheet_last_error=report.sheet_last_error,
        created_at=report.created_at,
        updated_at=report.updated_at,
    )


@router.get("/sheets/status")
async def sheets_status(
    db: DbSession,
    _admin: User = Depends(require_admin("reports.manage")),
) -> dict[str, Any]:
    return await get_sheets_queue_summary(db)


@router.post("/sheets/sync")
async def sheets_sync_now(
    request: Request,
    db: DbSession,
    admin: User = Depends(require_admin("sheets.manage")),
) -> dict[str, Any]:
    result = await sync_pending_sheets_jobs(db, limit=100)
    await log_admin_action(
        db,
        admin,
        "sheets.sync_manual",
        "sheet_sync_queue",
        after=result,
        request=request,
    )
    await db.commit()
    return result


@router.get("/export.csv")
async def export_reports_csv(
    db: DbSession,
    _admin: User = Depends(require_admin("reports.manage")),
) -> StreamingResponse:
    rows = (
        await db.execute(
            select(BugReport, User.email)
            .join(User, User.id == BugReport.user_id)
            .order_by(BugReport.created_at.desc())
        )
    ).all()
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(
        [
            "id",
            "fecha",
            "email",
            "categoria",
            "estado",
            "prioridad",
            "ruta",
            "plataforma",
            "version",
            "sheets",
            "mensaje",
            "respuesta_alumno",
        ]
    )
    for report, email in rows:
        writer.writerow(
            [
                escape_csv_cell(report.id),
                escape_csv_cell(report.created_at.isoformat() if report.created_at else ""),
                escape_csv_cell(email),
                escape_csv_cell(report.category),
                escape_csv_cell(report.status),
                escape_csv_cell(report.priority),
                escape_csv_cell(report.route),
                escape_csv_cell(report.platform),
                escape_csv_cell(report.app_version),
                escape_csv_cell(report.sheet_sync_status),
                escape_csv_cell(report.message),
                escape_csv_cell(report.resolution_message),
            ]
        )
    buf.seek(0)
    return StreamingResponse(
        iter([buf.getvalue()]),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="atlantium-reportes.csv"'},
    )


@router.get("")
async def list_reports(
    db: DbSession,
    status_filter: str | None = Query(default=None, alias="status"),
    category: str | None = None,
    priority: str | None = None,
    search: str | None = None,
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    _admin: User = Depends(require_admin("reports.manage")),
) -> dict[str, Any]:
    stmt = select(BugReport, User.email).join(User, User.id == BugReport.user_id)
    if status_filter:
        stmt = stmt.where(BugReport.status == status_filter.strip())
    if category:
        stmt = stmt.where(BugReport.category == category.strip())
    if priority:
        stmt = stmt.where(BugReport.priority == priority.strip())
    if search:
        term = f"%{search.strip().lower()}%"
        stmt = stmt.where(
            or_(
                func.lower(BugReport.message).like(term),
                func.lower(func.coalesce(BugReport.route, "")).like(term),
                func.lower(User.email).like(term),
            )
        )
    stmt = stmt.order_by(BugReport.created_at.desc()).offset(offset).limit(limit)
    rows = (await db.execute(stmt)).all()

    by_status = dict(
        (
            await db.execute(
                select(BugReport.status, func.count(BugReport.id)).group_by(BugReport.status)
            )
        ).all()
    )
    return {
        "items": [_serialize_report(rep, email).model_dump() for rep, email in rows],
        "counts": {k: int(v) for k, v in by_status.items()},
    }


@router.patch("/{report_id}", response_model=AdminReportRead)
async def update_report(
    request: Request,
    report_id: uuid.UUID,
    payload: AdminReportUpdate,
    db: DbSession,
    admin: User = Depends(require_admin("reports.manage")),
) -> AdminReportRead:
    report = await db.get(BugReport, report_id)
    if report is None:
        raise HTTPException(status_code=404, detail="Reporte no encontrado.")
    owner = await db.get(User, report.user_id)
    owner_email = owner.email if owner else "eliminado"

    before = {
        "status": report.status,
        "priority": report.priority,
        "duplicate_of_id": str(report.duplicate_of_id) if report.duplicate_of_id else None,
        "resolution_message": report.resolution_message,
    }
    if payload.status is not None:
        report.status = payload.status
        if payload.status == "resolved":
            report.resolved_at = utcnow()
            report.resolved_by_id = admin.id
        elif payload.status in ("open", "in_review", "planned"):
            report.resolved_at = None
    if payload.priority is not None:
        report.priority = payload.priority
    if payload.duplicate_of_id is not None:
        if payload.duplicate_of_id == report.id:
            raise HTTPException(status_code=400, detail="Un reporte no puede duplicarse a sí mismo.")
        dup_target = await db.get(BugReport, payload.duplicate_of_id)
        if dup_target is None:
            raise HTTPException(status_code=404, detail="El reporte original indicado no existe.")
        report.duplicate_of_id = payload.duplicate_of_id
    if payload.internal_notes is not None:
        report.internal_notes = payload.internal_notes.strip() or None

    send_student_notice = False
    if payload.resolution_message is not None:
        cleaned_msg = payload.resolution_message.strip() or None
        if cleaned_msg and cleaned_msg != report.resolution_message:
            send_student_notice = True
        report.resolution_message = cleaned_msg

    if send_student_notice and report.resolution_message:
        db.add(
            AdminAnnouncement(
                title="Actualización sobre tu reporte",
                body=report.resolution_message,
                kind="report_update",
                severity="success" if report.status == "resolved" else "info",
                href="/settings",
                status="published",
                target_groups=[],
                target_user_ids=[str(report.user_id)],
                published_at=utcnow(),
                created_by_id=admin.id,
            )
        )

    await enqueue_report_sync(db, report.id)
    await log_admin_action(
        db,
        admin,
        "report.update",
        "bug_report",
        report.id,
        reason=payload.reason,
        before=before,
        after={
            "status": report.status,
            "priority": report.priority,
            "duplicate_of_id": str(report.duplicate_of_id) if report.duplicate_of_id else None,
            "notified_user": send_student_notice,
        },
        request=request,
    )
    await db.commit()
    await db.refresh(report)
    return _serialize_report(report, owner_email)
