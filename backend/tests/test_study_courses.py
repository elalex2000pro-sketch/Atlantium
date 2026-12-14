"""Los vínculos de tareas y notas respetan la propiedad de las asignaturas."""
import asyncio
from datetime import datetime, timezone
from io import BytesIO
from uuid import UUID, uuid4

import pytest
from openpyxl import load_workbook

from app.api.v1.tasks import _build_optimized_plan
from app.db.session import get_db
from app.models.task import Task
from app.models.user import User
from test_chat_flow import account
from test_peer_classwork import client


@pytest.mark.parametrize("section", ["tasks", "grades"])
def test_study_course_scope_and_unlink(client, section):
    owner, _, _ = account(client, "studyowner")
    other, _, _ = account(client, "studyother")
    endpoint = f"/api/v1/{section}"

    def course(headers):
        result = client.post("/api/v1/courses", headers=headers, json={"name": "Biología"})
        assert result.status_code == 201
        return result.json()["id"]

    mine, theirs = course(owner), course(other)
    result = client.post(endpoint, headers=owner, json={"title": "Células", "course_id": mine})
    assert result.status_code == 201
    record = result.json()
    assert record["course_id"] == mine
    path = f"{endpoint}/{record['id']}"
    for unavailable in (theirs, str(uuid4())):
        payload = {"title": "Cambio no válido", "course_id": unavailable}
        for method, url in (("POST", endpoint), ("PATCH", path)):
            denied = client.request(method, url, headers=owner, json=payload)
            assert denied.status_code == 404
            assert denied.json()["detail"] == "Asignatura no encontrada"
        items = client.get(endpoint, headers=owner).json()
        assert len(items) == 1
        assert (items[0]["title"], items[0]["course_id"]) == ("Células", mine)

    assert client.patch(path, headers=owner, json={"course_id": None}).json()["course_id"] is None
    assert client.patch(path, headers=owner, json={"course_id": mine}).json()["course_id"] == mine
    assert client.get(endpoint, headers=other).json() == []


def test_preexisting_unavailable_course_never_shows_a_foreign_name(client):
    owner, profile, _ = account(client, "studyhistory")
    other, _, _ = account(client, "studylegacy")
    course = client.post("/api/v1/courses", headers=other, json={"name": "Privada"}).json()
    task = client.post("/api/v1/tasks", headers=owner, json={"title": "Ensayo"}).json()

    async def simulate_old_record():
        async for db in client.app.dependency_overrides[get_db]():
            record = await db.get(Task, UUID(task["id"]))
            record.course_id = UUID(course["id"])
            record.target_start_at = datetime(2030, 5, 5, 10, tzinfo=timezone.utc)
            record.target_end_at = datetime(2030, 5, 5, 11, tzinfo=timezone.utc)
            await db.commit()
            user = await db.get(User, UUID(profile["id"]))
            plan = await _build_optimized_plan(db, user, [])
            assert plan.scheduled[0].course_name is None

    asyncio.run(simulate_old_record())
    agenda = client.get("/api/v1/schedule/day?date=2030-05-05", headers=owner).json()
    assert agenda["items"][0]["course_name"] is None
    response = client.get("/api/v1/exports/tasks.xlsx", headers=owner)
    assert load_workbook(BytesIO(response.content)).active["B2"].value == "Sin asignatura"
