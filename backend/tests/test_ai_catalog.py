"""Model discovery through simulated provider HTTP responses."""
import asyncio
import uuid

import httpx
import pytest

from app.core.config import settings
from app.services import ai_catalog
from app.services.ai_errors import AiRequestRejected
from test_ai_gateway import use_transport
from test_chat_flow import account
from test_peer_classwork import client


KEY = "personal-test-credential"
BASE = "/api/v1/assistant"


@pytest.mark.asyncio
@pytest.mark.parametrize(("provider", "endpoint", "auth_header", "auth_value", "cursor", "pages"), [
    (
        "gemini", "https://generativelanguage.googleapis.com/v1beta/models", "x-goog-api-key", KEY, "pageToken",
        [
            {"models": [{"name": "models/first", "supportedGenerationMethods": ["generateContent"]}],
             "nextPageToken": "next-page"},
            {"models": [{"name": "models/second", "displayName": "Segundo modelo"}]},
        ],
    ),
    (
        "claude", "https://api.anthropic.com/v1/models", "x-api-key", KEY, "after_id",
        [
            {"data": [{"id": "first"}], "has_more": True, "last_id": "next-page"},
            {"data": [{"id": "second", "display_name": "Segundo modelo"}], "has_more": False},
        ],
    ),
    (
        "custom", "http://local-provider.invalid/v1/models", "authorization", f"Bearer {KEY}", "after",
        [
            {"data": [{"id": "first"}], "has_more": True, "last_id": "next-page"},
            {"data": [{"id": "second"}]},
        ],
    ),
    (
        "openai", "https://api.openai.com/v1/models", "authorization", f"Bearer {KEY}", None,
        [{"data": [{"id": "first"}, {"id": "second"}]}],
    ),
    (
        "openrouter", "https://openrouter.ai/api/v1/models/user", "authorization", f"Bearer {KEY}", None,
        [{"data": [
            {"id": "first", "architecture": {"input_modalities": ["image"]},
             "supported_parameters": ["tools", "structured_outputs"]},
            {"id": "second", "name": f"echo {KEY}"},
            {"id": KEY},
        ]}],
    ),
])
async def test_provider_listing_protocols(monkeypatch, provider, endpoint, auth_header, auth_value, cursor, pages):
    monkeypatch.setattr(settings, "environment", "test")
    calls = []

    def respond(request):
        assert request.method == "GET"
        assert not request.content
        assert str(request.url.copy_with(query=None)) == endpoint
        assert request.headers[auth_header] == auth_value
        assert KEY not in str(request.url)
        if provider == "claude":
            assert request.headers["anthropic-version"] == "2023-06-01"
        if provider == "openrouter":
            assert request.url.params["output_modalities"] == "all"
        if cursor:
            assert request.url.params.get(cursor) == ("next-page" if calls else None)
        calls.append(request)
        return httpx.Response(200, json=pages[len(calls) - 1])

    use_transport(monkeypatch, respond)
    result = await ai_catalog.CatalogCache().get(uuid.uuid4(), provider, KEY, "http://local-provider.invalid/v1")
    assert len(calls) == len(pages)
    models = {model.id: model for model in result.models}
    assert set(models) == {"first", "second"}
    assert KEY not in result.model_dump_json()
    assert not result.stale
    if provider in {"gemini", "claude"}:
        assert models["second"].name == "Segundo modelo"
    assert models["first"].capabilities == {
        "gemini": ["generate_content"], "openrouter": ["image_input", "tools", "structured_outputs"],
    }.get(provider, [])


@pytest.mark.asyncio
async def test_expiry_manual_refresh_and_transient_recovery(monkeypatch):
    now = 0
    monkeypatch.setattr(ai_catalog, "monotonic", lambda: now)
    response = httpx.Response(200, json={"data": [{"id": "existing"}, {"id": "retired"}]})
    calls = 0

    def respond(request):
        nonlocal calls
        calls += 1
        return response

    use_transport(monkeypatch, respond)
    cache = ai_catalog.CatalogCache()
    user_id = uuid.uuid4()

    async def get(**kwargs):
        return await cache.get(user_id, "openai", KEY, **kwargs)

    assert {model.id for model in (await get()).models} == {"existing", "retired"}
    response = httpx.Response(200, json={"data": [{"id": "existing"}, {"id": "new"}]})
    now = 86399
    assert {model.id for model in (await get()).models} == {"existing", "retired"}
    assert calls == 1
    now = 86400
    assert {model.id for model in (await get()).models} == {"existing", "new"}
    response = httpx.Response(429)
    stale = await get(refresh=True)
    assert stale.stale and stale.warning and {model.id for model in stale.models} == {"existing", "new"}
    assert (await get()).stale and calls == 3
    now += 30
    response = httpx.Response(200, json={"data": []})
    empty = await get()
    assert not empty.stale and empty.models == [] and calls == 4


@pytest.mark.asyncio
@pytest.mark.parametrize(("case", "expected_status", "temporary"), [
    (401, 401, False), (403, 403, False), (404, 404, False),
    ("gemini_invalid_key", 401, False), ("timeout", 504, True), ("invalid_json", 502, True),
    ("missing_data", 502, True), ("incomplete", 502, True), ("cursor_loop", 502, True),
])
async def test_errors_never_replace_a_valid_catalog_with_partial_data(monkeypatch, case, expected_status, temporary):
    provider = "gemini" if case == "gemini_invalid_key" else "custom"
    base_url = "https://example.invalid/v1"
    monkeypatch.setattr(settings, "environment", "test")
    failing = False
    rejected_before = False

    def respond(request):
        if rejected_before:
            return httpx.Response(429)
        if not failing:
            payload = {"models": [{"name": "models/saved"}]} if provider == "gemini" else {"data": [{"id": "saved"}]}
            return httpx.Response(200, json=payload)
        if case == "timeout":
            raise httpx.ReadTimeout("mensaje remoto privado", request=request)
        if case == "invalid_json":
            return httpx.Response(200, content=b"not json")
        if case == "missing_data":
            return httpx.Response(200, json={"data": None})
        if case == "incomplete":
            return httpx.Response(200, json={"data": [{"id": "new"}, {"name": "missing ID"}]})
        if case == "cursor_loop":
            return httpx.Response(200, json={"data": [{"id": "again"}], "has_more": True})
        if case == "gemini_invalid_key":
            return httpx.Response(400, json={"error": {"details": [{"reason": "API_KEY_INVALID"}]}})
        return httpx.Response(case, text=f"mensaje remoto privado {KEY}")

    use_transport(monkeypatch, respond)
    cache = ai_catalog.CatalogCache()
    user_id = uuid.uuid4()
    await cache.get(user_id, provider, KEY, base_url)
    failing = True
    if temporary:
        result = await cache.get(user_id, provider, KEY, base_url, refresh=True)
        assert result.stale and [model.id for model in result.models] == ["saved"]
    else:
        with pytest.raises(AiRequestRejected) as rejected:
            await cache.get(user_id, provider, KEY, base_url, refresh=True)
        assert rejected.value.status_code == expected_status
        assert KEY not in rejected.value.detail and "privado" not in rejected.value.detail

        # The previous success is gone after a permanent error.
        rejected_before = True
        expected_status = 429
    with pytest.raises(AiRequestRejected) as rejected:
        await cache.get(user_id, provider, KEY if not temporary else "another-personal-key", base_url)
    assert rejected.value.status_code == expected_status


@pytest.mark.asyncio
async def test_cache_scopes_and_bounds(monkeypatch):
    monkeypatch.setattr(settings, "environment", "test")
    monkeypatch.setattr(ai_catalog, "_MAX_ENTRIES", 4)
    calls = 0

    def respond(request):
        nonlocal calls
        calls += 1
        return httpx.Response(200, json={"data": [{"id": f"model-{calls}"}]})

    use_transport(monkeypatch, respond)
    cache = ai_catalog.CatalogCache()
    first, second = uuid.uuid4(), uuid.uuid4()
    args = (first, "custom", KEY, "https://one.invalid/v1")
    assert (await cache.get(*args)).models[0].id == "model-1"
    assert (await cache.get(*args)).models[0].id == "model-1"
    assert (await cache.get(second, *args[1:])).models[0].id == "model-2"
    assert (await cache.get(first, "openai", KEY)).models[0].id == "model-3"
    assert (await cache.get(first, "custom", "new-personal-key", args[3])).models[0].id == "model-4"
    assert (await cache.get(first, "custom", KEY, "https://two.invalid/v1")).models[0].id == "model-5"
    assert (await cache.get(*args)).models[0].id == "model-6"


@pytest.mark.asyncio
async def test_concurrent_refreshes_share_request_and_invalidation_discards_it(monkeypatch):
    started, release = asyncio.Event(), asyncio.Event()
    calls = 0

    async def respond(request):
        nonlocal calls
        calls += 1
        started.set()
        await release.wait()
        return httpx.Response(200, json={"data": [{"id": f"model-{calls}"}]})

    use_transport(monkeypatch, respond)
    cache = ai_catalog.CatalogCache()
    user_id = uuid.uuid4()
    args = (user_id, "openai", KEY)
    one = asyncio.create_task(cache.get(*args))
    await started.wait()
    two = asyncio.create_task(cache.get(*args, refresh=True))
    await asyncio.sleep(0)
    assert calls == 1
    cache.invalidate(user_id, "openai")
    release.set()
    outcomes = await asyncio.gather(one, two, return_exceptions=True)
    assert all(isinstance(outcome, AiRequestRejected) and outcome.status_code == 409 for outcome in outcomes)
    assert (await cache.get(*args)).models[0].id == "model-2"


@pytest.mark.asyncio
async def test_hosted_custom_discovery_reuses_pinned_destination_and_disables_redirects(monkeypatch):
    monkeypatch.setattr(settings, "environment", "production")
    calls = []

    async def resolve(host, port, **kwargs):
        assert host == "models.example.invalid"
        return [(None, None, None, None, ("93.184.215.14", port))]

    def respond(request):
        calls.append(request)
        assert request.url.host == "93.184.215.14"
        assert request.headers["Host"] == "models.example.invalid"
        assert request.extensions["sni_hostname"] == "models.example.invalid"
        return httpx.Response(302, headers={"location": "https://elsewhere.invalid/v1/models"})

    monkeypatch.setattr(asyncio.get_running_loop(), "getaddrinfo", resolve)
    use_transport(monkeypatch, respond)
    cache = ai_catalog.CatalogCache()
    user_id = uuid.uuid4()
    with pytest.raises(AiRequestRejected) as failure:
        await cache.get(user_id, "custom", KEY, "https://models.example.invalid/v1")
    assert failure.value.status_code == 502 and len(calls) == 1
    with pytest.raises(AiRequestRejected) as failure:
        await cache.get(user_id, "custom", KEY, "https://127.0.0.1/v1")
    assert failure.value.status_code == 400 and len(calls) == 1


def test_catalog_api_uses_only_saved_personal_keys_and_preserves_selection(client, monkeypatch):
    monkeypatch.setattr(settings, "ai_api_key", "server-key-never-for-remote")
    owner, _, _ = account(client, "catalog-owner")
    other, _, _ = account(client, "catalog-other")
    profile = BASE + "/profile"
    route = BASE + "/models/gemini"
    assert client.get(route).status_code == 401
    assert client.get(route, headers=owner).json()["detail"] == "Falta tu clave de IA en Ajustes"
    assert client.put(profile, headers=owner, json={
        "provider": "gemini", "model": "gemini-2.5-flash", "api_key": KEY,
    }).json()["model"] == "gemini-2.5-flash"

    calls = []

    def respond(request):
        sent_key = request.headers["x-goog-api-key"]
        calls.append(sent_key)
        assert not request.content
        if sent_key != KEY:
            return httpx.Response(403, text=sent_key)
        return httpx.Response(200, json={"models": [{"name": "models/new"}]})

    use_transport(monkeypatch, respond)
    first = client.get(route, headers=owner)
    assert first.status_code == 200 and first.headers["Cache-Control"] == "private, no-store"
    assert first.json()["models"] == [{"id": "new", "name": "new", "capabilities": []}]
    assert client.get(route, headers=owner).json() == first.json()
    assert calls == [KEY]
    assert client.get(route, headers=other).status_code == 400
    assert client.post(route, headers=owner).json() == first.json()
    assert calls == [KEY, KEY]
    assert client.get(profile, headers=owner).json()["model"] == "gemini-2.5-flash"

    additional = client.post(profile + "/gemini-keys", headers=owner, json={
        "label": "Otra credencial", "api_key": "rejected-personal-key",
    }).json()["credentials"][0]["id"]
    active = profile + "/gemini-keys/active"
    assert client.put(active, headers=owner, json={"id": additional}).status_code == 200
    rejected = client.get(route, headers=owner)
    assert rejected.status_code == 403 and "rejected-personal-key" not in rejected.text
    assert calls[-1] == "rejected-personal-key"
    assert client.put(active, headers=owner, json={"id": None}).status_code == 200
    assert client.get(route, headers=owner).json() == first.json()
    assert calls == [KEY, KEY, "rejected-personal-key", KEY]
    assert client.delete(profile + "/keys/gemini", headers=owner).status_code == 200
    assert client.get(route, headers=owner).status_code == 400

    assert client.put(profile, headers=owner, json={"provider": "local"}).status_code == 200
    assert client.put(profile, headers=owner, json={
        "provider": "gemini", "expected_provider": "gemini", "model": "new",
    }).status_code == 409
    assert client.get(profile, headers=owner).json()["provider"] == "local"


def test_custom_configuration_invalidates_previous_catalog_even_when_endpoint_returns(client, monkeypatch):
    monkeypatch.setattr(settings, "environment", "test")
    headers, _, _ = account(client, "catalog-custom")
    calls = []

    def respond(request):
        assert request.headers["Authorization"] == f"Bearer {KEY}"
        assert request.url.path == "/v1/models"
        calls.append(request.url.host)
        return httpx.Response(200, json={"data": [{"id": f"model-{len(calls)}"}]})

    use_transport(monkeypatch, respond)
    for index, host in enumerate(["first.invalid", "second.invalid", "first.invalid"], start=1):
        config = {"provider": "custom", "base_url": f"https://{host}/v1"}
        if index == 1:
            config["api_key"] = KEY
        assert client.put(BASE + "/profile", headers=headers, json=config).status_code == 200
        listed = client.get(BASE + "/models/custom", headers=headers)
        assert listed.status_code == 200
        assert listed.json()["models"][0]["id"] == f"model-{index}"

    assert calls == ["first.invalid", "second.invalid", "first.invalid"]


@pytest.mark.asyncio
async def test_gemini_catalog_keeps_text_families_and_omits_non_text_models(monkeypatch):
    advertised = {
        "gemini-1.5-pro": ["generateContent"],
        "gemini-2.0-flash": ["generateContent", "countTokens"],
        "gemini-2.0-flash-lite-preview": ["generateContent"],
        "third-party-instruct": ["generateContent"],
        "legacy-model-with-no-metadata": None,
        "gemini-embedding-001": ["embedContent"],
        "gemini-flash-preview-tts": ["generateContent"],
        "gemini-flash-native-audio": ["bidiGenerateContent"],
        "imagen-preview": ["predict"],
        "veo-preview": ["generateContent"],
        "unknown-embedder": ["embedContent"],
    }
    calls = []

    def respond(request):
        calls.append(request)
        return httpx.Response(200, json={"models": [
            {"name": f"models/{model}", **(
                {"supportedGenerationMethods": methods} if methods is not None else {}
            )}
            for model, methods in advertised.items()
        ]})

    use_transport(monkeypatch, respond)
    cache = ai_catalog.CatalogCache()
    user_id = uuid.uuid4()
    catalog = await cache.get(user_id, "gemini", KEY)
    assert {model.id for model in catalog.models} == {
        "gemini-1.5-pro", "gemini-2.0-flash", "gemini-2.0-flash-lite-preview",
        "third-party-instruct", "legacy-model-with-no-metadata",
    }
    assert catalog == await cache.get(user_id, "gemini", KEY)
    assert len(calls) == 1
