"""Las fechas de estudio conservan el instante de alta a lectura, también en SQLite."""
from datetime import datetime, timezone
from uuid import uuid4

import pytest

from app.schemas.schedule import DailyAgendaItem
from app.schemas.task import OptimizedPlanItem
from test_chat_flow import account
from test_peer_classwork import client


def test_task_dates_survive_reload_and_dst(client):
    owner, _, _ = account(client, "studytimes")
    root = "/api/v1/tasks"
    result = client.post(root, headers=owner, json={
        "title": "Entregar el comentario", "due_at": "2030-01-21T23:59:00+01:00",
    })
    assert result.status_code == 201
    task = result.json()
    path = f"{root}/{task['id']}"
    expected = datetime(2030, 1, 21, 22, 59, tzinfo=timezone.utc)
    for copy in (task, client.get(path, headers=owner).json(), client.get(root, headers=owner).json()[0]):
        assert datetime.fromisoformat(copy["due_at"]) == expected
        for stamp in ("created_at", "updated_at"):
            assert datetime.fromisoformat(copy[stamp]).tzinfo is not None

    # Media hora después de medianoche en horario de verano pertenece al día UTC anterior.
    result = client.patch(path, headers=owner, json={"due_at": "2030-06-02T00:30:00+02:00"})
    assert result.status_code == 200
    updated = client.get(path, headers=owner).json()
    assert datetime.fromisoformat(updated["due_at"]) == datetime(2030, 6, 1, 22, 30, tzinfo=timezone.utc)
    # La hora 02:30 se repite al cambiar de horario de verano a invierno.
    for offset in ("+01:00", "+02:00"):
        date = "2030-10-27T02:30:00" + offset
        response = client.patch(path, headers=owner, json={"due_at": date})
        assert datetime.fromisoformat(response.json()["due_at"]) == datetime.fromisoformat(date)
    assert client.patch(path, headers=owner, json={"due_at": None}).json()["due_at"] is None
    assert client.get(path, headers=owner).json()["due_at"] is None


@pytest.mark.parametrize("kind", ["agenda", "plan"])
def test_schedule_instants_with_sqlite_and_aware_values(kind):
    start = datetime(2030, 3, 31, 0, 55)
    end = datetime.fromisoformat("2030-03-31T03:25:00+02:00")
    props = dict(
        task_id=uuid4(), title="Genética", course_name=None, priority="short_task",
        start_at=start, end_at=end,
    )
    if kind == "agenda":
        item = DailyAgendaItem(**props, completed=False)
    else:
        item = OptimizedPlanItem(
            **props, parent_task_id=None, due_at=end, effective_due_at=start, estimated_minutes=30,
        )
    fields = item.model_dump(mode="json")
    assert datetime.fromisoformat(fields["start_at"]) == start.replace(tzinfo=timezone.utc)
    assert datetime.fromisoformat(fields["end_at"]) == end
    if kind == "plan":
        assert datetime.fromisoformat(fields["effective_due_at"]) == start.replace(tzinfo=timezone.utc)
        assert datetime.fromisoformat(fields["due_at"]) == end



def test_registration_validates_the_timezone_before_saving(client):
    data = {"email": "zones@example.com", "password": "TimeStudy123", "timezone": "Invalid/Zone"}
    route = "/api/v1/auth/register"
    assert client.post(route, json=data).status_code == 422
    response = client.post(route, json={**data, "timezone": " Europe/Madrid "})
    assert response.status_code == 201
    headers = {"Authorization": f"Bearer {response.json()['access_token']}"}
    assert client.get("/api/v1/auth/me", headers=headers).json()["timezone"] == "Europe/Madrid"


def test_invalid_legacy_timezone_allows_reading_the_agenda_and_repairing_settings(client):
    import asyncio
    from uuid import UUID

    from app.db.session import get_db
    from app.models.user import User

    headers, profile, _ = account(client, "oldzone")

    async def set_invalid_zone():
        async for db in client.app.dependency_overrides[get_db]():
            user = await db.get(User, UUID(profile["id"]))
            user.timezone = "Invalid/Zone"
            await db.commit()

    asyncio.run(set_invalid_zone())
    for endpoint in ("schedule/today", "schedule/day", "tasks/optimized", "exports/tasks.xlsx"):
        assert client.get("/api/v1/" + endpoint, headers=headers).status_code == 200
    repaired = client.patch("/api/v1/auth/me", headers=headers, json={
        "full_name": "Estudiante", "timezone": "Asia/Tokyo",
    })
    assert repaired.status_code == 200
    assert repaired.json()["timezone"] == "Asia/Tokyo"
