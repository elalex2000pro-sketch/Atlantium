"""Arranque y contrato HTTP tras retirar el motor de IA."""
import os
import subprocess
import sys
import uuid
from pathlib import Path

import httpx
import pytest
from test_chat_flow import account
from test_peer_classwork import client as client


@pytest.mark.parametrize("legacy_env_file", [False, True])
def test_main_starts_without_providers(tmp_path, legacy_env_file):
    if legacy_env_file:
        (tmp_path / ".env").write_text(
            "AI_ENABLED=old-invalid-boolean\nAI_TIMEOUT_SECONDS=old-invalid-number\n"
            "AI_DEFAULT_PROVIDER=gemini\nAI_API_KEY=synthetic-unused-key\n",
            encoding="utf-8",
        )
    worker = """
from fastapi.testclient import TestClient
from app.main import app

with TestClient(app) as client:
    health = client.get("/health")
    assert health.status_code == 200 and health.json()["environment"] == "test"
"""
    subprocess.run(
        [sys.executable, "-c", worker], cwd=tmp_path, check=True, timeout=30,
        env={
            "PATH": os.defpath,
            "PYTHONPATH": str(Path(__file__).resolve().parents[1]),
            "ENVIRONMENT": "test",
            "SECRET_KEY": "synthetic-startup-test-secret",
            "DATABASE_URL": "postgresql+asyncpg://test:test@127.0.0.1/test",
            "DATABASE_URL_SYNC": "postgresql+psycopg2://test:test@127.0.0.1/test",
            "ENABLE_SCHEDULER": "false",
        },
    )


def test_legacy_ai_routes_are_absent_and_cannot_call_providers(client, monkeypatch):
    async def unexpected_provider(*args, **kwargs):
        pytest.fail("Una ruta retirada intentó cargar un proveedor o conectarse a él")

    monkeypatch.setattr(httpx.AsyncClient, "send", unexpected_provider)
    headers, _, _ = account(client, "student")
    resource_id = uuid.uuid4()
    base = "/api/v1"
    cases = [
        ("POST", "/assistant/chat", {"message": "Hola", "request_id": str(resource_id)}),
        ("POST", "/assistant/panel/chat", {"message": "Hola", "provider": "local"}),
        ("POST", "/assistant/panel/preview", {"message": "Hola", "provider": "local"}),
        ("GET", "/assistant/status", None),
        ("GET", "/assistant/profile", None),
        ("PUT", "/assistant/profile", {"provider": "gemini", "api_key": "fixture-key"}),
        ("DELETE", "/assistant/profile/keys/gemini", None),
        ("GET", "/assistant/profile/gemini-keys", None),
        ("POST", "/assistant/profile/gemini-keys", {"label": "Fixture", "api_key": "fixture-key"}),
        ("PUT", "/assistant/profile/gemini-keys/active", {"id": None}),
        ("PATCH", f"/assistant/profile/gemini-keys/{resource_id}", {"label": "Fixture"}),
        ("DELETE", f"/assistant/profile/gemini-keys/{resource_id}", None),
        ("POST", "/assistant/profile/gemini-check", None),
        ("GET", "/assistant/messages", None),
        ("DELETE", "/assistant/messages", None),
        ("POST", "/assistant/messages/import", {"messages": []}),
        ("POST", "/studio/generate", {"document_id": str(resource_id), "kind": "summary"}),
        ("POST", f"/notebooks/{resource_id}/chat", {"question": "Explica los apuntes"}),
        ("POST", f"/books/{resource_id}/ask", {"question": "¿Qué dice el libro?"}),
        ("POST", f"/books/{resource_id}/summary", {"scope": "book"}),
    ]
    for auth in (headers, {}):
        for method, path, body in cases:
            response = client.request(method, base + path, headers=auth, json=body)
            assert response.status_code == 404, (method, path, response.text)
        audio = client.post(base + "/transcribe", headers=auth, files={
            "file": ("clase.mp3", b"fixture", "audio/mpeg"),
        })
        assert audio.status_code == 404

    paths = client.get("/openapi.json").json()["paths"]
    assert all(base + path not in paths for _, path, _ in cases)
    assert not {
        base + path for path in (
            "/transcribe", "/notebooks/{notebook_id}/chat", "/books/{book_id}/ask",
            "/books/{book_id}/summary", "/assistant/profile/keys/{provider}",
            "/assistant/profile/gemini-keys/{key_id}",
        )
    } & paths.keys()
    assert client.get(base + "/assistant/messages/export", headers=headers).json() == []
