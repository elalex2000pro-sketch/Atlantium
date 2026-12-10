"""Pruebas de sincronización, validación, atomicidad y concurrencia del horario (AUD-04 fase C)."""
from __future__ import annotations

from test_chat_flow import account
from test_peer_classwork import client as client

TIMETABLE_URL = "/api/v1/timetable"
COURSES_URL = "/api/v1/courses"


def create_course(client, headers, name):
    response = client.post(COURSES_URL, headers=headers, json={"name": name})
    assert response.status_code == 201, response.text
    return response.json()


def upload_text(client, headers, filename, content):
    response = client.post(
        "/api/v1/files",
        headers=headers,
        files={"file": (filename, content, "text/plain")},
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


def test_course_ownership_validated_on_create_patch_and_replace(client):
    headers_a, _, _ = account(client, "student_a")
    headers_b, _, _ = account(client, "student_b")
    course_a = create_course(client, headers_a, "Redes A")
    course_b = create_course(client, headers_b, "Redes B")

    # POST con asignatura de otra cuenta -> 404
    bad_create = client.post(
        TIMETABLE_URL,
        headers=headers_a,
        json={
            "day_of_week": 0,
            "start_time": "08:00",
            "end_time": "09:00",
            "title": "Intento ajeno",
            "course_id": course_b["id"],
        },
    )
    assert bad_create.status_code == 404, bad_create.text
    assert client.get(TIMETABLE_URL, headers=headers_a).json() == []

    # POST con asignatura propia -> 201
    created = client.post(
        TIMETABLE_URL,
        headers=headers_a,
        json={
            "day_of_week": 0,
            "start_time": "08:00",
            "end_time": "09:00",
            "title": "Redes",
            "course_id": course_a["id"],
        },
    )
    assert created.status_code == 201, created.text
    entry = created.json()
    assert entry["course_id"] == course_a["id"]
    assert entry["updated_at"]

    # PATCH intentando asignar asignatura ajena -> 404 y no modifica nada
    bad_patch = client.patch(
        f"{TIMETABLE_URL}/{entry['id']}",
        headers=headers_a,
        json={"course_id": course_b["id"]},
    )
    assert bad_patch.status_code == 404, bad_patch.text
    assert client.get(TIMETABLE_URL, headers=headers_a).json() == [entry]

    # PUT atómico con una entrada válida y otra con asignatura ajena -> 404 y conserva el anterior
    bad_replace = client.put(
        TIMETABLE_URL,
        headers=headers_a,
        json={
            "entries": [
                {
                    "day_of_week": 1,
                    "start_time": "09:00",
                    "end_time": "10:00",
                    "title": "Válida",
                    "course_id": course_a["id"],
                },
                {
                    "day_of_week": 2,
                    "start_time": "10:00",
                    "end_time": "11:00",
                    "title": "Ajena",
                    "course_id": course_b["id"],
                },
            ]
        },
    )
    assert bad_replace.status_code == 404, bad_replace.text
    assert client.get(TIMETABLE_URL, headers=headers_a).json() == [entry]


def test_patch_validates_resulting_time_range(client):
    headers, _, _ = account(client, "student")
    created = client.post(
        TIMETABLE_URL,
        headers=headers,
        json={
            "day_of_week": 1,
            "start_time": "09:00",
            "end_time": "10:00",
            "title": "Sistemas",
        },
    )
    assert created.status_code == 201, created.text
    entry = created.json()

    # Solo start_time >= end_time existente -> 422
    bad_start = client.patch(
        f"{TIMETABLE_URL}/{entry['id']}",
        headers=headers,
        json={"start_time": "10:30"},
    )
    assert bad_start.status_code == 422, bad_start.text

    # Solo end_time <= start_time existente -> 422
    bad_end = client.patch(
        f"{TIMETABLE_URL}/{entry['id']}",
        headers=headers,
        json={"end_time": "09:00"},
    )
    assert bad_end.status_code == 422, bad_end.text

    # Estado intacto
    assert client.get(TIMETABLE_URL, headers=headers).json() == [entry]


def test_optimistic_concurrency_on_patch_delete_replace_and_import(client):
    headers, _, _ = account(client, "student")
    created = client.post(
        TIMETABLE_URL,
        headers=headers,
        json={
            "day_of_week": 0,
            "start_time": "08:15",
            "end_time": "09:15",
            "title": "Inicial",
        },
    )
    assert created.status_code == 201, created.text
    original = created.json()

    # Dispositivo 1 actualiza con expected_updated_at vigente -> 200
    updated_res = client.patch(
        f"{TIMETABLE_URL}/{original['id']}",
        headers=headers,
        json={
            "title": "Editado D1",
            "expected_updated_at": original["updated_at"],
        },
    )
    assert updated_res.status_code == 200, updated_res.text
    updated = updated_res.json()
    assert updated["title"] == "Editado D1"
    assert updated["updated_at"] != original["updated_at"]

    # Dispositivo 2 intenta PATCH con updated_at obsoleto -> 409
    stale_patch = client.patch(
        f"{TIMETABLE_URL}/{original['id']}",
        headers=headers,
        json={
            "title": "Sobrescritura D2",
            "expected_updated_at": original["updated_at"],
        },
    )
    assert stale_patch.status_code == 409, stale_patch.text
    assert client.get(TIMETABLE_URL, headers=headers).json()[0]["title"] == "Editado D1"

    # Dispositivo 2 intenta DELETE con updated_at obsoleto -> 409
    stale_delete = client.delete(
        f"{TIMETABLE_URL}/{original['id']}",
        headers=headers,
        params={"expected_updated_at": original["updated_at"]},
    )
    assert stale_delete.status_code == 409, stale_delete.text
    assert len(client.get(TIMETABLE_URL, headers=headers).json()) == 1

    # Dispositivo 2 intenta PUT replace con snapshot obsoleto -> 409 y conserva BD
    stale_replace = client.put(
        TIMETABLE_URL,
        headers=headers,
        json={
            "entries": [
                {
                    "day_of_week": 4,
                    "start_time": "12:00",
                    "end_time": "13:00",
                    "title": "Reemplazo obsoleto",
                }
            ],
            "expected_entries": [
                {"id": original["id"], "updated_at": original["updated_at"]}
            ],
        },
    )
    assert stale_replace.status_code == 409, stale_replace.text
    assert client.get(TIMETABLE_URL, headers=headers).json() == [updated]

    # Dispositivo 2 intenta importar con replace=True y snapshot obsoleto -> 409
    doc_id = upload_text(
        client, headers, "nuevo.txt", b"Viernes 10:00-11:00 Digitalizacion Aula 2"
    )
    stale_import = client.post(
        f"{TIMETABLE_URL}/import",
        headers=headers,
        json={
            "document_id": doc_id,
            "replace": True,
            "expected_entries": [
                {"id": original["id"], "updated_at": original["updated_at"]}
            ],
        },
    )
    assert stale_import.status_code == 409, stale_import.text
    assert client.get(TIMETABLE_URL, headers=headers).json() == [updated]

    # Con snapshot vigente, PUT reemplaza atómicamente
    ok_replace = client.put(
        TIMETABLE_URL,
        headers=headers,
        json={
            "entries": [
                {
                    "day_of_week": 2,
                    "start_time": "08:15",
                    "end_time": "09:15",
                    "title": "Oficial 1",
                },
                {
                    "day_of_week": 2,
                    "start_time": "09:15",
                    "end_time": "10:15",
                    "title": "Oficial 2",
                },
            ],
            "expected_entries": [
                {"id": updated["id"], "updated_at": updated["updated_at"]}
            ],
        },
    )
    assert ok_replace.status_code == 200, ok_replace.text
    replaced = ok_replace.json()
    assert [item["title"] for item in replaced] == ["Oficial 1", "Oficial 2"]
    assert client.get(TIMETABLE_URL, headers=headers).json() == replaced

    # DELETE con expected_updated_at vigente -> 204
    ok_delete = client.delete(
        f"{TIMETABLE_URL}/{replaced[0]['id']}",
        headers=headers,
        params={"expected_updated_at": replaced[0]["updated_at"]},
    )
    assert ok_delete.status_code == 204, ok_delete.text
    assert [item["title"] for item in client.get(TIMETABLE_URL, headers=headers).json()] == [
        "Oficial 2"
    ]
