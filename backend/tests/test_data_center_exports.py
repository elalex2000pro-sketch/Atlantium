"""Pruebas de Centro de datos (ATL-016): resumen y exportación personal JSON."""
from test_chat_flow import account
from test_peer_classwork import client  # noqa: F401


def test_data_center_summary_and_json_export_isolation(client):
    owner, owner_user, _ = account(client, "datacenter_owner")
    other, _, _ = account(client, "datacenter_other")

    course = client.post("/api/v1/courses", headers=owner, json={"name": "Física"}).json()
    assert client.post(
        "/api/v1/tasks",
        headers=owner,
        json={"title": "Práctica de óptica", "course_id": course["id"], "estimated_minutes": 40},
    ).status_code == 201
    assert client.post(
        "/api/v1/grades",
        headers=owner,
        json={"title": "Parcial 1", "course_id": course["id"], "score": 8.75, "max_score": 10},
    ).status_code == 201
    assert client.post(
        "/api/v1/notebooks",
        headers=owner,
        json={"title": "Apuntes tema 1", "content": "Leyes de Snell"},
    ).status_code == 201
    assert client.post(
        "/api/v1/important-dates",
        headers=owner,
        json={"title": "Entrega memoria", "date": "2030-05-14", "notes": "Revisar gráficas"},
    ).status_code == 201

    summary_res = client.get("/api/v1/exports/summary", headers=owner)
    assert summary_res.status_code == 200
    assert summary_res.headers.get("cache-control") == "no-store"
    summary = summary_res.json()
    assert summary["courses"] == 1
    assert summary["tasks"] == 1
    assert summary["grades"] == 1
    assert summary["notebooks"] == 1
    assert summary["important_dates"] == 1
    assert summary["documents"] == 0

    export_res = client.get("/api/v1/exports/account.json", headers=owner)
    assert export_res.status_code == 200
    assert export_res.headers.get("cache-control") == "no-store"
    assert "atlantium-mis-datos.json" in export_res.headers.get("content-disposition", "")
    payload = export_res.json()
    assert payload["schema_version"] == 1
    assert payload["account"]["id"] == owner_user["id"]
    assert len(payload["courses"]) == 1 and payload["courses"][0]["name"] == "Física"
    assert len(payload["tasks"]) == 1 and payload["tasks"][0]["title"] == "Práctica de óptica"
    assert len(payload["grades"]) == 1 and payload["grades"][0]["score"] == 8.75
    assert len(payload["notebooks"]) == 1 and payload["notebooks"][0]["content"] == "Leyes de Snell"
    assert len(payload["important_dates"]) == 1

    # Garantizar que nunca se filtran hashes ni secretos de credenciales/almacenamiento.
    raw = export_res.text
    for forbidden in ("hashed_password", "recovery_answer_hash", "access_token", "refresh_token", "storage_key"):
        assert forbidden not in raw

    # Aislamiento estricto: otra cuenta ve todo a cero y no recibe nada de owner.
    other_summary = client.get("/api/v1/exports/summary", headers=other)
    assert other_summary.status_code == 200
    assert all(value == 0 for value in other_summary.json().values())

    other_export = client.get("/api/v1/exports/account.json", headers=other)
    assert other_export.status_code == 200
    other_payload = other_export.json()
    assert other_payload["courses"] == []
    assert other_payload["tasks"] == []
    assert other_payload["notebooks"] == []
    assert "Práctica de óptica" not in other_export.text
