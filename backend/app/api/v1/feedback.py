"""Endpoints para reportes de fallos y sugerencias dentro de la app (ATL-095)."""

from fastapi import APIRouter, Request, status
from sqlalchemy import select

from app.api.deps import CurrentUser, DbSession
from app.core.rate_limit import limiter
from app.models.bug_report import BugReport
from app.schemas.feedback import BugReportCreate, BugReportMineRead, BugReportRead
from app.services.sheets_sync import enqueue_report_sync

router = APIRouter(prefix="/feedback", tags=["feedback"])


@router.post("", response_model=BugReportRead, status_code=status.HTTP_201_CREATED)
@limiter.limit("5/minute")
async def submit_feedback(
    request: Request,
    payload: BugReportCreate,
    current_user: CurrentUser,
    db: DbSession,
) -> BugReport:
    """Guarda un reporte de fallo o sugerencia asociado a la cuenta autenticada."""
    report = BugReport(
        user_id=current_user.id,
        category=payload.category,
        message=payload.message,
        route=payload.route,
        app_version=payload.app_version,
        platform=payload.platform,
    )
    db.add(report)
    await db.flush()
    await enqueue_report_sync(db, report.id)
    await db.commit()
    await db.refresh(report)
    return report


@router.get("/mine", response_model=list[BugReportMineRead])
async def list_my_feedback(
    current_user: CurrentUser,
    db: DbSession,
) -> list[BugReport]:
    """Devuelve los últimos 20 reportes enviados por la cuenta autenticada."""
    result = await db.scalars(
        select(BugReport)
        .where(BugReport.user_id == current_user.id)
        .order_by(BugReport.created_at.desc(), BugReport.id.desc())
        .limit(20)
    )
    return list(result.all())
