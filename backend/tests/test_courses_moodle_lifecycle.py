"""Pruebas del ciclo de vida de cursos de Moodle y detección de entregas (ATL-001, ATL-009, ATL-010)."""
from __future__ import annotations

import uuid

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.connectors.base import NormalizedCourse, NormalizedTask
from app.models.course import Course
from app.models.enums import DeliveryStatus, Provider, SourcePlatform, TaskPriority, TaskStatus
from app.models.task import Task
from app.models.user import User
from app.services.sync_service import _upsert_courses, _upsert_tasks


@pytest.mark.asyncio
async def test_moodle_course_archive_persists_across_sync_and_restores(
    client: AsyncClient,
    db: AsyncSession,
    auth_headers: dict[str, str],
) -> None:
    user = (await db.execute(select(User).limit(1))).scalar_one()

    # 1. Crear asignatura sincronizada de Moodle
    course = Course(
        user_id=user.id,
        source=SourcePlatform.moodle,
        external_id="moodle-101",
        name="Física II",
        code="FIS2",
        color="#6366f1",
    )
    db.add(course)
    await db.flush()

    pending_task = Task(
        user_id=user.id,
        course_id=course.id,
        source=SourcePlatform.moodle,
        external_id="assign-1",
        title="Práctica 1",
        estimated_minutes=60,
        priority=TaskPriority.short_task,
        status=TaskStatus.pending,
    )
    db.add(pending_task)
    await db.commit()

    # 2. Editar color (ATL-009) y comprobar que el sync lo preserva
    patch_res = await client.patch(
        f"/api/v1/courses/{course.id}",
        json={"color": "#10b981"},
        headers=auth_headers,
    )
    assert patch_res.status_code == 200
    assert patch_res.json()["color"] == "#10b981"

    await _upsert_courses(
        db,
        user,
        Provider.moodle,
        [NormalizedCourse(external_id="moodle-101", name="Física II", code="FIS2", color="#ef4444")],
    )
    await db.commit()
    await db.refresh(course)
    assert course.color == "#10b981"

    # 3. Borrar/ocultar asignatura de Moodle (ATL-010)
    del_res = await client.delete(f"/api/v1/courses/{course.id}", headers=auth_headers)
    assert del_res.status_code == 204

    list_active = await client.get("/api/v1/courses", headers=auth_headers)
    assert list_active.status_code == 200
    assert all(item["id"] != str(course.id) for item in list_active.json())

    # 4. Resincronizar: no debe reaparecer en activos ni crear tareas nuevas
    await _upsert_courses(
        db,
        user,
        Provider.moodle,
        [NormalizedCourse(external_id="moodle-101", name="Física II", code="FIS2")],
    )
    await _upsert_tasks(
        db,
        user,
        Provider.moodle,
        [
            NormalizedTask(
                external_id="assign-2",
                title="Práctica 2",
                course_external_id="moodle-101",
            )
        ],
    )
    await db.commit()

    list_after_sync = await client.get("/api/v1/courses", headers=auth_headers)
    assert all(item["id"] != str(course.id) for item in list_after_sync.json())

    list_all = await client.get("/api/v1/courses?include_archived=true", headers=auth_headers)
    assert any(item["id"] == str(course.id) and item["archived_at"] is not None for item in list_all.json())

    # 5. Restaurar asignatura oculta
    restore_res = await client.post(f"/api/v1/courses/{course.id}/restore", headers=auth_headers)
    assert restore_res.status_code == 200
    assert restore_res.json()["archived_at"] is None


@pytest.mark.asyncio
async def test_auto_detected_delivery_completes_subtasks(
    db: AsyncSession,
    auth_headers: dict[str, str],  # noqa: ARG001 - asegura usuario autenticado creado
) -> None:
    user = (await db.execute(select(User).limit(1))).scalar_one()
    course = Course(
        user_id=user.id,
        source=SourcePlatform.moodle,
        external_id=f"moodle-{uuid.uuid4()}",
        name="Matemáticas",
    )
    db.add(course)
    await db.flush()

    parent = Task(
        user_id=user.id,
        course_id=course.id,
        source=SourcePlatform.moodle,
        external_id="assign-auto-1",
        title="Entrega tema 3",
        estimated_minutes=60,
        priority=TaskPriority.short_task,
        status=TaskStatus.pending,
        delivery_status=DeliveryStatus.none,
    )
    db.add(parent)
    await db.flush()

    subtask = Task(
        user_id=user.id,
        course_id=course.id,
        parent_task_id=parent.id,
        source=SourcePlatform.manual,
        external_id=f"sub-{uuid.uuid4()}",
        title="Parte 1",
        estimated_minutes=30,
        priority=TaskPriority.short_task,
        status=TaskStatus.pending,
    )
    db.add(subtask)
    await db.commit()

    await _upsert_tasks(
        db,
        user,
        Provider.moodle,
        [
            NormalizedTask(
                external_id="assign-auto-1",
                title="Entrega tema 3",
                course_external_id=course.external_id,
                completed=True,
                completion_known=True,
            )
        ],
    )
    await db.commit()
    await db.refresh(parent)
    await db.refresh(subtask)

    assert parent.status == TaskStatus.completed
    assert parent.delivery_status == DeliveryStatus.confirmed
    assert subtask.status == TaskStatus.completed
