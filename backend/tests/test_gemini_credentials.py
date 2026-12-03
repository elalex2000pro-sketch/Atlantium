"""Credential management uses the same gateway as the active provider."""
import asyncio
import uuid

import httpx
import pytest

from test_ai_gateway import use_transport

from sqlalchemy import select

from app.core import crypto
from app.db.session import get_db
from app.models.gemini_credential import GeminiCredential
from app.models.user import User
from app.models.user_ai_key import UserAiKey
from app.services import ai_gateway
from test_chat_flow import account
from test_peer_classwork import client  # noqa: F401

PROFILE = "/api/v1/assistant/profile"
KEYS = PROFILE + "/gemini-keys"


def test_gemini_crud_preserves_provider_keys_and_isolates_other_users(simulated_provider_policy, client):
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

    # The original endpoint removes the effective key when no primary flag is given.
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


def test_first_named_credential_requires_explicit_selection(simulated_provider_policy, client):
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


def test_connection_checks_model_with_active_key_and_sanitizes_provider_error(simulated_provider_policy, client, monkeypatch):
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


def test_disabled_gemini_keys_stay_encrypted_and_can_be_deleted(client, monkeypatch):
    auth, me, _ = account(client, "legacy-keys")
    other, other_user, _ = account(client, "other-legacy-keys")
    primary = crypto.encrypt("fixture-primary-disabled")
    named = crypto.encrypt("fixture-named-disabled")

    async def seed():
        async for db in client.app.dependency_overrides[get_db]():
            ids = []
            for value in (me, other_user):
                user = await db.get(User, uuid.UUID(value["id"]))
                user.ai_provider = "gemini"
                user.ai_api_key_encrypted = primary
                db.add(UserAiKey(user_id=user.id, provider="gemini", encrypted_key=primary))
                credential = GeminiCredential(user_id=user.id, encrypted_key=named, label="Guardada", active=True)
                db.add(credential)
                await db.flush()
                ids.append(str(credential.id))
            await db.commit()
            return ids

    mine, foreign = asyncio.run(seed())
    monkeypatch.setattr(crypto, "decrypt", lambda _: pytest.fail("No debe descifrar claves bloqueadas"))

    def call(method, route, status, *, headers=auth, **kwargs):
        response = client.request(method, route, headers=headers, **kwargs)
        assert response.status_code == status
        for secret in (primary, named, "fixture-primary-disabled", "fixture-named-disabled"):
            assert secret not in response.text
        return response.json()

    assert call("GET", KEYS, 200)["credentials"] == [{"id": mine, "label": "Guardada", "active": True}]
    call("POST", KEYS, 403, json={"label": "Nueva", "api_key": "fixture-new"})
    call("PUT", KEYS + "/active", 403, json={"id": None})
    call("PATCH", KEYS + "/" + mine, 403, json={"label": "Otra"})
    call("DELETE", KEYS + "/" + foreign, 404)
    call("DELETE", PROFILE + "/keys/gemini?primary=true", 200)
    remaining = call("GET", KEYS, 200)
    assert not remaining["primary_present"]
    assert remaining["credentials"][0]["id"] == mine
    assert call("DELETE", KEYS + "/" + mine, 200)["credentials"] == []
    assert call("GET", KEYS, 200, headers=other)["primary_present"]
    assert call("GET", KEYS, 200, headers=other)["credentials"][0]["id"] == foreign

    async def inspect_storage():
        async for db in client.app.dependency_overrides[get_db]():
            user = await db.get(User, uuid.UUID(me["id"]))
            assert user.ai_api_key_encrypted is None
            other_account = await db.get(User, uuid.UUID(other_user["id"]))
            assert other_account.ai_api_key_encrypted == primary
            assert await db.scalar(select(GeminiCredential.encrypted_key).where(
                GeminiCredential.id == uuid.UUID(foreign)
            )) == named
    asyncio.run(inspect_storage())
