"""Validar altas y cambios parciales antes de escribir en columnas obligatorias."""
import pytest

from test_chat_flow import account
from test_peer_classwork import client as client  # noqa: F401


@pytest.mark.parametrize(
    "resource, data, field",
    [
        ("tasks", {"title": "Trabajo"}, "title"),
        ("tasks", {"title": "Trabajo"}, "priority"),
        ("tasks", {"title": "Trabajo"}, "status"),
        ("tasks", {"title": "Trabajo"}, "estimated_minutes"),
        ("courses", {"name": "Física"}, "name"),
        ("grades", {"title": "Parcial"}, "title"),
        ("grades", {"title": "Parcial"}, "max_score"),
        ("grades", {"title": "Parcial"}, "is_exam"),
        ("important-dates", {"title": "Entrega", "date": "2030-07-14"}, "date"),
        ("important-dates", {"title": "Entrega", "date": "2030-07-14"}, "title"),
    ],
)
def test_patch_rejects_explicit_null_without_overwriting_other_fields(client, resource, data, field):
    owner, _, _ = account(client, "required")
    url = f"/api/v1/{resource}"
    saved = client.post(url, headers=owner, json=data)
    assert saved.status_code == 201
    original = saved.json()
    other_field = "description" if resource == "tasks" else "teacher" if resource == "courses" else "notes"
    patch = {field: None, other_field: "Este cambio debe rechazarse también"}
    response = client.patch(f"{url}/{original['id']}", headers=owner, json=patch)
    assert response.status_code == 422, response.text
    assert client.get(url, headers=owner).json() == [original]


@pytest.mark.parametrize(
    "resource, label, values, nullable",
    [
        ("tasks", "title", {"description": "Un dato", "priority": None}, "description"),
        ("grades", "title", {"score": 0, "weight": 20}, "score"),
        ("courses", "name", {"teacher": "Docente"}, "teacher"),
        ("important-dates", "title", {"date": "2030-07-14", "notes": "Aviso"}, "notes"),
    ],
)
def test_blank_names_and_optional_values(client, resource, label, values, nullable):
    owner, _, _ = account(client, "names")
    url = f"/api/v1/{resource}"
    blank = {label: " \t\u00a0\n "}
    assert client.post(url, headers=owner, json={**values, **blank}).status_code == 422
    assert client.get(url, headers=owner).json() == []
    saved = client.post(url, headers=owner, json={**values, label: "  Control de Física  "})
    assert saved.status_code == 201, saved.text
    original = saved.json()
    assert original[label] == "Control de Física"
    path = f"{url}/{original['id']}"
    assert client.patch(path, headers=owner, json=blank).status_code == 422

    # Omitir campos conserva los valores. Los opcionales se pueden borrar con null.
    updated = client.patch(path, headers=owner, json={nullable: None})
    assert updated.status_code == 200, updated.text
    assert updated.json()[label] == original[label]
    assert updated.json()[nullable] is None
    if resource == "tasks":
        assert updated.json()["priority"] == original["priority"]
    if resource == "grades":
        assert original["score"] == 0
        assert updated.json()["weight"] == 20
