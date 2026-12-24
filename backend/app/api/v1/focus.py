"""Sesiones de enfoque (Pomodoro) y estadisticas de estudio."""
from __future__ import annotations

import uuid
from datetime import timedelta

from fastapi import APIRouter, HTTPException, Query, status
from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert

from app.api.deps import CurrentUser, DbSession
from app.db.base import utcnow
from app.models.focus_session import FocusSession, FocusSessionReceipt
from app.schemas.focus import FocusDay, FocusSessionCreate, FocusSessionRead, FocusStats

router = APIRouter(prefix="/focus", tags=["focus"])


async def reserve_session(
    db: DbSession, user_id: uuid.UUID, client_session_id: uuid.UUID, payload: FocusSessionCreate
) -> tuple[FocusSessionReceipt, bool]:
    insert = sqlite_insert if db.get_bind().dialect.name == "sqlite" else pg_insert
    receipt = await db.scalar(
        insert(FocusSessionReceipt)
        .values(
            user_id=user_id,
            client_session_id=client_session_id,
            minutes=payload.minutes,
            kind=payload.kind,
        )
        .on_conflict_do_nothing(index_elements=["user_id", "client_session_id"])
        .returning(FocusSessionReceipt)
    )
    if receipt is not None:
        return receipt, True

    # Read in a separate statement after any concurrent insert commits.
    existing = (
        await db.scalars(
            select(FocusSessionReceipt).where(
                FocusSessionReceipt.user_id == user_id,
                FocusSessionReceipt.client_session_id == client_session_id,
            )
        )
    ).one()
    return existing, False


@router.post(
    "/sessions",
    response_model=FocusSessionRead,
    status_code=status.HTTP_201_CREATED,
    responses={
        409: {"description": "Identificador ya utilizado con otros datos"},
        410: {"description": "La sesión registrada fue eliminada"},
    },
)
async def log_session(
    payload: FocusSessionCreate, current_user: CurrentUser, db: DbSession
) -> FocusSession:
    receipt = None
    if payload.client_session_id is not None:
        receipt, created = await reserve_session(db, current_user.id, payload.client_session_id, payload)
        if not created:
            if (receipt.minutes, receipt.kind) != (payload.minutes, payload.kind):
                raise HTTPException(409, "El identificador ya corresponde a otra sesión.")
            if receipt.session_id is not None:
                session = await db.get(FocusSession, receipt.session_id)
                if session is not None:
                    return session
            raise HTTPException(410, "La sesión registrada fue eliminada.")

    session = FocusSession(
        user_id=current_user.id, minutes=payload.minutes, kind=payload.kind
    )
    db.add(session)
    if receipt is not None:
        await db.flush()
        receipt.session_id = session.id
    await db.commit()
    return session


@router.get("/sessions", response_model=list[FocusSessionRead])
async def list_sessions(
    current_user: CurrentUser, db: DbSession, limit: int = Query(default=20, ge=1, le=100)
) -> list[FocusSession]:
    result = await db.execute(
        select(FocusSession)
        .where(FocusSession.user_id == current_user.id)
        .order_by(FocusSession.finished_at.desc())
        .limit(limit)
    )
    return list(result.scalars().all())


@router.delete(
    "/sessions/{session_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    response_model=None,
)
async def delete_session(
    session_id: uuid.UUID, current_user: CurrentUser, db: DbSession
) -> None:
    session = await db.get(FocusSession, session_id)
    if session is None or session.user_id != current_user.id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Sesion no encontrada"
        )
    await db.delete(session)
    await db.commit()


@router.get("/stats", response_model=FocusStats)
async def focus_stats(current_user: CurrentUser, db: DbSession) -> FocusStats:
    now = utcnow()
    since = now - timedelta(days=60)
    result = await db.execute(
        select(FocusSession).where(
            FocusSession.user_id == current_user.id,
            FocusSession.kind == "focus",
            FocusSession.finished_at >= since,
        )
    )
    sessions = list(result.scalars().all())

    per_day: dict[str, int] = {}
    for session in sessions:
        key = session.finished_at.date().isoformat()
        per_day[key] = per_day.get(key, 0) + session.minutes

    today = now.date()
    today_minutes = per_day.get(today.isoformat(), 0)
    week_days = [(today - timedelta(days=offset)) for offset in range(6, -1, -1)]
    week_day_keys = {day.isoformat() for day in week_days}
    week_minutes = sum(per_day.get(day.isoformat(), 0) for day in week_days)
    week_sessions = sum(
        1 for session in sessions if session.finished_at.date().isoformat() in week_day_keys
    )

    # Racha: dias consecutivos con al menos una sesion, contando hoy o ayer.
    streak = 0
    cursor = today if per_day.get(today.isoformat(), 0) > 0 else today - timedelta(days=1)
    while per_day.get(cursor.isoformat(), 0) > 0:
        streak += 1
        cursor -= timedelta(days=1)

    total_sessions = await db.scalar(
        select(func.count())
        .select_from(FocusSession)
        .where(FocusSession.user_id == current_user.id, FocusSession.kind == "focus")
    )

    return FocusStats(
        today_minutes=today_minutes,
        week_minutes=week_minutes,
        streak_days=streak,
        total_sessions=int(total_sessions or 0),
        week_sessions=week_sessions,
        days=[
            FocusDay(date=day.isoformat(), minutes=per_day.get(day.isoformat(), 0))
            for day in week_days
        ],
    )
