"""Parser .ics en Python puro y descarga HTTPS segura con proteccion SSRF (ATL-008)."""
from __future__ import annotations

import asyncio
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import hashlib
import ipaddress
import re
import socket
from urllib.parse import urljoin, urlsplit
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import httpx

MAX_ICS_BYTES = 2 * 1024 * 1024  # 2 MiB
MAX_REDIRECTS = 2
FETCH_TIMEOUT_SECONDS = 10.0
MAX_IMPORT_EVENTS = 200
PAST_CUTOFF_DAYS = 30

_UNFOLD_RE = re.compile(r"\r?\n[ \t]")
_UNESCAPE_RE = re.compile(r"\\([nN,;\\])")
_REDIRECT_STATUSES = {301, 302, 303, 307, 308}


class IcalImportError(ValueError):
    """Error controlado al descargar o analizar un calendario .ics."""


@dataclass(frozen=True)
class ParsedIcalEvent:
    external_id: str
    title: str
    description: str | None
    due_at: datetime | None


@dataclass(frozen=True)
class IcalParseResult:
    events: list[ParsedIcalEvent]
    skipped_past: int
    total_found: int


def _is_global_ip(raw_ip: str) -> bool:
    """Devuelve True solo si la IP es global y enrutable en Internet publico."""
    try:
        addr = ipaddress.ip_address(raw_ip.split("%", 1)[0])
    except ValueError:
        return False

    if isinstance(addr, ipaddress.IPv6Address) and addr.ipv4_mapped is not None:
        addr = addr.ipv4_mapped

    return (
        addr.is_global
        and not addr.is_private
        and not addr.is_loopback
        and not addr.is_link_local
        and not addr.is_multicast
        and not addr.is_reserved
        and not addr.is_unspecified
    )


def _validate_url_syntax(raw_url: str) -> tuple[str, str]:
    """Valida esquema HTTPS, ausencia de credenciales y puerto 443."""
    url = raw_url.strip()
    if not url:
        raise IcalImportError("Introduce un enlace HTTPS de calendario (.ics).")

    parsed = urlsplit(url)
    if parsed.scheme.lower() != "https":
        raise IcalImportError("El enlace del calendario debe usar HTTPS (https://).")

    if parsed.username is not None or parsed.password is not None:
        raise IcalImportError("El enlace del calendario no puede incluir credenciales de acceso.")

    hostname = (parsed.hostname or "").strip()
    if not hostname:
        raise IcalImportError("El enlace del calendario no contiene un dominio valido.")

    try:
        port = parsed.port
    except ValueError as exc:
        raise IcalImportError("El puerto del enlace del calendario no es valido.") from exc

    if port is not None and port != 443:
        raise IcalImportError("Solo se permiten enlaces HTTPS en el puerto estandar (443).")

    return url, hostname


def _resolve_and_validate_host(hostname: str) -> None:
    """Comprueba que todas las IPs asociadas al host sean publicas/globales."""
    # Si el host es un literal IP, comprobarlo directamente sin depender del DNS.
    try:
        ipaddress.ip_address(hostname.strip("[]"))
    except ValueError:
        pass
    else:
        if not _is_global_ip(hostname.strip("[]")):
            raise IcalImportError(
                "La direccion del enlace pertenece a una red privada o local y se ha bloqueado por seguridad."
            )
        return

    try:
        infos = socket.getaddrinfo(hostname, 443, type=socket.SOCK_STREAM)
    except OSError as exc:
        raise IcalImportError(
            "No se pudo resolver el servidor del enlace de calendario."
        ) from exc

    ips = {info[4][0] for info in infos if info[4]}
    if not ips:
        raise IcalImportError("No se encontro ninguna direccion IP valida para el enlace.")

    for ip_str in ips:
        if not _is_global_ip(ip_str):
            raise IcalImportError(
                "La direccion del enlace pertenece a una red privada o local y se ha bloqueado por seguridad."
            )


async def fetch_ical_from_url(raw_url: str) -> str:
    """Descarga un calendario .ics por HTTPS validando proteccion SSRF en cada salto.

    Nunca registra la URL secreta en logs.
    """
    current_url, hostname = _validate_url_syntax(raw_url)
    await asyncio.to_thread(_resolve_and_validate_host, hostname)

    timeout = httpx.Timeout(FETCH_TIMEOUT_SECONDS)
    headers = {
        "Accept": "text/calendar, text/plain;q=0.9, */*;q=0.5",
        "User-Agent": "Atlantium-iCal-Importer/1.0",
    }

    async with httpx.AsyncClient(timeout=timeout, follow_redirects=False) as client:
        for redirect_count in range(MAX_REDIRECTS + 1):
            try:
                async with client.stream("GET", current_url, headers=headers) as response:
                    if response.status_code in _REDIRECT_STATUSES:
                        location = response.headers.get("location")
                        if not location:
                            raise IcalImportError(
                                "El servidor del calendario devolvio una redireccion incompleta."
                            )
                        if redirect_count >= MAX_REDIRECTS:
                            raise IcalImportError(
                                "El enlace del calendario redirige demasiadas veces."
                            )
                        next_url = urljoin(current_url, location)
                        current_url, next_host = _validate_url_syntax(next_url)
                        await asyncio.to_thread(_resolve_and_validate_host, next_host)
                        continue

                    if response.status_code >= 400:
                        raise IcalImportError(
                            "No se pudo descargar el calendario desde ese enlace. Comprueba que el enlace secreto siga activo."
                        )

                    content_length = response.headers.get("content-length")
                    if content_length and content_length.isdigit():
                        if int(content_length) > MAX_ICS_BYTES:
                            raise IcalImportError(
                                "El archivo de calendario supera el tamaño maximo permitido (2 MB)."
                            )

                    chunks: list[bytes] = []
                    total_bytes = 0
                    async for chunk in response.aiter_bytes():
                        total_bytes += len(chunk)
                        if total_bytes > MAX_ICS_BYTES:
                            raise IcalImportError(
                                "El archivo de calendario supera el tamaño maximo permitido (2 MB)."
                            )
                        chunks.append(chunk)

                    raw_bytes = b"".join(chunks)
                    return raw_bytes.decode("utf-8-sig", errors="replace")
            except IcalImportError:
                raise
            except httpx.TimeoutException as exc:
                raise IcalImportError(
                    "El servidor del calendario tardo demasiado en responder. Intentalo de nuevo."
                ) from exc
            except httpx.HTTPError as exc:
                raise IcalImportError(
                    "No se pudo conectar con el servidor del calendario."
                ) from exc

    raise IcalImportError("El enlace del calendario redirige demasiadas veces.")


def _unescape_ics_text(value: str) -> str:
    def _replace(match: re.Match[str]) -> str:
        ch = match.group(1)
        if ch in ("n", "N"):
            return "\n"
        return ch

    return _UNESCAPE_RE.sub(_replace, value)


def _parse_ics_datetime(raw_value: str, params: dict[str, str]) -> datetime | None:
    value = raw_value.strip()
    if not value:
        return None

    # Formato solo fecha: YYYYMMDD (evento de todo el dia).
    if len(value) == 8 and value.isdigit():
        try:
            year = int(value[0:4])
            month = int(value[4:6])
            day = int(value[6:8])
            return datetime(year, month, day, 23, 59, 0, tzinfo=timezone.utc)
        except ValueError:
            return None

    # Formato fecha y hora UTC: YYYYMMDDTHHMMSSZ
    if len(value) == 16 and value[8] == "T" and value.endswith("Z"):
        try:
            dt = datetime.strptime(value, "%Y%m%dT%H%M%SZ")
            return dt.replace(tzinfo=timezone.utc)
        except ValueError:
            return None

    # Formato fecha y hora local / con TZID: YYYYMMDDTHHMMSS
    if len(value) == 15 and value[8] == "T":
        try:
            dt = datetime.strptime(value, "%Y%m%dT%H%M%S")
        except ValueError:
            return None

        tzid = params.get("TZID", "").strip().strip('"')
        if tzid:
            try:
                tz = ZoneInfo(tzid)
                return dt.replace(tzinfo=tz).astimezone(timezone.utc)
            except (ZoneInfoNotFoundError, KeyError, ValueError):
                pass
        return dt.replace(tzinfo=timezone.utc)

    return None


def _build_external_id(uid: str | None, title: str, due_at: datetime | None) -> str:
    key = (uid or "").strip()
    if not key:
        due_part = due_at.isoformat() if due_at else ""
        key = f"{title}|{due_part}"
    digest = hashlib.sha256(key.encode("utf-8")).hexdigest()[:40]
    return f"ical:{digest}"


def parse_ical_content(
    ics_content: str,
    *,
    now: datetime | None = None,
    max_events: int = MAX_IMPORT_EVENTS,
) -> IcalParseResult:
    """Analiza un texto iCalendar (.ics) en Python puro y extrae los eventos."""
    if not ics_content or not ics_content.strip():
        raise IcalImportError("El archivo o enlace no contiene un calendario .ics válido.")

    if len(ics_content.encode("utf-8")) > MAX_ICS_BYTES:
        raise IcalImportError(
            "El archivo de calendario supera el tamaño maximo permitido (2 MB)."
        )

    cleaned = ics_content.lstrip("\ufeff")
    unfolded = _UNFOLD_RE.sub("", cleaned)
    lines = unfolded.splitlines()

    has_vcalendar = any(line.strip().upper() == "BEGIN:VCALENDAR" for line in lines)
    if not has_vcalendar:
        raise IcalImportError("El archivo o enlace no contiene un calendario .ics válido.")

    parsed_events: list[ParsedIcalEvent] = []
    in_vevent = False
    subcomponent_depth = 0
    current: dict[str, tuple[str, dict[str, str]]] = {}

    for raw_line in lines:
        line = raw_line.strip()
        if not line:
            continue

        upper = line.upper()
        if upper == "BEGIN:VEVENT":
            in_vevent = True
            subcomponent_depth = 0
            current = {}
            continue

        if not in_vevent:
            continue

        if upper == "END:VEVENT":
            in_vevent = False
            subcomponent_depth = 0
            event = _finalize_event(current)
            if event is not None:
                parsed_events.append(event)
            current = {}
            continue

        if upper.startswith("BEGIN:"):
            subcomponent_depth += 1
            continue

        if upper.startswith("END:"):
            if subcomponent_depth > 0:
                subcomponent_depth -= 1
            continue

        if subcomponent_depth > 0:
            # Ignorar propiedades internas de subcomponentes (ej. VALARM).
            continue

        if ":" not in raw_line:
            continue

        prop_part, prop_value = raw_line.split(":", 1)
        segments = prop_part.split(";")
        prop_name = segments[0].strip().upper()
        params: dict[str, str] = {}
        for segment in segments[1:]:
            if "=" in segment:
                p_key, p_val = segment.split("=", 1)
                params[p_key.strip().upper()] = p_val.strip()

        if prop_name in {"UID", "SUMMARY", "DESCRIPTION", "DTSTART", "DTEND", "DUE"}:
            # Mantener la primera aparicion de cada campo relevante.
            current.setdefault(prop_name, (prop_value, params))

    total_found = len(parsed_events)
    if total_found == 0:
        return IcalParseResult(events=[], skipped_past=0, total_found=0)

    reference_now = now or datetime.now(timezone.utc)
    cutoff = reference_now - timedelta(days=PAST_CUTOFF_DAYS)

    recent_or_future: list[ParsedIcalEvent] = []
    past_events: list[ParsedIcalEvent] = []
    for event in parsed_events:
        if event.due_at is None or event.due_at >= cutoff:
            recent_or_future.append(event)
        else:
            past_events.append(event)

    if recent_or_future:
        selected = recent_or_future[:max_events]
        skipped_past = len(past_events)
    else:
        # Si todos los eventos son antiguos, no descartarlos para evitar una importacion vacia.
        selected = past_events[:max_events]
        skipped_past = 0

    return IcalParseResult(
        events=selected,
        skipped_past=skipped_past,
        total_found=total_found,
    )


def _finalize_event(
    fields: dict[str, tuple[str, dict[str, str]]],
) -> ParsedIcalEvent | None:
    summary_entry = fields.get("SUMMARY")
    if summary_entry is None:
        return None

    title = _unescape_ics_text(summary_entry[0]).strip()
    if not title:
        return None
    title = title[:500]

    description: str | None = None
    desc_entry = fields.get("DESCRIPTION")
    if desc_entry is not None:
        cleaned_desc = _unescape_ics_text(desc_entry[0]).strip()
        if cleaned_desc:
            description = cleaned_desc

    # Priorizar DUE; luego DTSTART (en eventos de todo el dia DTEND es exclusivo);
    # finalmente DTEND como respaldo.
    due_at: datetime | None = None
    for key in ("DUE", "DTSTART", "DTEND"):
        entry = fields.get(key)
        if entry is not None:
            parsed_dt = _parse_ics_datetime(entry[0], entry[1])
            if parsed_dt is not None:
                due_at = parsed_dt
                break

    uid_entry = fields.get("UID")
    uid = uid_entry[0].strip() if uid_entry is not None else None
    external_id = _build_external_id(uid, title, due_at)

    return ParsedIcalEvent(
        external_id=external_id,
        title=title,
        description=description,
        due_at=due_at,
    )
