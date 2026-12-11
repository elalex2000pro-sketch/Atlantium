"""Pruebas del endpoint PATCH /api/v1/important-dates/{event_id}."""
from __future__ import annotations

import pytest

from test_chat_flow import account
from test_peer_classwork import client as client  # noqa: F401

BASE_URL = "/api/v1/important-dates"


def _create_important_date(
    client,
    headers: dict[str, str],
    *,
    title: str = "Defensa TFG",
    date: str = "2026-06-15",
    notes: str | None = "Aula Magna",
) -> dict:
    response = client.post(
        BASE_URL,
        headers=headers,
        json={"title": title, "date": date, "notes": notes},
    )
    assert response.status_code == 201, response.text
    return response.json()


def test_update_important_date_fields_and_clear_notes(client):
    headers, _, _ = account(client, "owner")
    created = _create_important_date(client, headers)

    # Editar título (con espacios), fecha y notas.
    updated_resp = client.patch(
        f"{BASE_URL}/{created['id']}",
        headers=headers,
        json={
            "title": "  Entrega final TFG  ",
            "date": "2026-06-20",
            "notes": "Edificio B, planta 2",
        },
    )
    assert updated_resp.status_code == 200, updated_resp.text
    updated = updated_resp.json()
    assert updated["id"] == created["id"]
    assert updated["title"] == "Entrega final TFG"
    assert updated["date"] == "2026-06-20"
    assert updated["notes"] == "Edificio B, planta 2"

    # Limpiar notas a null sin tocar título ni fecha.
    cleared_resp = client.patch(
        f"{BASE_URL}/{created['id']}",
        headers=headers,
        json={"notes": None},
    )
    assert cleared_resp.status_code == 200, cleared_resp.text
    cleared = cleared_resp.json()
    assert cleared["title"] == "Entrega final TFG"
    assert cleared["date"] == "2026-06-20"
    assert cleared["notes"] is None

    # Verificar persistencia en GET.
    listed = client.get(BASE_URL, headers=headers)
    assert listed.status_code == 200, listed.text
    assert listed.json() == [cleared]


@pytest.mark.parametrize("bad_title", ["", "   ", "\t\n"])
def test_update_important_date_rejects_blank_title(client, bad_title: str):
    headers, _, _ = account(client, "owner")
    created = _create_important_date(client, headers)

    response = client.patch(
        f"{BASE_URL}/{created['id']}",
        headers=headers,
        json={"title": bad_title},
    )
    assert response.status_code == 422, response.text

    listed = client.get(BASE_URL, headers=headers)
    assert listed.status_code == 200, listed.text
    assert listed.json() == [created]


def test_update_important_date_isolated_by_user(client):
    owner_headers, _, _ = account(client, "owner")
    other_headers, _, _ = account(client, "other")
    created = _create_important_date(client, owner_headers)

    response = client.patch(
        f"{BASE_URL}/{created['id']}",
        headers=other_headers,
        json={"title": "Intento no autorizado"},
    )
    assert response.status_code == 404, response.text
    assert response.json()["detail"] == "Fecha importante no encontrada"

    listed = client.get(BASE_URL, headers=owner_headers)
    assert listed.status_code == 200, listed.text
    assert listed.json() == [created]
