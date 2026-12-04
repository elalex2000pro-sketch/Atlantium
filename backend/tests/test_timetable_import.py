from unittest.mock import AsyncMock

import pytest

from app.core.config import settings
from app.services import ai_gateway
from test_chat_flow import account
from test_peer_classwork import client


TIMETABLE_URL = "/api/v1/timetable"


def upload(client, headers, filename, content, mime):
    response = client.post(
        "/api/v1/files", headers=headers, files={"file": (filename, content, mime)}
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


def test_import_without_ai_adds_classes_to_existing_timetable(client, monkeypatch):
    monkeypatch.setattr(settings, "ai_enabled", False)
    monkeypatch.setattr(settings, "ai_api_key", "")
    load_profile = AsyncMock(side_effect=AssertionError("El importador no debe consultar IA"))
    monkeypatch.setattr(ai_gateway, "load_profile", load_profile)
    headers, _, _ = account(client, "student")
    previous_id = upload(client, headers, "actual.txt", b"Martes 11:00-12:00 Historia", "text/plain")
    previous = client.post(f"{TIMETABLE_URL}/import", headers=headers, json={"document_id": previous_id})
    assert previous.status_code == 201, previous.text

    document_id = upload(
        client, headers, "horario.txt",
        b"Lunes 08:00-10:00 Matematicas Aula 3\nLunes 08:00-10:00 Matematicas Aula 3",
        "text/plain",
    )
    response = client.post(f"{TIMETABLE_URL}/import", headers=headers, json={"document_id": document_id})

    load_profile.assert_not_awaited()
    assert response.status_code == 201, response.text
    result = response.json()
    assert result["source"] == "heuristic"
    assert result["created"] == 1
    entry, = result["entries"]
    assert (entry["day_of_week"], entry["start_time"], entry["end_time"]) == (0, "08:00:00", "10:00:00")
    assert (entry["title"], entry["location"]) == ("Matematicas", "Aula 3")
    assert client.get(TIMETABLE_URL, headers=headers).json() == [entry, *previous.json()["entries"]]


@pytest.mark.parametrize(("filename", "content", "mime", "detail"), [
    ("invalido.txt", b"Lunes 11:00-10:00 Fisica", "text/plain", "No se detectaron clases"),
    ("foto.png", b"foto simulada", "image/png", "Las imágenes no se pueden importar"),
])
def test_invalid_replacement_preserves_timetable(client, filename, content, mime, detail):
    headers, _, _ = account(client, "student")
    previous = client.post(TIMETABLE_URL, headers=headers, json={
        "day_of_week": 2, "start_time": "08:00", "end_time": "09:00", "title": "Historia",
    })
    assert previous.status_code == 201, previous.text
    document_id = upload(client, headers, filename, content, mime)

    response = client.post(
        f"{TIMETABLE_URL}/import", headers=headers,
        json={"document_id": document_id, "replace": True},
    )

    assert response.status_code == 400, response.text
    assert detail in response.json()["detail"]
    assert client.get(TIMETABLE_URL, headers=headers).json() == [previous.json()]
