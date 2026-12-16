"""Pruebas del ciclo de vida de cursos de Moodle y detección de entregas (ATL-001, ATL-009, ATL-010)."""
from __future__ import annotations

import asyncio
import uuid
from uuid import UUID

from app.api.deps import get_db
from app.connectors.base import NormalizedCourse, NormalizedTask
from app.models.course import Course
from app.models.enums import DeliveryStatus, Provider, SourcePlatform, TaskPriority, TaskStatus
from app.models.task import Task
from app.models.user import User
from app.services.sync_service import _upsert_courses, _upsert_tasks
from test_chat_flow import account
from test_peer_classwork import client  # noqa: F401


def test_moodle_course_archive_persists_across_sync_and_restores(client) -> None:
    owner, profile, _ = account(client, "moodlelifecycle")

    async def seed_and_sync(step: str, course_id: UUID | None = None) -> UUID:
        async for db in client.app.dependency_overrides[get_db]():
            user = await db.get(User, UUID(profile["id"]))
            assert user is not None
            if step == "seed":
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
                db.add(
                    Task(
                        user_id=user.id,
                        course_id=course.id,
                        source=SourcePlatform.moodle,
                        external_id="assign-1",
                        title="Práctica 1",
                        estimated_minutes=60,
                        priority=TaskPriority.short_task,
                        status=TaskStatus.pending,
                    )
                )
                await db.commit()
                return course.id

            if step == "sync_color":
                await _upsert_courses(
                    db,
                    user,
                    Provider.moodle,
                    [NormalizedCourse(external_id="moodle-101", name="Física II", code="FIS2", color="#ef4444")],
                )
                await db.commit()
                return course_id  # type: ignore[return-value]

            if step == "resync_archived":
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
                return course_id  # type: ignore[return-value]

        raise RuntimeError("No db session")

    course_id = asyncio.run(seed_and_sync("seed"))

    # Editar color (ATL-009) y comprobar que el sync lo preserva
    patch_res = client.patch(
        f"/api/v1/courses/{course_id}",
        json={"color": "#10b981"},
        headers=owner,
    )
    assert patch_res.status_code == 200, patch_res.text
    assert patch_res.json()["color"] == "#10b981"

    asyncio.run(seed_and_sync("sync_color", course_id))
    courses_after_color = client.get("/api/v1/courses", headers=owner).json()
    assert next(c["color"] for c in courses_after_color if c["id"] == str(course_id)) == "#10b981"

    # Borrar/ocultar asignatura de Moodle (ATL-010)
    del_res = client.delete(f"/api/v1/courses/{course_id}", headers=owner)
    assert del_res.status_code == 204
    assert all(item["id"] != str(course_id) for item in client.get("/api/v1/courses", headers=owner).json())

    # Resincronizar: no debe reaparecer en activos
    asyncio.run(seed_and_sync("resync_archived", course_id))
    assert all(item["id"] != str(course_id) for item in client.get("/api/v1/courses", headers=owner).json())

    list_all = client.get("/api/v1/courses?include_archived=true", headers=owner).json()
    assert any(item["id"] == str(course_id) and item["archived_at"] is not None for item in list_all)

    # Restaurar asignatura oculta
    restore_res = client.post(f"/api/v1/courses/{course_id}/restore", headers=owner)
    assert restore_res.status_code == 200, restore_res.text
    assert restore_res.json()["archived_at"] is None


def test_auto_detected_delivery_completes_subtasks(client) -> None:
    _, profile, _ = account(client, "autosubtasks")

    async def run_check() -> tuple[TaskStatus, DeliveryStatus, TaskStatus]:
        async for db in client.app.dependency_overrides[get_db]():
            user = await db.get(User, UUID(profile["id"]))
            assert user is not None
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
            return parent.status, parent.delivery_status, subtask.status

        raise RuntimeError("No db session")

    parent_status, delivery_status, subtask_status = asyncio.run(run_check())
    assert parent_status == TaskStatus.completed
    assert delivery_status == DeliveryStatus.confirmed
    assert subtask_status == TaskStatus.completed
