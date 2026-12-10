"""Endpoints del horario semanal (clases recurrentes)."""
from __future__ import annotations

import re
import uuid
from datetime import datetime, time, timedelta, timezone
from pathlib import Path

from fastapi import APIRouter, HTTPException, Query, status
from sqlalchemy import delete, select
from starlette.concurrency import run_in_threadpool

from app.api.deps import CurrentUser, DbSession
from app.db.base import utcnow
from app.models.course import Course
from app.models.document import Document
from app.models.timetable_entry import TimetableEntry
from app.schemas.timetable import (
    TimetableEntryCreate,
    TimetableEntryRead,
    TimetableEntrySnapshot,
    TimetableEntryUpdate,
    TimetableImportRequest,
    TimetableImportResult,
    TimetableReplaceRequest,
)
from app.services import document_text
from app.services.realtime import notify

router = APIRouter(prefix="/timetable", tags=["timetable"])
_TIMETABLE_MAX_TEXT_CHARS = 12_000
_CONFLICT_DETAIL = (
    "El horario cambió en otro dispositivo. Actualiza la vista antes de guardar."
)


def _to_utc(value: datetime) -> datetime:
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def _next_updated_at(previous: datetime | None) -> datetime:
    now = utcnow()
    if previous is None:
        return now
    prev_utc = _to_utc(previous)
    if now <= prev_utc:
        return prev_utc + timedelta(microseconds=1)
    return now


async def _ensure_owned_courses(
    db: DbSession, user_id: uuid.UUID, course_ids: list[uuid.UUID | None]
) -> None:
    unique_ids = {course_id for course_id in course_ids if course_id is not None}
    if not unique_ids:
        return
    result = await db.execute(
        select(Course.id).where(Course.user_id == user_id, Course.id.in_(unique_ids))
    )
    owned = set(result.scalars().all())
    if owned != unique_ids:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Asignatura no encontrada"
        )


async def _check_collection_concurrency(
    db: DbSession,
    user_id: uuid.UUID,
    expected_entries: list[TimetableEntrySnapshot] | None,
) -> None:
    if expected_entries is None:
        return
    result = await db.execute(
        select(TimetableEntry.id, TimetableEntry.updated_at).where(
            TimetableEntry.user_id == user_id
        )
    )
    current = {(row_id, _to_utc(row_updated)) for row_id, row_updated in result.all()}
    expected = {(item.id, _to_utc(item.updated_at)) for item in expected_entries}
    if current != expected:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=_CONFLICT_DETAIL)


@router.get("", response_model=list[TimetableEntryRead])
async def list_entries(current_user: CurrentUser, db: DbSession) -> list[TimetableEntry]:
    result = await db.execute(
        select(TimetableEntry)
        .where(TimetableEntry.user_id == current_user.id)
        .order_by(TimetableEntry.day_of_week, TimetableEntry.start_time)
    )
    return list(result.scalars().all())


@router.post("", response_model=TimetableEntryRead, status_code=status.HTTP_201_CREATED)
async def create_entry(
    payload: TimetableEntryCreate, current_user: CurrentUser, db: DbSession
) -> TimetableEntry:
    await _ensure_owned_courses(db, current_user.id, [payload.course_id])
    now = utcnow()
    entry = TimetableEntry(
        user_id=current_user.id,
        created_at=now,
        updated_at=now,
        **payload.model_dump(),
    )
    db.add(entry)
    await db.commit()
    await db.refresh(entry)
    notify(current_user.id, "timetable", {"action": "created", "id": str(entry.id)})
    return entry


@router.put("", response_model=list[TimetableEntryRead])
async def replace_entries(
    payload: TimetableReplaceRequest, current_user: CurrentUser, db: DbSession
) -> list[TimetableEntry]:
    """Reemplaza el horario completo del usuario en una única transacción atómica."""
    await _ensure_owned_courses(
        db, current_user.id, [item.course_id for item in payload.entries]
    )
    await _check_collection_concurrency(db, current_user.id, payload.expected_entries)

    await db.execute(
        delete(TimetableEntry).where(TimetableEntry.user_id == current_user.id)
    )
    now = utcnow()
    created: list[TimetableEntry] = []
    for item in payload.entries:
        entry = TimetableEntry(
            user_id=current_user.id,
            created_at=now,
            updated_at=now,
            **item.model_dump(),
        )
        db.add(entry)
        created.append(entry)
    await db.commit()
    for entry in created:
        await db.refresh(entry)
    created.sort(key=lambda e: (e.day_of_week, e.start_time, e.end_time))
    notify(current_user.id, "timetable", {"action": "replaced", "count": len(created)})
    return created


@router.patch("/{entry_id}", response_model=TimetableEntryRead)
async def update_entry(
    entry_id: uuid.UUID,
    payload: TimetableEntryUpdate,
    current_user: CurrentUser,
    db: DbSession,
) -> TimetableEntry:
    entry = await _get_owned_entry(db, current_user.id, entry_id)
    if payload.expected_updated_at is not None and _to_utc(
        payload.expected_updated_at
    ) != _to_utc(entry.updated_at):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=_CONFLICT_DETAIL)

    updates = payload.model_dump(exclude_unset=True, exclude={"expected_updated_at"})
    if "course_id" in updates and updates["course_id"] is not None:
        await _ensure_owned_courses(db, current_user.id, [updates["course_id"]])

    resulting_start = updates.get("start_time", entry.start_time)
    resulting_end = updates.get("end_time", entry.end_time)
    if resulting_start >= resulting_end:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="start_time debe ser anterior a end_time",
        )

    for field, value in updates.items():
        setattr(entry, field, value)
    entry.updated_at = _next_updated_at(entry.updated_at)
    await db.commit()
    await db.refresh(entry)
    notify(current_user.id, "timetable", {"action": "updated", "id": str(entry.id)})
    return entry


@router.delete("/{entry_id}", status_code=status.HTTP_204_NO_CONTENT, response_model=None)
async def delete_entry(
    entry_id: uuid.UUID,
    current_user: CurrentUser,
    db: DbSession,
    expected_updated_at: datetime | None = Query(default=None),
) -> None:
    entry = await _get_owned_entry(db, current_user.id, entry_id)
    if expected_updated_at is not None and _to_utc(expected_updated_at) != _to_utc(
        entry.updated_at
    ):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=_CONFLICT_DETAIL)
    await db.delete(entry)
    await db.commit()
    notify(current_user.id, "timetable", {"action": "deleted", "id": str(entry_id)})


@router.post(
    "/import",
    response_model=TimetableImportResult,
    status_code=status.HTTP_201_CREATED,
)
async def import_timetable(
    payload: TimetableImportRequest, current_user: CurrentUser, db: DbSession
) -> TimetableImportResult:
    """Importa el horario por reglas desde un PDF, Word, Excel o archivo de texto."""
    document = await db.get(Document, payload.document_id)
    if document is None or document.user_id != current_user.id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Archivo no encontrado"
        )

    if Path(document.filename).suffix.lower() in {".png", ".jpg", ".jpeg", ".webp", ".gif"}:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Las imágenes no se pueden importar. Selecciona un archivo con texto.",
        )

    try:
        text = await run_in_threadpool(
            document_text.extract_text, document, max_chars=_TIMETABLE_MAX_TEXT_CHARS
        )
    except document_text.MissingDocumentError as exc:
        raise HTTPException(404, "El archivo ya no esta disponible") from exc
    except document_text.UnsupportedDocumentFormatError as exc:
        raise HTTPException(400, f"Formato de archivo no compatible: {exc}") from exc
    except Exception as exc:  # noqa: BLE001 - archivo corrupto o formato raro
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"No se pudo leer el archivo: {str(exc)[:200]}",
        ) from exc
    if not text.strip():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="El archivo no contiene texto legible. Prueba con un documento que contenga texto.",
        )

    entries = _normalize_entries(_heuristic_schedule(text))
    if not entries:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                "No se detectaron clases. Asegurate de que el archivo tenga lineas como "
                "'Lunes 08:00-10:00 Matematicas Aula 3'."
            ),
        )

    if payload.replace:
        await _check_collection_concurrency(db, current_user.id, payload.expected_entries)
        await db.execute(
            delete(TimetableEntry).where(TimetableEntry.user_id == current_user.id)
        )

    now = utcnow()
    created: list[TimetableEntry] = []
    for item in entries:
        entry = TimetableEntry(
            user_id=current_user.id,
            created_at=now,
            updated_at=now,
            **item,
        )
        db.add(entry)
        created.append(entry)
    await db.commit()
    for entry in created:
        await db.refresh(entry)
    notify(current_user.id, "timetable", {"action": "imported", "count": len(created)})
    return TimetableImportResult(
        created=len(created),
        source="heuristic",
        entries=[TimetableEntryRead.model_validate(entry) for entry in created],
    )


_DAY_NAMES = {
    "lunes": 0,
    "martes": 1,
    "miercoles": 2,
    "miércoles": 2,
    "jueves": 3,
    "viernes": 4,
    "sabado": 5,
    "sábado": 5,
    "domingo": 6,
}
_TIME_RE = re.compile(r"(\d{1,2})[:.h](\d{2})")
_RANGE_RE = re.compile(
    r"(?:(lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo)\s*[:,\-]?\s*)?"
    r"(\d{1,2}[:.h]\d{2})\s*(?:-|–|a|hasta)\s*(\d{1,2}[:.h]\d{2})\s*(.*)",
    re.IGNORECASE,
)


def _parse_time(value: object) -> time | None:
    text = str(value or "").strip().lower().replace(".", ":")
    match = _TIME_RE.search(text)
    if match is None:
        return None
    hour, minute = int(match.group(1)), int(match.group(2))
    if not (0 <= hour <= 23 and 0 <= minute <= 59):
        return None
    return time(hour=hour, minute=minute)


def _parse_day(value: object, fallback: int | None = None) -> int | None:
    if isinstance(value, int) and 0 <= value <= 6:
        return value
    text = str(value or "").strip().lower()
    if text.isdigit() and 0 <= int(text) <= 6:
        return int(text)
    return _DAY_NAMES.get(text, fallback)


def _normalize_entries(raw_items: list[dict]) -> list[dict]:
    normalized: list[dict] = []
    seen: set[tuple] = set()
    for item in raw_items:
        if not isinstance(item, dict):
            continue
        day = _parse_day(item.get("day_of_week", item.get("day")))
        start = _parse_time(item.get("start_time", item.get("start")))
        end = _parse_time(item.get("end_time", item.get("end")))
        if day is None or start is None or end is None or start >= end:
            continue
        title = str(item.get("title") or item.get("subject") or "").strip()[:300] or None
        course_id = item.get("course_id")
        # Si no tiene ni titulo ni asignatura asignada, es una ranura vacia; se descarta.
        if not title and not course_id:
            continue
        location = str(item.get("location") or item.get("room") or "").strip()[:200] or None
        key = (day, start, end, title or "")
        if key in seen:
            continue
        seen.add(key)
        normalized.append(
            {
                "day_of_week": day,
                "start_time": start,
                "end_time": end,
                "title": title,
                "location": location,
            }
        )
    return normalized


def _heuristic_schedule(text: str) -> list[dict]:
    """Lector sencillo por lineas: 'Lunes 08:00-10:00 Matematicas Aula 3'."""
    entries: list[dict] = []
    current_day: int | None = None
    for raw in text.splitlines():
        line = raw.strip()
        if not line:
            continue
        lowered = line.lower().strip(" :-")
        if lowered in _DAY_NAMES:
            current_day = _DAY_NAMES[lowered]
            continue
        match = _RANGE_RE.search(line)
        if match is None:
            continue
        day = _parse_day(match.group(1), current_day)
        start = _parse_time(match.group(2))
        end = _parse_time(match.group(3))
        if day is None or start is None or end is None or start >= end:
            continue
        rest = (match.group(4) or "").strip(" -–|")
        # Si no hay texto de asignatura, se ignora la linea (ranura vacia o recreo sin texto)
        if not rest:
            continue
        location = None
        location_match = re.search(
            r"\b((?:en|aula|sal[oó]n)\s+.+)$", rest, re.IGNORECASE
        )
        if location_match:
            location = location_match.group(1).strip()[:200]
            rest = rest[: location_match.start()].strip(" -–|")
        if not rest:
            continue
        entries.append(
            {
                "day_of_week": day,
                "start_time": start,
                "end_time": end,
                "title": rest[:300],
                "location": location,
            }
        )
    return entries


async def _get_owned_entry(
    db: DbSession, user_id: uuid.UUID, entry_id: uuid.UUID
) -> TimetableEntry:
    result = await db.execute(
        select(TimetableEntry).where(
            TimetableEntry.id == entry_id, TimetableEntry.user_id == user_id
        )
    )
    entry = result.scalar_one_or_none()
    if entry is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Clase no encontrada")
    return entry
