"""Credential management uses the same gateway as the active provider."""
import asyncio
import uuid

import httpx

from test_ai_gateway import use_transport

from sqlalchemy import select

from app.core import crypto
from app.db.session import get_db
from app.models.gemini_credential import GeminiCredential
from app.models.user import User
from app.services import ai_gateway
from test_chat_flow import account
from test_peer_classwork import client  # noqa: F401

PROFILE = "/api/v1/assistant/profile"
KEYS = PROFILE + "/gemini-keys"


def test_gemini_crud_preserves_provider_keys_and_isolates_other_users(client):
    auth, me, _ = account(client, "gemini-credentials")
    other, _, _ = account(client, "other-gemini-credentials")
    legacy = "fixture-gemini-principal"
    first = "fixture-gemini-pruebas"
    second = "fixture-gemini-adicional"
    rotated = "fixture-gemini-editada"

    def call(method, route, body=None, status=200, headers=auth):
        response = client.request(method, route, headers=headers, json=body)
        assert response.status_code == status
        for secret in (legacy, first, second, rotated):
            assert secret not in response.text
        assert "encrypted_key" not in response.text
        return response.json()

    def gateway_key():
        async def load():
            async for db in client.app.dependency_overrides[get_db]():
                user = await db.get(User, uuid.UUID(me["id"]))
                return (await ai_gateway.load_profile(db, user)).api_key
        return asyncio.run(load())

    call("PUT", PROFILE, {"provider": "openai", "api_key": "fixture-openai-other-provider"})
    call("PUT", PROFILE, {"provider": "gemini", "api_key": legacy})
    created = call("POST", KEYS, {"label": "Uno", "api_key": first}, status=201)
    first_id = created["credentials"][0]["id"]
    created = call("POST", KEYS, {"label": "Dos", "api_key": second}, status=201)
    second_id = next(row["id"] for row in created["credentials"] if row["label"] == "Dos")
    assert created["primary_active"]
    assert gateway_key() == legacy
    assert call("GET", KEYS, headers=other)["credentials"] == []
    call("PUT", KEYS + "/active", {"id": first_id}, status=404, headers=other)
    call("PATCH", KEYS + "/" + first_id, {"label": "Intruso"}, status=404, headers=other)
    call("DELETE", KEYS + "/" + first_id, status=404, headers=other)

    selected = call("PUT", KEYS + "/active", {"id": first_id})
    assert not selected["primary_active"]
    assert [row["id"] for row in selected["credentials"] if row["active"]] == [first_id]
    assert gateway_key() == first
    assert call("PUT", KEYS + "/active", {"id": first_id}) == selected
    call("PATCH", KEYS + "/" + first_id, {"label": "Uno renombrado"})
    assert gateway_key() == first
    call("PATCH", KEYS + "/" + first_id, {"label": "Uno renombrado", "api_key": rotated})
    assert gateway_key() == rotated

    async def inspect_ciphertext():
        async for db in client.app.dependency_overrides[get_db]():
            encrypted = await db.scalar(select(GeminiCredential.encrypted_key).where(
                GeminiCredential.id == uuid.UUID(first_id),
            ))
            assert encrypted != rotated
            assert crypto.decrypt(encrypted) == rotated
    asyncio.run(inspect_ciphertext())

    # The original deletion endpoint removes one effective key, not the whole list.
    removed = call("DELETE", PROFILE + "/keys/gemini")
    assert removed["providers_with_key"] == ["gemini", "openai"]
    assert gateway_key() == legacy
    assert [row["id"] for row in call("GET", KEYS)["credentials"]] == [second_id]
    call("PUT", KEYS + "/active", {"id": second_id})
    assert gateway_key() == second
    call("PUT", KEYS + "/active", {"id": None})
    assert gateway_key() == legacy
    call("DELETE", KEYS + "/" + second_id)
    assert gateway_key() == legacy


def test_first_named_credential_requires_explicit_selection(client):
    auth, _, _ = account(client, "first-credential")
    call = lambda payload: client.post(KEYS, headers=auth, json=payload)
    assert call({"label": "Prueba", "api_key": " "}).status_code == 400
    created = call({"label": "Prueba", "api_key": "fixture-first-key"}).json()
    credential = created["credentials"][0]
    assert not credential["active"]
    result = client.put(KEYS + "/active", headers=auth, json={"id": credential["id"]})
    assert result.json()["credentials"][0]["active"]
    result = client.put(PROFILE, headers=auth, json={"provider": "gemini"})
    assert result.json()["has_api_key"]
    assert result.json()["providers_with_key"] == ["gemini"]


def test_connection_checks_model_with_active_key_and_sanitizes_provider_error(client, monkeypatch):
    auth, _, _ = account(client, "gemini-model-check")
    client.put(PROFILE, headers=auth, json={"provider": "gemini", "api_key": "fixture-old-key", "model": "gemini-example"})
    named = client.post(KEYS, headers=auth, json={"label": "Activa", "api_key": "fixture-active-key"}).json()
    client.put(KEYS + "/active", headers=auth, json={"id": named["credentials"][0]["id"]})
    outcomes = iter([200, 429])

    def fake_provider(request):
        assert request.method == "GET" and request.url.path == "/v1beta/models/gemini-example"
        assert request.headers["x-goog-api-key"] == "fixture-active-key"
        assert not request.url.query and not request.content
        status = next(outcomes)
        return httpx.Response(status, json=(
            {"name": "models/gemini-example", "inputTokenLimit": 1000, "outputTokenLimit": 100}
            if status == 200 else {"error": "fixture-active-key"}
        ))

    use_transport(monkeypatch, fake_provider)
    check = lambda: client.post(PROFILE + "/gemini-check", headers=auth)
    assert check().json() == {"model": "gemini-example", "input_token_limit": 1000, "output_token_limit": 100}
    limited = check()
    assert limited.status_code == 429
    assert "fixture-active-key" not in limited.text
