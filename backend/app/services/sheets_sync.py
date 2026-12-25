"""Cola persistente e idempotente para sincronizar reportes ATL-095 a Google Sheets sin IA."""
from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
import uuid
from datetime import timedelta
from typing import Any

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.logging import get_logger
from app.db.base import utcnow
from app.models.admin import SheetSyncJob
from app.models.bug_report import BugReport

logger = get_logger(__name__)

_BACKOFF_MINUTES: tuple[int, ...] = (1, 5, 15, 60, 180, 360)
_MAX_ATTEMPTS = 8


def is_sheets_configured() -> bool:
    return bool(
        settings.google_sheets_spreadsheet_id.strip()
        and settings.google_sheets_credentials_json.strip()
    )


def pseudonymize_user_id(user_id: uuid.UUID) -> str:
    """Identificador pseudonimizado estable para minimizar datos personales en Sheets."""
    digest = hmac.new(
        settings.secret_key.encode("utf-8"),
        str(user_id).encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()
    return f"usr_{digest[:12]}"


def _escape_sheet_cell(value: str | None) -> str:
    text = str(value or "")
    if text and text[0] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + text
    return text


def _build_report_row(report: BugReport) -> list[str]:
    created_iso = report.created_at.isoformat() if report.created_at else ""
    summary = " ".join(report.message.split())[:120]
    return [
        str(report.id),
        created_iso,
        _escape_sheet_cell(summary),
        _escape_sheet_cell(report.category),
        _escape_sheet_cell(report.route or "/"),
        _escape_sheet_cell(report.message),
        "1",
        _escape_sheet_cell(report.priority),
        "Por revisar",
        "-",
        _escape_sheet_cell(f"{report.platform} · {report.app_version or 's/v'} · {pseudonymize_user_id(report.user_id)}"),
        _escape_sheet_cell(report.status),
        "",
    ]


async def enqueue_report_sync(db: AsyncSession, report_id: uuid.UUID) -> SheetSyncJob:
    """Crea o reprograma el trabajo idempotente de sincronización para un reporte."""
    initial_status = "pending" if is_sheets_configured() else "pending_config"
    now = utcnow()
    existing = await db.scalar(select(SheetSyncJob).where(SheetSyncJob.report_id == report_id))
    if existing is None:
        job = SheetSyncJob(
            report_id=report_id,
            status=initial_status,
            attempts=0,
            next_retry_at=now if initial_status == "pending" else None,
            sheet_row_key=str(report_id),
        )
        db.add(job)
    else:
        job = existing
        job.status = initial_status
        job.next_retry_at = now if initial_status == "pending" else None
        job.last_error = None

    report = await db.get(BugReport, report_id)
    if report is not None:
        report.sheet_sync_status = initial_status
        if initial_status == "pending":
            report.sheet_last_error = None
    return job


def _build_sheets_client():
    from google.oauth2 import service_account
    from googleapiclient.discovery import build

    info = json.loads(settings.google_sheets_credentials_json)
    creds = service_account.Credentials.from_service_account_info(
        info,
        scopes=["https://www.googleapis.com/auth/spreadsheets"],
    )
    return build("sheets", "v4", credentials=creds, cache_discovery=False)


def _upsert_rows_sync(
    service: Any,
    spreadsheet_id: str,
    feedback_tab: str,
    state_tab: str,
    rows: list[tuple[str, list[str]]],
    last_created_iso: str,
    last_id: str,
) -> None:
    values_api = service.spreadsheets().values()
    col_a = values_api.get(
        spreadsheetId=spreadsheet_id,
        range=f"'{feedback_tab}'!A:A",
    ).execute()
    existing_values = col_a.get("values", [])
    index_by_id: dict[str, int] = {}
    for row_idx, cell_list in enumerate(existing_values, start=1):
        if cell_list and cell_list[0]:
            index_by_id[str(cell_list[0]).strip()] = row_idx

    updates = []
    appends = []
    for report_id_str, row_values in rows:
        existing_row_num = index_by_id.get(report_id_str)
        if existing_row_num is not None:
            updates.append(
                {
                    "range": f"'{feedback_tab}'!A{existing_row_num}:M{existing_row_num}",
                    "values": [row_values],
                }
            )
        else:
            appends.append(row_values)

    if updates:
        values_api.batchUpdate(
            spreadsheetId=spreadsheet_id,
            body={"valueInputOption": "RAW", "data": updates},
        ).execute()

    if appends:
        values_api.append(
            spreadsheetId=spreadsheet_id,
            range=f"'{feedback_tab}'!A:M",
            valueInputOption="RAW",
            insertDataOption="INSERT_ROWS",
            body={"values": appends},
        ).execute()

    values_api.update(
        spreadsheetId=spreadsheet_id,
        range=f"'{state_tab}'!A2:D2",
        valueInputOption="RAW",
        body={
            "values": [
                [
                    "FALSE",
                    last_created_iso,
                    last_id,
                    json.dumps([rid for rid, _ in rows[-50:]]),
                ]
            ]
        },
    ).execute()


async def sync_pending_sheets_jobs(
    db: AsyncSession,
    *,
    limit: int = 50,
    client_override: Any | None = None,
) -> dict[str, Any]:
    """Procesa trabajos pendientes hacia Google Sheets con reintentos e idempotencia."""
    if client_override is None and not is_sheets_configured():
        # Marcar pendientes como pending_config sin fallar ni perder registros.
        pending = list(
            (await db.scalars(select(SheetSyncJob).where(SheetSyncJob.status == "pending"))).all()
        )
        for job in pending:
            job.status = "pending_config"
            report = await db.get(BugReport, job.report_id)
            if report is not None:
                report.sheet_sync_status = "pending_config"
        if pending:
            await db.commit()
        return {"configured": False, "synced": 0, "failed": 0, "pending_config": len(pending)}

    now = utcnow()
    jobs = list(
        (
            await db.scalars(
                select(SheetSyncJob)
                .where(
                    SheetSyncJob.status.in_(("pending", "pending_config")),
                    or_(
                        SheetSyncJob.next_retry_at.is_(None),
                        SheetSyncJob.next_retry_at <= now,
                    ),
                )
                .order_by(SheetSyncJob.created_at.asc())
                .limit(limit)
            )
        ).all()
    )
    if not jobs:
        return {"configured": True, "synced": 0, "failed": 0, "pending_config": 0}

    rows: list[tuple[str, list[str]]] = []
    job_report_pairs: list[tuple[SheetSyncJob, BugReport]] = []
    for job in jobs:
        report = await db.get(BugReport, job.report_id)
        if report is None:
            continue
        rows.append((str(report.id), _build_report_row(report)))
        job_report_pairs.append((job, report))

    if not rows:
        return {"configured": True, "synced": 0, "failed": 0, "pending_config": 0}

    try:
        service = client_override or await asyncio.to_thread(_build_sheets_client)
        last_report = job_report_pairs[-1][1]
        last_created_iso = last_report.created_at.isoformat() if last_report.created_at else now.isoformat()
        await asyncio.to_thread(
            _upsert_rows_sync,
            service,
            settings.google_sheets_spreadsheet_id.strip() or "mock-spreadsheet",
            settings.google_sheets_feedback_tab,
            settings.google_sheets_state_tab,
            rows,
            last_created_iso,
            str(last_report.id),
        )
    except Exception as exc:  # noqa: BLE001 - registra reintento sin tumbar la API/worker
        err_text = str(exc)[:500]
        logger.warning("Fallo al sincronizar reportes con Google Sheets: %s", err_text)
        for job, report in job_report_pairs:
            job.attempts = int(job.attempts or 0) + 1
            job.last_error = err_text
            if job.attempts >= _MAX_ATTEMPTS:
                job.status = "failed"
                job.next_retry_at = None
                report.sheet_sync_status = "failed"
            else:
                delay_min = _BACKOFF_MINUTES[min(job.attempts - 1, len(_BACKOFF_MINUTES) - 1)]
                job.status = "pending"
                job.next_retry_at = now + timedelta(minutes=delay_min)
                report.sheet_sync_status = "pending"
            report.sheet_last_error = err_text
        await db.commit()
        return {"configured": True, "synced": 0, "failed": len(job_report_pairs), "error": err_text}

    for job, report in job_report_pairs:
        job.status = "synced"
        job.attempts = int(job.attempts or 0) + 1
        job.last_error = None
        job.next_retry_at = None
        report.sheet_sync_status = "synced"
        report.sheet_synced_at = now
        report.sheet_last_error = None
    await db.commit()
    return {"configured": True, "synced": len(job_report_pairs), "failed": 0, "pending_config": 0}


async def get_sheets_queue_summary(db: AsyncSession) -> dict[str, Any]:
    rows = (
        await db.execute(
            select(SheetSyncJob.status, func.count(SheetSyncJob.id)).group_by(SheetSyncJob.status)
        )
    ).all()
    counts = {status_name: int(cnt) for status_name, cnt in rows}
    last_errors = list(
        (
            await db.scalars(
                select(SheetSyncJob.last_error)
                .where(SheetSyncJob.last_error.is_not(None))
                .order_by(SheetSyncJob.updated_at.desc())
                .limit(5)
            )
        ).all()
    )
    return {
        "configured": is_sheets_configured(),
        "spreadsheet_configured": bool(settings.google_sheets_spreadsheet_id.strip()),
        "feedback_tab": settings.google_sheets_feedback_tab,
        "state_tab": settings.google_sheets_state_tab,
        "counts": {
            "pending": counts.get("pending", 0),
            "pending_config": counts.get("pending_config", 0),
            "synced": counts.get("synced", 0),
            "failed": counts.get("failed", 0),
        },
        "recent_errors": [e for e in last_errors if e],
    }
