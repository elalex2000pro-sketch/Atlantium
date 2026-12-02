"""Authenticated model discovery. Only listing requests leave Atlantium."""
from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
import re
import secrets
import uuid
from collections import OrderedDict
from dataclasses import dataclass
from time import monotonic

import httpx

from app.schemas.assistant import CatalogModel, ModelCatalog
from app.services import ai_gateway
from app.services.ai_errors import AiErrorCode, AiKeyRequired, AiRequestRejected, gemini_error_code

_TTL = 24 * 60 * 60
_RETRY_DELAY = 30
_MAX_ENTRIES = 64
_MAX_IN_FLIGHT = 16
_MAX_PAGES = 16
_MAX_MODELS = 4096
_MAX_PAGE_BYTES = 4 * 1024 * 1024
_DEADLINE = 15
_GEMINI_NON_TEXT_FAMILY = re.compile(
    r"(?:^|[-_])(?:embeddings?|tts|native[-_]audio|imagen|veo|lyria|image[-_]generation)(?:$|[-_])",
    re.IGNORECASE,
)
_FINGERPRINT_SECRET = secrets.token_bytes(32)
_ENDPOINTS = {
    "gemini": "https://generativelanguage.googleapis.com/v1beta/models",
    "openai": "https://api.openai.com/v1/models",
    "claude": "https://api.anthropic.com/v1/models",
    "openrouter": "https://openrouter.ai/api/v1/models/user",
}


class CatalogError(AiRequestRejected):
    def __init__(self, status: int, detail: str, *, temporary: bool = False):
        super().__init__(status_code=status, detail=detail)
        self.temporary = temporary


def _invalid_response() -> CatalogError:
    return CatalogError(502, "El proveedor devolvió un catálogo incompleto o inválido.", temporary=True)


def _timeout() -> CatalogError:
    return CatalogError(504, "El proveedor tardó demasiado en devolver el catálogo.", temporary=True)


def _check_status(response: httpx.Response, provider: str, body: bytearray) -> None:
    if response.is_success:
        return
    status = response.status_code
    invalid_key = status == 401
    if provider == "gemini" and status in {400, 403} and body:
        buffered = httpx.Response(status, content=bytes(body), request=response.request)
        try:
            invalid_key = gemini_error_code(
                httpx.HTTPStatusError("", request=response.request, response=buffered),
            ) == AiErrorCode.INVALID_CREDENTIALS
        except RecursionError:
            pass
    if invalid_key:
        raise CatalogError(401, "El proveedor rechazó la clave de IA. Revísala en Ajustes.")
    if status == 403:
        raise CatalogError(403, "Tu clave no tiene permiso para consultar el catálogo.")
    if status == 404:
        raise CatalogError(404, "El proveedor no ofrece un catálogo en este endpoint.")
    if status == 429:
        raise CatalogError(429, "El proveedor ha limitado temporalmente las consultas al catálogo.", temporary=True)
    if status in {408, 504}:
        raise _timeout()
    raise CatalogError(502, "El proveedor no pudo devolver el catálogo.", temporary=500 <= status < 600)


async def _get_page(
    client: httpx.AsyncClient, provider: str, url: str, headers: dict[str, str],
    extensions: dict[str, str], params: dict[str, str],
) -> dict:
    async with client.stream("GET", url, headers=headers, extensions=extensions, params=params) as response:
        body = bytearray()
        # Read Gemini's structured errors to distinguish invalid keys reported as HTTP 400.
        if response.is_success or (provider == "gemini" and response.status_code in {400, 403}):
            if response.headers.get("content-encoding", "identity").lower() == "identity":
                async for chunk in response.aiter_bytes(chunk_size=65536):
                    if len(body) + len(chunk) > _MAX_PAGE_BYTES:
                        if response.is_success:
                            raise _invalid_response()
                        break
                    body.extend(chunk)
            elif response.is_success:
                raise _invalid_response()
        _check_status(response, provider, body)
    try:
        page = json.loads(body)
    except (ValueError, RecursionError):
        raise _invalid_response() from None
    if not isinstance(page, dict):
        raise _invalid_response()
    return page


def _read_model(provider: str, item: object, key: str) -> CatalogModel | None:
    if not isinstance(item, dict):
        raise _invalid_response()
    model_id = item.get("name" if provider == "gemini" else "id")
    if not isinstance(model_id, str) or not model_id or not model_id.isprintable() or model_id != model_id.strip():
        raise _invalid_response()

    fields = {"gemini": "displayName", "claude": "display_name", "openrouter": "name"}
    name = item.get(fields.get(provider, "id"))
    if provider == "gemini":
        if not model_id.startswith("models/") or not model_id.removeprefix("models/"):
            raise _invalid_response()
        model_id = model_id.removeprefix("models/")
    # Only return selectable IDs and never echo a credential sent to the provider.
    if len(model_id) > 120 or key in model_id:
        return None
    if not isinstance(name, str) or not name.strip() or not name.isprintable() or key in name:
        name = model_id

    model = CatalogModel(id=model_id, name=name[:200])
    if provider == "gemini":
        methods = item.get("supportedGenerationMethods")
        if methods is not None and (
            not isinstance(methods, list) or not all(isinstance(method, str) for method in methods)
        ):
            raise _invalid_response()
        # Some non-text families also expose generateContent (for example TTS).
        if _GEMINI_NON_TEXT_FAMILY.search(model_id) or (methods is not None and "generateContent" not in methods):
            return None
        if methods is not None:
            model.capabilities.append("generate_content")
    if provider == "openrouter":
        architecture = item.get("architecture")
        inputs = architecture.get("input_modalities") if isinstance(architecture, dict) else None
        if isinstance(inputs, list) and "image" in inputs:
            model.capabilities.append("image_input")
        parameters = item.get("supported_parameters")
        if isinstance(parameters, list):
            if "tools" in parameters:
                model.capabilities.append("tools")
            if "structured_outputs" in parameters:
                model.capabilities.append("structured_outputs")
    return model


def _next_cursor(provider: str, page: dict, items: list) -> tuple[str, str] | None:
    if provider == "gemini":
        cursor = page.get("nextPageToken")
        return ("pageToken", cursor) if cursor not in (None, "") else None
    if provider not in {"claude", "custom"}:
        return None
    has_more = page.get("has_more", False)
    if not isinstance(has_more, bool) or (provider == "claude" and "has_more" not in page):
        raise _invalid_response()
    if not has_more:
        return None
    if provider == "claude":
        return "after_id", page.get("last_id")
    # OpenAI-style cursor pagination when advertised by a compatible server.
    return "after", page.get("last_id") or (items[-1].get("id") if items else None)


async def _discover(provider: str, endpoint: str, key: str) -> ModelCatalog:
    headers = {"Accept": "application/json", "Accept-Encoding": "identity"}
    params: dict[str, str] = {}
    if provider == "gemini":
        headers["x-goog-api-key"] = key
        params["pageSize"] = "1000"
    elif provider == "claude":
        headers.update({"x-api-key": key, "anthropic-version": "2023-06-01"})
        params["limit"] = "1000"
    else:
        headers["Authorization"] = f"Bearer {key}"
        if provider == "openrouter":
            params["output_modalities"] = "all"

    models: dict[str, CatalogModel] = {}
    seen_cursors: set[str] = set()
    count = 0
    try:
        async with asyncio.timeout(_DEADLINE):
            url, headers, extensions = await ai_gateway.provider_destination(provider, endpoint, headers)
            async with httpx.AsyncClient(timeout=8, follow_redirects=False, trust_env=False) as client:
                for _ in range(_MAX_PAGES):
                    page = await _get_page(client, provider, url, headers, extensions, params)
                    items = page.get("models" if provider == "gemini" else "data")
                    if not isinstance(items, list):
                        raise _invalid_response()
                    count += len(items)
                    if count > _MAX_MODELS:
                        raise _invalid_response()
                    for item in items:
                        model = _read_model(provider, item, key)
                        if model:
                            models.setdefault(model.id, model)
                    next_page = _next_cursor(provider, page, items)
                    if next_page is None:
                        return ModelCatalog(models=sorted(models.values(), key=lambda model: (model.name.casefold(), model.id)))
                    param, cursor = next_page
                    if (
                        not items or not isinstance(cursor, str) or not cursor.strip()
                        or len(cursor) > 2048 or not cursor.isprintable() or cursor in seen_cursors or key in cursor
                    ):
                        raise _invalid_response()
                    seen_cursors.add(cursor)
                    params[param] = cursor
    except (httpx.TimeoutException, TimeoutError):
        raise _timeout() from None
    except httpx.RequestError:
        raise CatalogError(502, "No se pudo contactar con el proveedor para consultar el catálogo.", temporary=True) from None
    raise _invalid_response()


_CacheKey = tuple[uuid.UUID, str, str, bytes]


@dataclass
class _Entry:
    result: ModelCatalog | None = None
    expires_at: float = 0
    retry_at: float = 0
    warning: str | None = None
    invalidated: bool = False
    task: asyncio.Task[ModelCatalog | AiRequestRejected] | None = None


class CatalogCache:
    def __init__(self) -> None:
        self._entries: OrderedDict[_CacheKey, _Entry] = OrderedDict()
        self._in_flight = 0

    def invalidate(self, user_id: uuid.UUID, provider: str) -> None:
        for key in list(self._entries):
            if key[:2] == (user_id, provider):
                self._entries.pop(key).invalidated = True

    async def get(
        self, user_id: uuid.UUID, provider: str, api_key: str, base_url: str = "", *,
        credential_version: str | None = None, refresh: bool = False,
    ) -> ModelCatalog:
        if not api_key:
            raise AiKeyRequired()
        if not api_key.isascii() or any(not 33 <= ord(char) <= 126 for char in api_key):
            raise CatalogError(400, "La clave de IA contiene caracteres no válidos.")
        if provider == "custom":
            if not base_url:
                raise CatalogError(400, "Guarda la URL del proveedor personalizado en Ajustes.")
            if api_key in base_url:
                raise CatalogError(400, "La URL del proveedor no puede contener la clave de IA.")
            endpoint = base_url.rstrip("/") + "/models"
        else:
            endpoint = _ENDPOINTS[provider]

        fingerprint = hmac.digest(_FINGERPRINT_SECRET, (credential_version or api_key).encode(), hashlib.sha256)
        key = (user_id, provider, endpoint, fingerprint)
        entry = self._entries.get(key)
        if entry is not None:
            self._entries.move_to_end(key)
            if entry.task is None and entry.result is not None:
                now = monotonic()
                if not refresh and entry.warning and now < entry.retry_at:
                    return entry.result.model_copy(update={"stale": True, "warning": entry.warning})
                if not refresh and not entry.warning and now < entry.expires_at:
                    return entry.result
        if entry is None or entry.task is None:
            if self._in_flight >= _MAX_IN_FLIGHT:
                warning = "Hay demasiadas consultas al catálogo. Inténtalo en unos segundos."
                if entry is not None and entry.result is not None:
                    return entry.result.model_copy(update={"stale": True, "warning": warning})
                raise CatalogError(503, warning)
            if entry is None:
                if len(self._entries) >= _MAX_ENTRIES:
                    oldest_idle = next(cache_key for cache_key, value in self._entries.items() if value.task is None)
                    del self._entries[oldest_idle]
                entry = self._entries[key] = _Entry()
            self._in_flight += 1
            entry.task = asyncio.create_task(self._refresh(key, entry, api_key))

        outcome = await asyncio.shield(entry.task)
        if entry.invalidated:
            raise CatalogError(409, "La configuración de IA cambió durante la consulta. Actualiza el catálogo.")
        if isinstance(outcome, AiRequestRejected):
            raise outcome
        return outcome

    async def _refresh(self, key: _CacheKey, entry: _Entry, api_key: str) -> ModelCatalog | AiRequestRejected:
        try:
            result = await _discover(key[1], key[2], api_key)
            entry.result = result
            entry.expires_at = monotonic() + _TTL
            entry.warning = None
            outcome = result
        except AiRequestRejected as error:
            if isinstance(error, CatalogError) and error.temporary and entry.result is not None:
                entry.warning = error.detail
                entry.retry_at = monotonic() + _RETRY_DELAY
                outcome = entry.result.model_copy(update={"stale": True, "warning": entry.warning})
            else:
                entry.result = None
                outcome = error
        finally:
            self._in_flight -= 1
            entry.task = None

        return outcome


catalog_cache = CatalogCache()
