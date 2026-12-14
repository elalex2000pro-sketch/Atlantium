"""Servicio de planificacion: conecta el planner puro con la base de datos."""
from __future__ import annotations

import uuid
from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.logging import get_logger
from app.db.base import utcnow
from app.models.course import Course
from app.models.enums import SourcePlatform, TaskPriority, TaskStatus
from app.models.schedule_block import ScheduleBlock
from app.models.task import Task
from app.models.user import User
from app.services.planner import (
    AvailabilityBlock,
    PlannerTask,
    PlanningResult,
    build_plan,
    split_minutes,
)

logger = get_logger(__name__)

_HORIZON_DAYS = 14


async def reserve_plan_write(session: AsyncSession) -> None:
    """SQLite ignora FOR UPDATE. Reserva la escritura antes de leer el plan."""
    if session.get_bind().dialect.name == "sqlite":
        connection = await session.connection()
        raw = await connection.get_raw_connection()
        if not raw.driver_connection.in_transaction:
            await connection.exec_driver_sql("BEGIN IMMEDIATE")


async def replan_user(session: AsyncSession, user: User, *, now: datetime | None = None) -> PlanningResult:
    """Recalcula el trabajo pendiente, sin regenerar las sesiones terminadas."""
    await reserve_plan_write(session)
    now = now or utcnow()
    # Bloquear primero las tareas principales y en el mismo orden en cada cálculo.
    result = await session.execute(
        select(Task).where(
            Task.user_id == user.id,
            Task.parent_task_id.is_(None),
            Task.status.in_([TaskStatus.pending, TaskStatus.in_progress]),
        ).order_by(Task.id).with_for_update()
    )
    tasks = list(result.scalars().all())
    parts = await _planned_parts(session, user.id, tasks)
    course_names = await _course_name_map(session, user.id)
    planner_tasks = []
    for task in tasks:
        done = sum(
            part.estimated_minutes for part in parts[task.id].values()
            if part.status == TaskStatus.completed
        )
        remaining = task.estimated_minutes - done
        if remaining <= 0:
            # Reducir la estimación no equivale a marcar la tarea como hecha.
            continue
        planner_tasks.append(PlannerTask(
            task_id=task.id,
            title=task.title,
            # Una edición puede dejar un resto inferior al mínimo admitido.
            estimated_minutes=max(5, remaining),
            due_at=task.due_at,
            course_name=course_names.get(task.course_id),
        ))

    blocks = await _availability_blocks(session, user.id)
    occupied = await _completed_slots(session, user.id, now) if blocks else []
    plan = build_plan(
        planner_tasks,
        blocks,
        now=now,
        user_tz=user.timezone or "UTC",
        safety_margin_hours=settings.safety_margin_hours,
        max_session_minutes=settings.max_session_minutes,
        min_session_minutes=settings.min_session_minutes,
        horizon_days=_HORIZON_DAYS,
        occupied=occupied,
    )

    await _persist_plan(session, tasks, parts, plan)
    await session.commit()
    logger.info(
        "Plan recalculado: %d tareas, %d sin programar",
        len(plan.plans),
        len(plan.unscheduled_task_ids),
    )
    return plan


async def _planned_parts(
    session: AsyncSession, user_id: uuid.UUID, parents: list[Task]
) -> dict[uuid.UUID, dict[int, Task]]:
    parts: dict[uuid.UUID, dict[int, Task]] = {task.id: {} for task in parents}
    if not parts:
        return parts
    result = await session.execute(
        select(Task).where(
            Task.user_id == user_id,
            Task.source == SourcePlatform.manual,
            Task.parent_task_id.in_(parts.keys()),
        ).order_by(Task.id).with_for_update()
    )
    for part in result.scalars():
        prefix = f"plan-{part.parent_task_id}-"
        number = part.external_id.removeprefix(prefix)
        if part.external_id.startswith(prefix) and number.isdecimal():
            parts[part.parent_task_id][int(number)] = part
    return parts


async def _completed_slots(
    session: AsyncSession, user_id: uuid.UUID, now: datetime
) -> list[tuple[datetime, datetime]]:
    result = await session.execute(
        select(Task.target_start_at, Task.target_end_at).where(
            Task.user_id == user_id,
            Task.status == TaskStatus.completed,
            Task.target_start_at.is_not(None),
            Task.target_end_at > now,
        )
    )

    def aware(value: datetime) -> datetime:
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)

    return [(aware(start), aware(end)) for start, end in result.all()]


async def _persist_plan(
    session: AsyncSession,
    parents: list[Task],
    parts: dict[uuid.UUID, dict[int, Task]],
    plan: PlanningResult,
) -> None:
    """Actualiza las partes abiertas por número sin cambiar sus identificadores."""
    plans = {item.task_id: item for item in plan.plans}
    for parent in parents:
        parent.target_start_at = None
        parent.target_end_at = None
        current = parts[parent.id]
        pending = {
            index: part for index, part in current.items()
            if part.status in (TaskStatus.pending, TaskStatus.in_progress)
        }
        fixed = current.keys() - pending.keys()
        item = plans.get(parent.id)
        if item and item.sessions:
            sessions = sorted(item.sessions, key=lambda block: block.start_at)
            if not fixed and len(sessions) == 1 and item.is_fully_scheduled:
                parent.target_start_at = sessions[0].start_at
                parent.target_end_at = sessions[0].end_at
            else:
                parent.status = TaskStatus.in_progress
                required = len(split_minutes(
                    item.estimated_minutes, settings.max_session_minutes, settings.min_session_minutes,
                ))
                total = max(len(fixed) + required, max(fixed, default=0))
                numbers = (n for n in range(1, total + 1) if n not in fixed)
                for index, block in zip(numbers, sessions):
                    part = pending.pop(index, None)
                    if part is None:
                        part = Task(
                            user_id=parent.user_id,
                            parent_task_id=parent.id,
                            source=SourcePlatform.manual,
                            external_id=f"plan-{parent.id}-{index}",
                            status=TaskStatus.pending,
                        )
                        session.add(part)
                    label = f" (Parte {index}/{total})"
                    part.title = parent.title[:500 - len(label)] + label
                    part.course_id = parent.course_id
                    part.description = parent.description
                    part.due_at = parent.due_at
                    part.estimated_minutes = block.duration_minutes
                    part.priority = item.priority
                    part.target_start_at = block.start_at
                    part.target_end_at = block.end_at
        # Solo se retiran partes generadas y pendientes que ya no tienen hueco.
        for obsolete in pending.values():
            await session.delete(obsolete)


async def _course_name_map(session: AsyncSession, user_id: uuid.UUID) -> dict:
    result = await session.execute(select(Course.id, Course.name).where(Course.user_id == user_id))
    return {row.id: row.name for row in result.all()}


async def _availability_blocks(session: AsyncSession, user_id: uuid.UUID) -> list[AvailabilityBlock]:
    result = await session.execute(
        select(ScheduleBlock).where(
            ScheduleBlock.user_id == user_id,
            ScheduleBlock.is_active.is_(True),
        )
    )
    return [
        AvailabilityBlock(
            day_of_week=b.day_of_week,
            start_time=b.start_time,
            end_time=b.end_time,
        )
        for b in result.scalars().all()
    ]
