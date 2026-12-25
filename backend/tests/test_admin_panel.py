"""Pruebas integrales del panel de administración (/api/v1/admin y /api/v1/platform)."""

from __future__ import annotations

import uuid
from unittest.mock import MagicMock

import pytest
from chat_test_server import create_test_app
from fastapi.testclient import TestClient
from test_chat_flow import account

from app.core.config import settings
from app.core.rate_limit import limiter
from app.core.totp import generate_totp_code
from app.services.sheets_sync import _upsert_rows_sync, sync_pending_sheets_jobs


@pytest.fixture
def admin_client(tmp_path, monkeypatch):
    limiter.reset()
    monkeypatch.setattr(settings, "admin_emails", "super@example.com")
    monkeypatch.setattr(settings, "admin_require_2fa", False)
    monkeypatch.setattr(settings, "google_sheets_spreadsheet_id", "")
    monkeypatch.setattr(settings, "google_sheets_credentials_json", "")
    with TestClient(create_test_app(tmp_path)) as c:
        yield c


def _register(client: TestClient, email: str, password: str = "AdminPass123", full_name: str = "Test"):
    res = client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": password, "full_name": full_name},
    )
    assert res.status_code == 201, res.text
    token = res.json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}
    me = client.get("/api/v1/auth/me", headers=headers).json()
    return headers, me, token


def test_admin_bootstrap_rbac_and_me_privacy(admin_client):
    c = admin_client
    super_h, super_me, _ = _register(c, "super@example.com", full_name="Super")
    student_h, student_me, _ = _register(c, "student@example.com", full_name="Alumno")

    assert super_me["is_admin"] is True
    assert super_me["is_superadmin"] is True
    assert student_me["is_admin"] is False
    assert student_me["is_superadmin"] is False

    # Campos sensibles nunca deben exponerse en /auth/me.
    for forbidden in ("admin_notes", "totp_secret_encrypted", "totp_recovery_hashes"):
        assert forbidden not in super_me
        assert forbidden not in student_me

    # Alumno rechazado con 403 en todos los bloques administrativos.
    for method, path in (
        ("GET", "/api/v1/admin/users"),
        ("GET", "/api/v1/admin/features"),
        ("GET", "/api/v1/admin/reports"),
        ("GET", "/api/v1/admin/surveys"),
        ("GET", "/api/v1/admin/announcements"),
        ("GET", "/api/v1/admin/analytics/overview"),
        ("GET", "/api/v1/admin/operations/health"),
        ("GET", "/api/v1/admin/audit"),
    ):
        assert c.request(method, path, headers=student_h).status_code == 403

    # Otorgar únicamente users.read al alumno y comprobar límite granular.
    grant = c.put(
        f"/api/v1/admin/users/{student_me['id']}/permissions",
        headers=super_h,
        json={"is_superadmin": False, "admin_permissions": ["users.read"], "reason": "Apoyo lectura"},
    )
    assert grant.status_code == 200, grant.text
    assert c.get("/api/v1/admin/users", headers=student_h).status_code == 200
    assert (
        c.post(
            f"/api/v1/admin/users/{super_me['id']}/suspend",
            headers=student_h,
            json={"reason": "Intento no autorizado"},
        ).status_code
        == 403
    )
    assert (
        c.put(
            f"/api/v1/admin/users/{student_me['id']}/permissions",
            headers=student_h,
            json={"is_superadmin": True, "admin_permissions": [], "reason": "Escalada"},
        ).status_code
        == 403
    )

    # No se puede quitar a sí mismo / último superadmin.
    assert (
        c.put(
            f"/api/v1/admin/users/{super_me['id']}/permissions",
            headers=super_h,
            json={"is_superadmin": False, "admin_permissions": [], "reason": "Auto baja"},
        ).status_code
        == 400
    )


def test_admin_2fa_totp_lifecycle_and_recovery_code(admin_client):
    c = admin_client
    super_h, _, old_token = _register(c, "super@example.com")

    st0 = c.get("/api/v1/admin/security/2fa/status", headers=super_h)
    assert st0.status_code == 200 and st0.json()["totp_enabled"] is False

    setup = c.post("/api/v1/admin/security/2fa/setup", headers=super_h)
    assert setup.status_code == 200, setup.text
    secret = setup.json()["secret"]
    recovery_codes = setup.json()["recovery_codes"]
    assert setup.json()["otpauth_uri"].startswith("otpauth://totp/")
    assert len(recovery_codes) == 8

    # Activar con código TOTP válido.
    code = generate_totp_code(secret)
    enabled = c.post("/api/v1/admin/security/2fa/enable", headers=super_h, json={"code": code})
    assert enabled.status_code == 200, enabled.text
    mfa_headers = {"Authorization": f"Bearer {enabled.json()['access_token']}"}

    # El token previo (mfa=False) debe ser rechazado con ADMIN_2FA_REQUIRED.
    old_headers = {"Authorization": f"Bearer {old_token}"}
    blocked = c.get("/api/v1/admin/users", headers=old_headers)
    assert blocked.status_code == 403
    assert blocked.json()["detail"]["code"] == "ADMIN_2FA_REQUIRED"

    # El token MFA accede correctamente.
    assert c.get("/api/v1/admin/users", headers=mfa_headers).status_code == 200

    # Código de respaldo funciona una sola vez.
    rc = recovery_codes[0]
    ver1 = c.post("/api/v1/admin/security/2fa/verify", headers=old_headers, json={"code": rc})
    assert ver1.status_code == 200, ver1.text
    ver2 = c.post("/api/v1/admin/security/2fa/verify", headers=old_headers, json={"code": rc})
    assert ver2.status_code == 403

    # Desactivar exige contraseña y código válido.
    bad_dis = c.post(
        "/api/v1/admin/security/2fa/disable",
        headers=mfa_headers,
        json={"password": "Wrong", "code": generate_totp_code(secret)},
    )
    assert bad_dis.status_code == 403
    ok_dis = c.post(
        "/api/v1/admin/security/2fa/disable",
        headers=mfa_headers,
        json={"password": "AdminPass123", "code": generate_totp_code(secret)},
    )
    assert ok_dis.status_code == 200 and ok_dis.json()["totp_enabled"] is False


def test_suspend_force_logout_and_delete_user(admin_client):
    c = admin_client
    super_h, super_me, _ = _register(c, "super@example.com")
    stu_h, stu_me, _ = _register(c, "suspend@example.com", password="UserPass123")

    # Cierre forzado invalida el JWT anterior.
    fl = c.post(
        f"/api/v1/admin/users/{stu_me['id']}/force-logout",
        headers=super_h,
        json={"reason": "Prueba de cierre"},
    )
    assert fl.status_code == 200
    assert c.get("/api/v1/auth/me", headers=stu_h).status_code == 401

    # Login nuevo funciona hasta suspender.
    login1 = c.post("/api/v1/auth/login", json={"email": "suspend@example.com", "password": "UserPass123"})
    assert login1.status_code == 200
    stu_h2 = {"Authorization": f"Bearer {login1.json()['access_token']}"}

    # Suspender bloquea token activo y nuevos logins.
    susp = c.post(
        f"/api/v1/admin/users/{stu_me['id']}/suspend",
        headers=super_h,
        json={"reason": "Spam en pruebas"},
    )
    assert susp.status_code == 200
    assert c.get("/api/v1/auth/me", headers=stu_h2).status_code in (401, 403)
    login2 = c.post("/api/v1/auth/login", json={"email": "suspend@example.com", "password": "UserPass123"})
    assert login2.status_code == 403
    assert "Spam en pruebas" in login2.json()["detail"]

    # Reactivar devuelve acceso.
    react = c.post(
        f"/api/v1/admin/users/{stu_me['id']}/reactivate",
        headers=super_h,
        json={"reason": "Fin de sanción"},
    )
    assert react.status_code == 200
    login3 = c.post("/api/v1/auth/login", json={"email": "suspend@example.com", "password": "UserPass123"})
    assert login3.status_code == 200

    # Notas privadas no se filtran al usuario en /auth/me.
    c.patch(
        f"/api/v1/admin/users/{stu_me['id']}/notes",
        headers=super_h,
        json={"admin_notes": "Nota confidencial admin"},
    )
    stu_profile = c.get(
        "/api/v1/auth/me",
        headers={"Authorization": f"Bearer {login3.json()['access_token']}"},
    ).json()
    assert "Nota confidencial admin" not in str(stu_profile)

    # No se puede auto-eliminar ni borrar sin confirmación exacta ELIMINAR.
    assert (
        c.request(
            "DELETE",
            f"/api/v1/admin/users/{super_me['id']}",
            headers=super_h,
            json={"confirmation": "ELIMINAR", "reason": "Auto"},
        ).status_code
        == 400
    )
    assert (
        c.request(
            "DELETE",
            f"/api/v1/admin/users/{stu_me['id']}",
            headers=super_h,
            json={"confirmation": "SI", "reason": "Prueba"},
        ).status_code
        == 400
    )
    deleted = c.request(
        "DELETE",
        f"/api/v1/admin/users/{stu_me['id']}",
        headers=super_h,
        json={"confirmation": "ELIMINAR", "reason": "Cuenta duplicada"},
    )
    assert deleted.status_code == 200 and deleted.json() == {"deleted": True}
    assert c.get(f"/api/v1/admin/users/{stu_me['id']}", headers=super_h).status_code == 404


def test_feature_flags_maintenance_read_only_and_precedence(admin_client):
    c = admin_client
    super_h, _, _ = _register(c, "super@example.com")
    beta_h, beta_me, _ = _register(c, "beta@example.com")
    stu_h, stu_me, _ = _register(c, "normal@example.com")

    # Crear grupo beta y asignar usuario beta.
    grp = c.post("/api/v1/admin/groups", headers=super_h, json={"name": "beta"})
    assert grp.status_code == 201
    c.put(
        f"/api/v1/admin/users/{beta_me['id']}/groups",
        headers=super_h,
        json={"group_ids": [grp.json()["id"]]},
    )

    # Poner Académico en mantenimiento salvo grupo beta.
    upd = c.patch(
        "/api/v1/admin/features/academics",
        headers=super_h,
        json={
            "mode": "maintenance",
            "reason": "Corrigiendo cálculo de medias",
            "eta_text": "20 min",
            "enabled_for_groups": ["beta"],
            "enabled_for_user_ids": [],
            "blocked_user_ids": [],
        },
    )
    assert upd.status_code == 200

    # Alumno normal: bloqueado en API con 503 FEATURE_MAINTENANCE.
    blocked = c.get("/api/v1/courses", headers=stu_h)
    assert blocked.status_code == 503
    assert blocked.json()["detail"]["code"] == "FEATURE_MAINTENANCE"
    assert "Corrigiendo cálculo de medias" in blocked.json()["detail"]["reason"]

    # Usuario beta y superadmin: acceso permitido.
    assert c.get("/api/v1/courses", headers=beta_h).status_code == 200
    assert c.get("/api/v1/courses", headers=super_h).status_code == 200

    # Solo lectura permite GET y bloquea POST con FEATURE_READ_ONLY.
    ro = c.patch(
        "/api/v1/admin/features/planner",
        headers=super_h,
        json={
            "mode": "read_only",
            "reason": "Respaldo de tareas",
            "eta_text": "10 min",
            "enabled_for_groups": [],
            "enabled_for_user_ids": [],
            "blocked_user_ids": [],
        },
    )
    assert ro.status_code == 200
    assert c.get("/api/v1/tasks", headers=stu_h).status_code == 200
    post_ro = c.post("/api/v1/tasks", headers=stu_h, json={"title": "No debe crearse"})
    assert post_ro.status_code == 503
    assert post_ro.json()["detail"]["code"] == "FEATURE_READ_ONLY"

    # Usuario bloqueado individualmente tiene precedencia sobre grupo beta.
    blk = c.patch(
        "/api/v1/admin/features/academics",
        headers=super_h,
        json={
            "mode": "active",
            "reason": "Bloqueo individual",
            "eta_text": None,
            "enabled_for_groups": ["beta"],
            "enabled_for_user_ids": [],
            "blocked_user_ids": [beta_me["id"]],
        },
    )
    assert blk.status_code == 200
    assert c.get("/api/v1/courses", headers=beta_h).status_code == 503

    # Interruptor de emergencia tiene máxima precedencia y deja /admin y /feedback abiertos.
    em = c.post(
        "/api/v1/admin/features/emergency",
        headers=super_h,
        json={"mode": "maintenance", "reason": "Parada de emergencia"},
    )
    assert em.status_code == 200
    assert c.get("/api/v1/courses", headers=stu_h).status_code == 503
    assert c.get("/api/v1/admin/operations/health", headers=super_h).status_code == 200
    fb = c.post(
        "/api/v1/feedback",
        headers=stu_h,
        json={"category": "bug", "message": "Reporte permitido incluso en emergencia.", "platform": "web"},
    )
    assert fb.status_code == 201


def test_surveys_popup_default_respond_skip_and_proposals(admin_client):
    c = admin_client
    super_h, _, _ = _register(c, "super@example.com")
    stu_a, _, _ = _register(c, "surv-a@example.com")
    stu_b, _, _ = _register(c, "surv-b@example.com")

    created = c.post(
        "/api/v1/admin/surveys",
        headers=super_h,
        json={
            "title": "¿Qué priorizamos?",
            "status": "active",
            "options": [
                {"id": "o1", "label": "Calendario"},
                {"id": "o2", "label": "Repaso"},
            ],
            "allow_other": True,
            "allow_user_proposals": True,
        },
    )
    assert created.status_code == 201, created.text
    survey = created.json()
    # Por decisión de producto, show_on_entry es True por defecto.
    assert survey["show_on_entry"] is True

    # Aparece como encuesta emergente pendiente al entrar.
    state_a = c.get("/api/v1/platform/state", headers=stu_a).json()
    assert len(state_a["pending_entry_surveys"]) == 1
    assert state_a["pending_entry_surveys"][0]["id"] == survey["id"]

    # Alumno A responde con «Otra»; alumno B omite.
    r1 = c.post(
        f"/api/v1/platform/surveys/{survey['id']}/respond",
        headers=stu_a,
        json={"action": "answered", "option_id": "__other__", "other_text": "Modo oscuro AMOLED"},
    )
    assert r1.status_code == 200 and r1.json()["status"] == "recorded"
    r1_dup = c.post(
        f"/api/v1/platform/surveys/{survey['id']}/respond",
        headers=stu_a,
        json={"action": "answered", "option_id": "o1"},
    )
    assert r1_dup.status_code == 200 and r1_dup.json()["status"] == "already_recorded"

    r2 = c.post(
        f"/api/v1/platform/surveys/{survey['id']}/respond",
        headers=stu_b,
        json={"action": "skipped"},
    )
    assert r2.status_code == 200

    # Ninguno vuelve a verla como popup pendiente.
    assert c.get("/api/v1/platform/state", headers=stu_a).json()["pending_entry_surveys"] == []
    assert c.get("/api/v1/platform/state", headers=stu_b).json()["pending_entry_surveys"] == []

    # Propuesta de usuario -> moderación -> voto.
    prop = c.post(
        f"/api/v1/platform/surveys/{survey['id']}/proposals",
        headers=stu_a,
        json={"text": "Widget de exámenes para escritorio"},
    )
    assert prop.status_code == 201
    prop_id = prop.json()["id"]
    mod = c.patch(
        f"/api/v1/admin/surveys/proposals/{prop_id}",
        headers=super_h,
        json={"status": "approved"},
    )
    assert mod.status_code == 200
    vote1 = c.post(f"/api/v1/platform/surveys/proposals/{prop_id}/vote", headers=stu_b)
    assert vote1.status_code == 200 and vote1.json() == {"voted": True, "votes_count": 1}

    results = c.get(f"/api/v1/admin/surveys/{survey['id']}/results", headers=super_h).json()
    assert results["total_answered"] == 1
    assert results["total_skipped"] == 1
    assert results["other_texts"] == ["Modo oscuro AMOLED"]
    assert results["proposals"][0]["votes_count"] == 1


def test_reports_resolution_notifications_telemetry_csv_and_audit(admin_client):
    c = admin_client
    super_h, _, _ = _register(c, "super@example.com")
    stu_h, _, _ = _register(c, "rep@example.com")

    # Reporte ATL-095 con fórmula peligrosa para probar saneamiento CSV.
    rep = c.post(
        "/api/v1/feedback",
        headers=stu_h,
        json={
            "category": "bug",
            "message": "=SUM(1,2) Error al guardar una tarea en móvil.",
            "route": "/planner",
            "app_version": "1.8.0",
            "platform": "web",
        },
    )
    assert rep.status_code == 201
    rep_id = rep.json()["id"]

    # Sin credenciales de Sheets, estado pending_config y sin fallar.
    st = c.get("/api/v1/admin/reports/sheets/status", headers=super_h).json()
    assert st["configured"] is False
    assert st["counts"]["pending_config"] == 1

    # Triaje y mensaje de resolución notifican al alumno en campana y /feedback/mine.
    upd = c.patch(
        f"/api/v1/admin/reports/{rep_id}",
        headers=super_h,
        json={
            "status": "resolved",
            "priority": "high",
            "internal_notes": "Reproducido y corregido",
            "resolution_message": "Corregido en la última versión, ¡gracias!",
        },
    )
    assert upd.status_code == 200
    mine = c.get("/api/v1/feedback/mine", headers=stu_h).json()
    assert mine[0]["status"] == "resolved"
    assert mine[0]["resolution_message"] == "Corregido en la última versión, ¡gracias!"

    notif = c.get("/api/v1/platform/notifications", headers=stu_h).json()
    assert len(notif["announcements"]) == 1
    ann_id = notif["announcements"][0]["id"]
    assert notif["announcements"][0]["read"] is False
    assert c.post(f"/api/v1/platform/notifications/{ann_id}/read", headers=stu_h).status_code == 200
    notif2 = c.get("/api/v1/platform/notifications", headers=stu_h).json()
    assert notif2["announcements"][0]["read"] is True

    # CSV neutraliza fórmulas.
    csv_res = c.get("/api/v1/admin/reports/export.csv", headers=super_h)
    assert csv_res.status_code == 200
    assert "'=SUM(1,2)" in csv_res.text

    # Telemetría acepta eventos válidos y rechaza campos prohibidos.
    ok_tel = c.post(
        "/api/v1/platform/telemetry",
        headers=stu_h,
        json={
            "events": [
                {
                    "event_type": "heartbeat",
                    "section": "planner",
                    "duration_seconds": 60,
                    "app_version": "1.8.0",
                    "platform": "web",
                }
            ]
        },
    )
    assert ok_tel.status_code == 202
    bad_tel = c.post(
        "/api/v1/platform/telemetry",
        headers=stu_h,
        json={
            "events": [
                {
                    "event_type": "action",
                    "section": "chat",
                    "meta": {"content": "mensaje privado prohibido"},
                }
            ]
        },
    )
    assert bad_tel.status_code == 422

    # Analíticas e informe semanal.
    analytics = c.get("/api/v1/admin/analytics/overview?days=30", headers=super_h).json()
    assert analytics["privacy_scope"] == "operational_only_no_private_content"
    assert analytics["kpis"]["active_minutes_period"] >= 1.0
    weekly = c.get("/api/v1/admin/operations/weekly-report?format=markdown", headers=super_h)
    assert weekly.status_code == 200
    assert "Informe semanal de Atlantium" in weekly.text

    # Auditoría registra acciones sin exponer secretos.
    audit = c.get("/api/v1/admin/audit", headers=super_h).json()
    assert any(item["action"] == "report.update" for item in audit)


def test_sheets_upsert_idempotent_with_mock():
    mock_service = MagicMock()
    values_api = mock_service.spreadsheets.return_value.values.return_value
    existing_id = str(uuid.uuid4())
    new_id = str(uuid.uuid4())
    values_api.get.return_value.execute.return_value = {"values": [["ID reporte"], [existing_id]]}

    _upsert_rows_sync(
        mock_service,
        "sheet-123",
        "Feedback de usuarios",
        "Feedback estado",
        [
            (existing_id, [existing_id, "2026-12-25", "Resumen", "bug", "/", "msg", "1", "high", "x", "-", "m", "resolved", ""]),
            (new_id, [new_id, "2026-12-25", "Nuevo", "bug", "/", "msg2", "1", "normal", "x", "-", "m", "open", ""]),
        ],
        "2026-12-25T00:00:00+00:00",
        new_id,
    )
    assert values_api.batchUpdate.called
    assert values_api.append.called
    assert values_api.update.called
    assert sync_pending_sheets_jobs is not None
    assert account is not None
