"""Conservación de perfiles históricos y resolución interna de credenciales."""
import uuid

import httpx
import pytest
from sqlalchemy.orm import undefer

from app.core import crypto
from app.core.config import settings
from app.db.session import get_db
from app.models.gemini_credential import GeminiCredential
from app.models.user import User
from app.models.user_ai_key import UserAiKey
from app.services import ai_gateway, ai_generate
from app.services.ai_errors import AiRequestRejected
from test_ai_gateway import use_transport
from test_chat_flow import account
import test_peer_classwork

client = test_peer_classwork.client


PROFILE = "/api/v1/assistant/profile"


def test_retired_profile_does_not_change_credentials_and_gateway_resolves_existing_keys(client, monkeypatch):
    monkeypatch.setattr(settings, "ai_enabled", True)
    auth, me, _ = account(client, "gemini-credentials")
    other_auth, other, _ = account(client, "other-gemini-credentials")
    my_id, other_id = uuid.UUID(me["id"]), uuid.UUID(other["id"])

    async def seed():
        async for db in client.app.dependency_overrides[get_db]():
            user = await db.get(User, my_id)
            user.ai_provider = "gemini"
            user.ai_model = "gemini-example"
            other_user = await db.get(User, other_id)
            other_user.ai_provider = "gemini"
            named = GeminiCredential(
                user_id=my_id, label="Activa", encrypted_key=crypto.encrypt("fixture-active"), active=True,
            )
            db.add_all([
                named,
                UserAiKey(user_id=my_id, provider="gemini", encrypted_key=crypto.encrypt("fixture-primary")),
                UserAiKey(user_id=my_id, provider="openai", encrypted_key=crypto.encrypt("fixture-openai")),
                UserAiKey(user_id=other_id, provider="gemini", encrypted_key=crypto.encrypt("fixture-other")),
            ])
            await db.commit()
            return named.id, named.encrypted_key

    key_id, ciphertext = client.portal.call(seed)
    for auth_header in (auth, other_auth):
        assert client.delete(f"{PROFILE}/keys/gemini", headers=auth_header).status_code == 404
        assert client.delete(f"{PROFILE}/gemini-keys/{key_id}", headers=auth_header).status_code == 404
        response = client.put(PROFILE, headers=auth_header, json={"provider": "openai", "api_key": "fixture-new"})
        assert response.status_code == 404
        assert "fixture-new" not in response.text

    def fake_audio(request):
        assert request.headers["Authorization"] == "Bearer fixture-openai"
        return httpx.Response(200, json={"text": "Simulación"})

    use_transport(monkeypatch, fake_audio)

    async def verify():
        async for db in client.app.dependency_overrides[get_db]():
            user = await db.get(User, my_id)
            named = await db.get(GeminiCredential, key_id, options=[undefer(GeminiCredential.encrypted_key)])
            assert named.active and named.encrypted_key == ciphertext
            profile = await ai_gateway.load_profile(db, user)
            assert (profile.provider, profile.model, profile.api_key) == ("gemini", "gemini-example", "fixture-active")
            assert (await ai_gateway.load_profile(db, await db.get(User, other_id))).api_key == "fixture-other"
            named.active = False
            await db.flush()
            assert (await ai_gateway.load_profile(db, user)).api_key == "fixture-primary"
            user.ai_provider = "openai"
            await db.commit()
            assert await ai_generate.transcribe_audio(db, user, "clase.mp3", b"fixture", "audio/mpeg") == "Simulación"

    client.portal.call(verify)


@pytest.mark.asyncio
async def test_internal_connection_checks_model_and_sanitizes_provider_error(monkeypatch):
    outcomes = iter([200, 429])
    profile = ai_gateway.AiProfile(
        "gemini", "https://example.invalid", "gemini-example", "gemini-example",
        "fixture-active-key", 0, 5, True, 1,
    )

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
    assert await ai_gateway.test_gemini_model(profile) == {
        "model": "gemini-example", "input_token_limit": 1000, "output_token_limit": 100,
    }
    with pytest.raises(AiRequestRejected) as exc:
        await ai_gateway.test_gemini_model(profile)
    assert exc.value.status_code == 429
    assert "fixture-active-key" not in exc.value.detail
