"""Pruebas de borrado definitivo de cuenta (ATL-051)."""

from __future__ import annotations

import time
import uuid
from pathlib import Path

import pytest
from fastapi import WebSocketDisconnect

from app.core.config import settings
from app.services.realtime import manager

from test_chat_flow import account
from test_peer_classwork import client  # noqa: F401


def _delete_me(client, headers, *, password: str, confirmation: str):
    return client.request(
        "DELETE",
        "/api/v1/auth/me",
        headers=headers,
        json={"password": password, "confirmation": confirmation},
    )


def test_delete_account_rejects_wrong_password_without_touching_data(client):
    auth, profile, _ = account(client, "del-wrong-pass")
    uploaded = client.post(
        "/api/v1/files",
        headers=auth,
        files={"file": ("apunte.txt", b"contenido privado", "text/plain")},
    )
    assert uploaded.status_code == 201, uploaded.text

    res = _delete_me(client, auth, password="WrongPassword999", confirmation="ELIMINAR")
    assert res.status_code == 403
    assert "WrongPassword999" not in res.text

    # La cuenta y sus archivos siguen intactos.
    assert client.get("/api/v1/auth/me", headers=auth).status_code == 200
    assert len(client.get("/api/v1/files", headers=auth).json()) == 1
    assert (
        client.post(
            "/api/v1/auth/login",
            json={"email": profile["email"], "password": "ChatPassword123"},
        ).status_code
        == 200
    )


def test_delete_account_rejects_invalid_confirmation_without_touching_data(client):
    auth, _, _ = account(client, "del-bad-confirm")

    for bad_confirmation, expected_status in (
        ("eliminar", 400),
        ("BORRAR", 400),
        ("", 422),
    ):
        res = _delete_me(
            client, auth, password="ChatPassword123", confirmation=bad_confirmation
        )
        assert res.status_code == expected_status, (bad_confirmation, res.text)
        assert client.get("/api/v1/auth/me", headers=auth).status_code == 200


def test_delete_account_removes_user_files_invalidates_token_and_closes_ws(client):
    auth_a, profile_a, token_a = account(client, "del-success-a")
    auth_b, profile_b, token_b = account(client, "del-success-b")

    # A sube un archivo propio y B sube otro archivo propio.
    doc_a = client.post(
        "/api/v1/files",
        headers=auth_a,
        files={"file": ("privado-a.pdf", b"%PDF-1.4 A", "application/pdf")},
    )
    assert doc_a.status_code == 201, doc_a.text
    doc_b = client.post(
        "/api/v1/files",
        headers=auth_b,
        files={"file": ("privado-b.pdf", b"%PDF-1.4 B", "application/pdf")},
    )
    assert doc_b.status_code == 201, doc_b.text

    files_root = Path(settings.files_dir)
    a_files_before = [p for p in files_root.rglob("*") if p.is_file() and profile_a["id"] in p.as_posix()]
    b_files_before = [p for p in files_root.rglob("*") if p.is_file() and profile_b["id"] in p.as_posix()]
    assert len(a_files_before) == 1
    assert len(b_files_before) == 1

    ws_path = "/api/v1/ws"
    with (
        client.websocket_connect(ws_path) as ws_b,
        client.websocket_connect(ws_path) as ws_a,
    ):
        ws_b.send_json({"type": "auth", "token": token_b})
        assert ws_b.receive_json() == {"event": "authenticated"}
        ws_a.send_json({"type": "auth", "token": token_a})
        assert ws_a.receive_json() == {"event": "authenticated"}
        res = _delete_me(client, auth_a, password="ChatPassword123", confirmation="ELIMINAR")
        assert res.status_code == 200, res.text
        assert res.json() == {"deleted": True}

        # El WebSocket de A se cierra con 1008; el de B sigue activo.
        with pytest.raises(WebSocketDisconnect) as closed:
            ws_a.receive_json()
        assert closed.value.code == 1008

        client.portal.call(manager.notify, uuid.UUID(profile_b["id"]), "alive-check")
        assert ws_b.receive_json()["event"] == "alive-check"

    # El token anterior de A devuelve 401 y el login falla.
    assert client.get("/api/v1/auth/me", headers=auth_a).status_code == 401
    assert (
        client.post(
            "/api/v1/auth/login",
            json={"email": profile_a["email"], "password": "ChatPassword123"},
        ).status_code
        == 401
    )

    # El objeto físico de A fue eliminado y el de B sigue existiendo.
    for path in a_files_before:
        assert not path.exists(), f"El archivo físico de A debería haberse borrado: {path}"
    for path in b_files_before:
        assert path.exists(), f"El archivo físico de B debe seguir intacto: {path}"
    assert len(client.get("/api/v1/files", headers=auth_b).json()) == 1


def test_delete_account_transfers_shared_class_and_deletes_solo_class(client):
    auth_a, profile_a, _ = account(client, "class-owner-a")
    auth_b, profile_b, _ = account(client, "class-member-b")
    auth_c, _, _ = account(client, "class-member-c")

    # Clase 1: compartida (A la crea, B se une primero, C después).
    shared_res = client.post("/api/v1/classes", headers=auth_a, json={"name": "Clase Compartida"})
    assert shared_res.status_code == 201, shared_res.text
    shared_class = shared_res.json()
    assert (
        client.post("/api/v1/classes/join", headers=auth_b, json={"code": shared_class["code"]}).status_code
        == 200
    )
    time.sleep(1.05)
    assert (
        client.post("/api/v1/classes/join", headers=auth_c, json={"code": shared_class["code"]}).status_code
        == 200
    )

    # B crea un tema, una tarea y sube un archivo de trabajo en la clase compartida.
    base_shared = f"/api/v1/classes/{shared_class['id']}"
    topic_b = client.post(base_shared + "/topics", headers=auth_b, json={"title": "Tema B", "order": 1})
    assert topic_b.status_code == 201, topic_b.text
    assignment_b = client.post(
        base_shared + "/assignments",
        headers=auth_b,
        json={"title": "Tarea de B", "topic_id": topic_b.json()["id"]},
    )
    assert assignment_b.status_code == 201, assignment_b.text
    work_file_b = client.post(
        f"{base_shared}/assignments/{assignment_b.json()['id']}/work/files",
        headers=auth_b,
        files={"file": ("trabajo-b.pdf", b"%PDF-1.4 work B", "application/pdf")},
    )
    assert work_file_b.status_code == 201, work_file_b.text

    # Clase 2: solo A es miembro.
    solo_res = client.post("/api/v1/classes", headers=auth_a, json={"name": "Clase Solo A"})
    assert solo_res.status_code == 201, solo_res.text
    solo_class = solo_res.json()

    # A elimina su cuenta.
    res = _delete_me(client, auth_a, password="ChatPassword123", confirmation="ELIMINAR")
    assert res.status_code == 200, res.text

    # La clase compartida sigue existiendo y su propietario pasó a B (el miembro más antiguo).
    detail = client.get(base_shared, headers=auth_b)
    assert detail.status_code == 200, detail.text
    detail_json = detail.json()
    assert detail_json["owner_id"] == profile_b["id"]
    members_by_id = {m["user_id"]: m for m in detail_json["members"]}
    assert profile_a["id"] not in members_by_id
    assert profile_b["id"] in members_by_id
    assert members_by_id[profile_b["id"]]["role"] == "owner"

    # Los datos de B en la clase compartida siguen intactos.
    assignments = client.get(base_shared + "/assignments", headers=auth_b)
    assert assignments.status_code == 200
    assert any(item["title"] == "Tarea de B" for item in assignments.json())
    download_b = client.get(
        f"{base_shared}/assignments/{assignment_b.json()['id']}/work/files/{work_file_b.json()['id']}",
        headers=auth_b,
    )
    assert download_b.status_code == 200
    assert download_b.content == b"%PDF-1.4 work B"

    # La clase exclusiva de A ya no existe (B no puede unirse con su código).
    join_solo = client.post("/api/v1/classes/join", headers=auth_b, json={"code": solo_class["code"]})
    assert join_solo.status_code == 404
