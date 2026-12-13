"""Pruebas de reportes de fallos y sugerencias (ATL-095)."""

from __future__ import annotations

import sqlite3

from test_chat_flow import account
from test_peer_classwork import client  # noqa: F401


def test_submit_feedback_persists_and_sanitizes_route(client):
    auth, _, _ = account(client, "fb-create")

    res = client.post(
        "/api/v1/feedback",
        headers=auth,
        json={
            "category": "bug",
            "message": "  Al abrir Ajustes en móvil el botón se corta ligeramente.  ",
            "route": "/settings?token=secreto#privacidad",
            "app_version": "1.8.0",
            "platform": "web",
        },
    )
    assert res.status_code == 201, res.text
    body = res.json()
    assert set(body.keys()) == {
        "id",
        "category",
        "message",
        "route",
        "app_version",
        "platform",
        "created_at",
    }
    assert body["category"] == "bug"
    assert body["message"] == "Al abrir Ajustes en móvil el botón se corta ligeramente."
    assert body["route"] == "/settings"
    assert "token" not in (body["route"] or "")
    assert "secreto" not in (body["route"] or "")
    assert body["app_version"] == "1.8.0"
    assert body["platform"] == "web"

    mine = client.get("/api/v1/feedback/mine", headers=auth)
    assert mine.status_code == 200, mine.text
    items = mine.json()
    assert len(items) == 1
    assert items[0]["id"] == body["id"]
    assert items[0]["route"] == "/settings"


def test_submit_feedback_rejects_short_or_empty_message(client):
    auth, _, _ = account(client, "fb-validation")

    for bad_message in ("", "   ", "corto", "   123456789   ", "x" * 2001):
        res = client.post(
            "/api/v1/feedback",
            headers=auth,
            json={
                "category": "suggestion",
                "message": bad_message,
                "platform": "desktop",
            },
        )
        assert res.status_code == 422, (bad_message, res.text)


def test_feedback_requires_authentication(client):
    post_res = client.post(
        "/api/v1/feedback",
        json={
            "category": "bug",
            "message": "Intento de reporte sin sesión activa.",
            "platform": "web",
        },
    )
    assert post_res.status_code == 401

    get_res = client.get("/api/v1/feedback/mine")
    assert get_res.status_code == 401


def test_feedback_mine_isolates_accounts_strictly(client):
    auth_a, _, _ = account(client, "fb-iso-a")
    auth_b, _, _ = account(client, "fb-iso-b")

    res_a = client.post(
        "/api/v1/feedback",
        headers=auth_a,
        json={
            "category": "bug",
            "message": "Reporte privado exclusivo de la cuenta A.",
            "route": "/planner?debug=1",
            "app_version": "1.8.0",
            "platform": "web",
        },
    )
    assert res_a.status_code == 201, res_a.text

    res_b = client.post(
        "/api/v1/feedback",
        headers=auth_b,
        json={
            "category": "suggestion",
            "message": "Sugerencia privada exclusiva de la cuenta B.",
            "route": "/review",
            "app_version": "1.8.0",
            "platform": "desktop",
        },
    )
    assert res_b.status_code == 201, res_b.text

    mine_a = client.get("/api/v1/feedback/mine", headers=auth_a)
    mine_b = client.get("/api/v1/feedback/mine", headers=auth_b)
    assert mine_a.status_code == 200 and mine_b.status_code == 200

    items_a = mine_a.json()
    items_b = mine_b.json()
    assert len(items_a) == 1
    assert items_a[0]["id"] == res_a.json()["id"]
    assert "cuenta B" not in str(items_a)

    assert len(items_b) == 1
    assert items_b[0]["id"] == res_b.json()["id"]
    assert "cuenta A" not in str(items_b)


def test_delete_account_cascades_bug_reports_without_touching_others(client, tmp_path):
    auth_a, _, _ = account(client, "fb-del-a")
    auth_b, _, _ = account(client, "fb-del-b")

    res_a = client.post(
        "/api/v1/feedback",
        headers=auth_a,
        json={
            "category": "other",
            "message": "Reporte de la cuenta A que debe borrarse en cascada.",
            "route": "/settings",
            "app_version": "1.8.0",
            "platform": "web",
        },
    )
    assert res_a.status_code == 201, res_a.text

    res_b = client.post(
        "/api/v1/feedback",
        headers=auth_b,
        json={
            "category": "bug",
            "message": "Reporte de la cuenta B que debe conservarse intacto.",
            "route": "/focus",
            "app_version": "1.8.0",
            "platform": "desktop",
        },
    )
    assert res_b.status_code == 201, res_b.text

    del_res = client.request(
        "DELETE",
        "/api/v1/auth/me",
        headers=auth_a,
        json={"password": "ChatPassword123", "confirmation": "ELIMINAR"},
    )
    assert del_res.status_code == 200, del_res.text
    assert del_res.json() == {"deleted": True}

    # Verifica en la BD SQLite aislada que solo queda el reporte de B.
    db_path = tmp_path / "chat.sqlite"
    with sqlite3.connect(db_path) as conn:
        rows = conn.execute("SELECT message FROM bug_reports").fetchall()
    assert len(rows) == 1
    assert rows[0][0] == "Reporte de la cuenta B que debe conservarse intacto."

    # Y la cuenta B sigue viendo su reporte intacto por API.
    mine_b = client.get("/api/v1/feedback/mine", headers=auth_b)
    assert mine_b.status_code == 200
    assert len(mine_b.json()) == 1
    assert mine_b.json()[0]["id"] == res_b.json()["id"]
