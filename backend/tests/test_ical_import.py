"""Pruebas de importacion manual iCal (.ics), SSRF, idempotencia y aislamiento (ATL-008)."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
import socket

import pytest

from test_chat_flow import account
from test_peer_classwork import client  # noqa: F401

from app.core.rate_limit import limiter
from app.services.ical_service import MAX_ICS_BYTES, parse_ical_content


@pytest.fixture(autouse=True)
def _reset_rate_limiter():
    limiter.reset()
    yield
    limiter.reset()


def _future_dates() -> tuple[str, str, str]:
    now = datetime.now(timezone.utc)
    d1 = (now + timedelta(days=5)).strftime("%Y%m%d")
    d2 = (now + timedelta(days=10)).strftime("%Y%m%dT183000Z")
    d3 = (now + timedelta(days=12)).strftime("%Y%m%dT090000")
    return d1, d2, d3


def _sample_ics() -> str:
    d1, d2, d3 = _future_dates()
    return (
        "BEGIN:VCALENDAR\r\n"
        "VERSION:2.0\r\n"
        "PRODID:-//Atlantium Test//ES\r\n"
        "BEGIN:VEVENT\r\n"
        "UID:evt-all-day-001@classroom.google.com\r\n"
        f"DTSTART;VALUE=DATE:{d1}\r\n"
        "SUMMARY:Practica 1\\, Fisica y Quimica\\; Tema 3\r\n"
        "DESCRIPTION:Entregar memoria en PDF\\nIncluir graficas\r\n"
        "  y conclusiones finales.\r\n"
        "BEGIN:VALARM\r\n"
        "ACTION:DISPLAY\r\n"
        "SUMMARY:Alarma interna que no debe pisar el titulo\r\n"
        "DESCRIPTION:Descripcion de alarma ignorada\r\n"
        "END:VALARM\r\n"
        "END:VEVENT\r\n"
        "BEGIN:VEVENT\r\n"
        "UID:evt-utc-002@classroom.google.com\r\n"
        f"DTSTART:{d2}\r\n"
        "SUMMARY:Comentario de texto\r\n"
        "\t sobre la Generacion del 27\r\n"
        "DESCRIPTION:Subir antes de las 18:30 UTC.\r\n"
        "END:VEVENT\r\n"
        "BEGIN:VEVENT\r\n"
        "UID:evt-tzid-003@moodle.example\r\n"
        f"DTSTART;TZID=Europe/Madrid:{d3}\r\n"
        "SUMMARY:Ejercicios de derivadas\r\n"
        "END:VEVENT\r\n"
        "END:VCALENDAR\r\n"
    )


def test_ical_import_valid_content_parses_formats_folding_and_escapes(client):
    auth, _, _ = account(client, "ical-valid")
    ics_text = _sample_ics()

    res = client.post(
        "/api/v1/integrations/ical/import",
        headers=auth,
        json={"ics_content": ics_text},
    )
    assert res.status_code == 200, res.text
    body = res.json()
    assert body == {
        "imported": 3,
        "already_present": 0,
        "skipped_past": 0,
        "total_found": 3,
    }

    tasks_res = client.get("/api/v1/tasks", headers=auth)
    assert tasks_res.status_code == 200, tasks_res.text
    tasks = tasks_res.json()
    assert len(tasks) == 3

    by_title = {t["title"]: t for t in tasks}
    assert "Practica 1, Fisica y Quimica; Tema 3" in by_title
    first = by_title["Practica 1, Fisica y Quimica; Tema 3"]
    assert first["description"] == "Entregar memoria en PDF\nIncluir graficas y conclusiones finales."
    assert first["source"] == "manual"
    assert first["status"] == "pending"
    assert first["estimated_minutes"] == 60
    assert first["due_at"] is not None

    assert "Comentario de texto sobre la Generacion del 27" in by_title
    assert "Ejercicios de derivadas" in by_title


def test_ical_reimport_is_idempotent_without_duplicates(client):
    auth, _, _ = account(client, "ical-idemp")
    ics_text = _sample_ics()

    first = client.post(
        "/api/v1/integrations/ical/import",
        headers=auth,
        json={"ics_content": ics_text},
    )
    assert first.status_code == 200, first.text
    assert first.json()["imported"] == 3
    assert first.json()["already_present"] == 0

    second = client.post(
        "/api/v1/integrations/ical/import",
        headers=auth,
        json={"ics_content": ics_text},
    )
    assert second.status_code == 200, second.text
    assert second.json() == {
        "imported": 0,
        "already_present": 3,
        "skipped_past": 0,
        "total_found": 3,
    }

    tasks_res = client.get("/api/v1/tasks", headers=auth)
    assert tasks_res.status_code == 200
    assert len(tasks_res.json()) == 3


def test_ical_import_isolates_accounts_strictly(client):
    auth_a, _, _ = account(client, "ical-iso-a")
    auth_b, _, _ = account(client, "ical-iso-b")
    ics_text = _sample_ics()

    res_a = client.post(
        "/api/v1/integrations/ical/import",
        headers=auth_a,
        json={"ics_content": ics_text},
    )
    assert res_a.status_code == 200, res_a.text
    assert res_a.json()["imported"] == 3

    # Antes de importar en B, B no ve ninguna tarea de A.
    tasks_b_before = client.get("/api/v1/tasks", headers=auth_b)
    assert tasks_b_before.status_code == 200
    assert tasks_b_before.json() == []

    # B puede importar exactamente el mismo .ics sin interferencia con A.
    res_b = client.post(
        "/api/v1/integrations/ical/import",
        headers=auth_b,
        json={"ics_content": ics_text},
    )
    assert res_b.status_code == 200, res_b.text
    assert res_b.json()["imported"] == 3
    assert res_b.json()["already_present"] == 0

    tasks_a = client.get("/api/v1/tasks", headers=auth_a).json()
    tasks_b = client.get("/api/v1/tasks", headers=auth_b).json()
    assert len(tasks_a) == 3
    assert len(tasks_b) == 3
    ids_a = {t["id"] for t in tasks_a}
    ids_b = {t["id"] for t in tasks_b}
    assert ids_a.isdisjoint(ids_b)


def test_ical_ssrf_blocks_insecure_and_private_urls(client, monkeypatch):
    auth, _, _ = account(client, "ical-ssrf")

    blocked_urls = [
        "http://calendar.google.com/calendar/ical/test/basic.ics",
        "file:///etc/passwd",
        "ftp://example.com/cal.ics",
        "https://user:pass@calendar.google.com/cal.ics",
        "https://calendar.google.com:8443/cal.ics",
        "https://127.0.0.1/cal.ics",
        "https://169.254.169.254/latest/meta-data/",
        "https://192.168.1.1/cal.ics",
        "https://10.0.0.5/cal.ics",
        "https://[::1]/cal.ics",
    ]

    for url in blocked_urls:
        res = client.post(
            "/api/v1/integrations/ical/import",
            headers=auth,
            json={"url": url},
        )
        assert res.status_code == 400, (url, res.status_code, res.text)

    # Dominio aparentemente publico que resuelve por DNS a IP privada/loopback.
    limiter.reset()

    def _fake_getaddrinfo(host, port, *args, **kwargs):
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("127.0.0.1", 443))]

    monkeypatch.setattr(socket, "getaddrinfo", _fake_getaddrinfo)
    dns_res = client.post(
        "/api/v1/integrations/ical/import",
        headers=auth,
        json={"url": "https://evil-rebind.example/cal.ics"},
    )
    assert dns_res.status_code == 400, dns_res.text


def test_ical_rejects_invalid_content_and_bad_payloads(client):
    auth, _, _ = account(client, "ical-invalid")

    invalid = client.post(
        "/api/v1/integrations/ical/import",
        headers=auth,
        json={"ics_content": "<html><body>Esto no es un calendario</body></html>"},
    )
    assert invalid.status_code == 400, invalid.text
    assert "no contiene un calendario .ics válido" in invalid.json()["detail"]

    empty = client.post(
        "/api/v1/integrations/ical/import",
        headers=auth,
        json={},
    )
    assert empty.status_code == 422

    both = client.post(
        "/api/v1/integrations/ical/import",
        headers=auth,
        json={
            "url": "https://calendar.google.com/cal.ics",
            "ics_content": _sample_ics(),
        },
    )
    assert both.status_code == 422

    oversized = client.post(
        "/api/v1/integrations/ical/import",
        headers=auth,
        json={"ics_content": "A" * (MAX_ICS_BYTES + 10)},
    )
    assert oversized.status_code == 422


def test_ical_requires_authentication(client):
    res = client.post(
        "/api/v1/integrations/ical/import",
        json={"ics_content": _sample_ics()},
    )
    assert res.status_code == 401


def test_ical_parser_filters_old_events_unless_only_old_exist():
    now = datetime(2026, 12, 13, 12, 0, tzinfo=timezone.utc)
    mixed = (
        "BEGIN:VCALENDAR\r\n"
        "BEGIN:VEVENT\r\n"
        "UID:old-1\r\n"
        "DTSTART:20260901T100000Z\r\n"
        "SUMMARY:Entrega antigua\r\n"
        "END:VEVENT\r\n"
        "BEGIN:VEVENT\r\n"
        "UID:new-1\r\n"
        "DTSTART:20261220T100000Z\r\n"
        "SUMMARY:Entrega proxima\r\n"
        "END:VEVENT\r\n"
        "END:VCALENDAR\r\n"
    )
    parsed_mixed = parse_ical_content(mixed, now=now)
    assert parsed_mixed.total_found == 2
    assert parsed_mixed.skipped_past == 1
    assert [e.title for e in parsed_mixed.events] == ["Entrega proxima"]

    only_old = (
        "BEGIN:VCALENDAR\r\n"
        "BEGIN:VEVENT\r\n"
        "UID:old-only\r\n"
        "DTSTART:20260901T100000Z\r\n"
        "SUMMARY:Unica entrega antigua\r\n"
        "END:VEVENT\r\n"
        "END:VCALENDAR\r\n"
    )
    parsed_old = parse_ical_content(only_old, now=now)
    assert parsed_old.total_found == 1
    assert parsed_old.skipped_past == 0
    assert [e.title for e in parsed_old.events] == ["Unica entrega antigua"]
