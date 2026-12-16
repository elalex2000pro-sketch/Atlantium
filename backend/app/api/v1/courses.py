"""Endpoints de cursos/asignaturas."""
from __future__ import annotations

import uuid

from fastapi import APIRouter, status
from sqlalchemy import select

from app.api.deps import CurrentUser, DbSession, get_owned_course
from app.db.base import utcnow
from app.models.course import Course
from app.models.enums import SourcePlatform, TaskStatus
from app.models.task import Task
from app.schemas.course import CourseCreate, CourseRead, CourseUpdate
from app.services.realtime import notify

router = APIRouter(prefix="/courses", tags=["courses"])


@router.get("", response_model=list[CourseRead])
async def list_courses(
    current_user: CurrentUser,
    db: DbSession,
    include_archived: bool = False,
) -> list[Course]:
    stmt = select(Course).where(Course.user_id == current_user.id)
    if not include_archived:
        stmt = stmt.where(Course.archived_at.is_(None))
    result = await db.execute(stmt.order_by(Course.name))
    return list(result.scalars().all())


@router.post("", response_model=CourseRead, status_code=status.HTTP_201_CREATED)
async def create_course(
    payload: CourseCreate, current_user: CurrentUser, db: DbSession
) -> Course:
    """Crea una asignatura manual (sin plataforma externa)."""
    course = Course(
        user_id=current_user.id,
        source=SourcePlatform.manual,
        external_id=f"manual-{uuid.uuid4()}",
        name=payload.name,
        code=payload.code,
        color=payload.color,
        teacher=payload.teacher,
    )
    db.add(course)
    await db.commit()
    await db.refresh(course)
    notify(current_user.id, "courses", {"action": "created", "id": str(course.id)})
    return course


@router.patch("/{course_id}", response_model=CourseRead)
async def update_course(
    course_id: uuid.UUID,
    payload: CourseUpdate,
    current_user: CurrentUser,
    db: DbSession,
) -> Course:
    course = await get_owned_course(db, current_user.id, course_id)
    for field, value in payload.model_dump(exclude_unset=True).items():
        setattr(course, field, value)
    await db.commit()
    await db.refresh(course)
    notify(current_user.id, "courses", {"action": "updated", "id": str(course.id)})
    return course


@router.delete("/{course_id}", status_code=status.HTTP_204_NO_CONTENT, response_model=None)
async def delete_course(
    course_id: uuid.UUID, current_user: CurrentUser, db: DbSession
) -> None:
    course = await get_owned_course(db, current_user.id, course_id)
    if course.source != SourcePlatform.manual:
        course.archived_at = utcnow()
        task_rows = await db.execute(
            select(Task).where(
                Task.user_id == current_user.id,
                Task.course_id == course.id,
                Task.status.in_([TaskStatus.pending, TaskStatus.in_progress]),
            )
        )
        for task in task_rows.scalars().all():
            task.status = TaskStatus.archived
        await db.commit()
        notify(current_user.id, "courses", {"action": "archived", "id": str(course_id)})
        return

    await db.delete(course)
    await db.commit()
    notify(current_user.id, "courses", {"action": "deleted", "id": str(course_id)})


@router.post("/{course_id}/restore", response_model=CourseRead)
async def restore_course(
    course_id: uuid.UUID, current_user: CurrentUser, db: DbSession
) -> Course:
    course = await get_owned_course(db, current_user.id, course_id)
    course.archived_at = None
    await db.commit()
    await db.refresh(course)
    notify(current_user.id, "courses", {"action": "restored", "id": str(course.id)})
    return course
