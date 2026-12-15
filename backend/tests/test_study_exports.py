"""Los documentos XLSX conservan el contenido y la hora local del estudiante."""
from datetime import datetime, timezone
from io import BytesIO
from zoneinfo import ZoneInfo

from openpyxl import load_workbook

from test_chat_flow import account
from test_peer_classwork import client


def _sheet(client, owner, section):
    response = client.get(f"/api/v1/exports/{section}.xlsx", headers=owner)
    assert response.status_code == 200
    assert response.headers["content-type"].endswith("spreadsheetml.sheet")
    return load_workbook(BytesIO(response.content)).active


def _madrid(client):
    owner, _, _ = account(client, "studyexport")
    result = client.patch("/api/v1/auth/me", headers=owner, json={
        "full_name": "Estudiante", "timezone": "Europe/Madrid",
    })
    assert result.status_code == 200
    return owner


def test_task_sheet_preserves_text_time_and_numbers(client):
    owner = _madrid(client)
    course = client.post("/api/v1/courses", headers=owner, json={"name": "#N/A"}).json()
    description = "=2+2\n" + "A" * 32762 + "=3+4\núltima línea"
    response = client.post("/api/v1/tasks", headers=owner, json={
        "title": "=2+2", "course_id": course["id"], "estimated_minutes": 45,
        "due_at": "2030-07-04T22:15:00Z", "description": description,
    })
    assert response.status_code == 201
    sheet = _sheet(client, owner, "tasks")
    assert sheet["E2"].value == "05/07/2030 00:15"
    assert sheet["F2"].value == 45
    assert sheet["A2"].value == "=2+2"
    assert sheet["B2"].value == "#N/A"
    assert all(sheet[key].data_type == "s" for key in ("A2", "B2", "G2", "H2"))
    assert sheet["G2"].value + sheet["H2"].value == description
    assert sheet["H1"].value == "Descripción (2)"
    other, _, _ = account(client, "studyblank")
    assert _sheet(client, other, "tasks").max_row == 1


def test_notebook_sheet_long_unicode_and_line_breaks(client):
    owner = _madrid(client)
    content = "📝" * 17000 + "\n" * 300 + "explicación\t" * 5500 + "fin"
    response = client.post("/api/v1/notebooks", headers=owner, json={
        "title": "=Práctica", "content": content,
    })
    assert response.status_code == 201
    updated = datetime.fromisoformat(response.json()["updated_at"])
    if updated.tzinfo is None:
        updated = updated.replace(tzinfo=timezone.utc)
    sheet = _sheet(client, owner, "notebooks")
    cells = sheet[2][2:]
    assert "".join(cell.value for cell in cells) == content
    assert all(len(cell.value.encode("utf-16-le")) <= 65534 for cell in cells)
    assert all(cell.value.count("\n") <= 253 for cell in cells)
    assert sheet["A2"].value == "=Práctica" and sheet["A2"].data_type == "s"
    assert sheet["B2"].value == updated.astimezone(ZoneInfo("Europe/Madrid")).strftime("%d/%m/%Y %H:%M")
    assert sheet["D1"].value == "Contenido (2)"
    assert sheet["D2"].alignment.wrap_text is True


def test_unprintable_text_keeps_sheet_readable(client):
    owner = _madrid(client)
    response = client.post("/api/v1/tasks", headers=owner, json={
        "title": "Resumen\u000b de historia", "description": "Uno\u001b\nDos",
    })
    assert response.status_code == 201
    sheet = _sheet(client, owner, "tasks")
    assert sheet["A2"].value == "Resumen� de historia"
    assert sheet["G2"].value == "Uno�\nDos"
    assert sheet["E2"].value is None
