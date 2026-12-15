"""Exportaciones personales (Excel, resumen de Centro de datos y copia JSON)."""
from __future__ import annotations

import io
import json
import re
from collections.abc import Iterator
from datetime import date, datetime, time, timezone
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Response
from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter
from sqlalchemy import func, select
from sqlalchemy.orm import selectinload

from app.api.deps import CurrentUser, DbSession
from app.core.dates import account_zone, as_utc
from app.models.course import Course
from app.models.document import Document
from app.models.flashcard import Flashcard
from app.models.focus_session import FocusSession
from app.models.grade import Grade
from app.models.important_date import ImportantDate
from app.models.notebook import Notebook
from app.models.office import OfficeDocument
from app.models.quiz import Quiz
from app.models.schedule_block import ScheduleBlock
from app.models.task import Task
from app.models.timetable_entry import TimetableEntry

router = APIRouter(prefix="/exports", tags=["exports"])

_HEADER_FILL = PatternFill("solid", fgColor="4F46E5")
_HEADER_FONT = Font(color="FFFFFF", bold=True)
_INVALID_XML = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]")
_TEXT_ALIGNMENT = Alignment(wrap_text=True, vertical="top")
_MAX_UNITS = 32767
_MAX_BREAKS = 253


def _xlsx_response(workbook: Workbook, filename: str) -> Response:
    buffer = io.BytesIO()
    workbook.save(buffer)
    return Response(
        content=buffer.getvalue(),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Cache-Control": "no-store",
        },
    )


def _style_header(sheet, columns: list[str], widths: list[int], start: int = 1) -> None:
    for index, (name, width) in enumerate(zip(columns, widths), start=start):
        cell = sheet.cell(row=1, column=index, value=name)
        cell.fill = _HEADER_FILL
        cell.font = _HEADER_FONT
        cell.alignment = Alignment(horizontal="center", vertical="center")
        sheet.column_dimensions[get_column_letter(index)].width = width
    sheet.freeze_panes = "A2"


def _fmt(value: datetime | None, zone: ZoneInfo) -> str:
    return as_utc(value).astimezone(zone).strftime("%d/%m/%Y %H:%M") if value else ""


def _iso(value: datetime | date | time | None) -> str | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        return as_utc(value).isoformat()
    return value.isoformat()


def _text_chunks(value: str) -> Iterator[str]:
    """Excel limita cada celda por unidades UTF-16 y por saltos de línea."""
    if len(value) <= _MAX_UNITS // 2 and value.count("\n") <= _MAX_BREAKS:
        yield value
        return
    start = units = breaks = 0
    for index, char in enumerate(value):
        size = 2 if ord(char) > 0xFFFF else 1
        if units + size > _MAX_UNITS or (char == "\n" and breaks == _MAX_BREAKS):
            yield value[start:index]
            start = index
            units = breaks = 0
        units += size
        breaks += char == "\n"
    yield value[start:]


def _write_text(sheet, row: int, column: int, value: str, *, continuation: str | None = None) -> None:
    """Escribe texto literal. Solo la última columna admite desbordamiento."""
    text = _INVALID_XML.sub("\ufffd", value)
    chunks = _text_chunks(text) if continuation else (text,)
    for index, chunk in enumerate(chunks, start=column):
        if index != column and sheet.cell(row=1, column=index).value is None:
            label = f"{continuation} ({index - column + 1})"
            _style_header(sheet, [label], [60], start=index)
        cell = sheet.cell(row=row, column=index, value=chunk)
        # openpyxl infiere fórmulas o errores al asignar «=…» o «#N/A».
        cell.data_type = "s"
        if continuation:
            cell.alignment = _TEXT_ALIGNMENT


_STATUS = {
    "pending": "Pendiente",
    "in_progress": "En curso",
    "completed": "Completada",
    "archived": "Archivada",
}
_PRIORITY = {
    "urgent": "Urgente",
    "long_project": "Proyecto largo",
    "short_task": "Tarea corta",
}


async def _count_owned(db: DbSession, model, user_id) -> int:
    result = await db.execute(select(func.count()).select_from(model).where(model.user_id == user_id))
    return int(result.scalar_one() or 0)


@router.get("/summary")
async def export_data_summary(current_user: CurrentUser, db: DbSession, response: Response) -> dict[str, int]:
    """Resumen de solo lectura de los registros propios del estudiante en la nube."""
    response.headers["Cache-Control"] = "no-store"
    uid = current_user.id
    return {
        "courses": await _count_owned(db, Course, uid),
        "tasks": await _count_owned(db, Task, uid),
        "grades": await _count_owned(db, Grade, uid),
        "important_dates": await _count_owned(db, ImportantDate, uid),
        "timetable_entries": await _count_owned(db, TimetableEntry, uid),
        "schedule_blocks": await _count_owned(db, ScheduleBlock, uid),
        "notebooks": await _count_owned(db, Notebook, uid),
        "flashcards": await _count_owned(db, Flashcard, uid),
        "quizzes": await _count_owned(db, Quiz, uid),
        "focus_sessions": await _count_owned(db, FocusSession, uid),
        "office_documents": await _count_owned(db, OfficeDocument, uid),
        "documents": await _count_owned(db, Document, uid),
    }


@router.get("/account.json")
async def export_account_json(current_user: CurrentUser, db: DbSession) -> Response:
    """Copia portable en JSON de los datos personales del estudiante (sin secretos)."""
    uid = current_user.id
    courses = list((await db.execute(select(Course).where(Course.user_id == uid).order_by(Course.created_at.asc()))).scalars().all())
    tasks = list((await db.execute(select(Task).where(Task.user_id == uid).order_by(Task.created_at.asc()))).scalars().all())
    grades = list((await db.execute(select(Grade).where(Grade.user_id == uid).order_by(Grade.created_at.asc()))).scalars().all())
    important_dates = list((await db.execute(select(ImportantDate).where(ImportantDate.user_id == uid).order_by(ImportantDate.date.asc()))).scalars().all())
    timetable_entries = list((await db.execute(select(TimetableEntry).where(TimetableEntry.user_id == uid).order_by(TimetableEntry.day_of_week.asc(), TimetableEntry.start_time.asc()))).scalars().all())
    schedule_blocks = list((await db.execute(select(ScheduleBlock).where(ScheduleBlock.user_id == uid).order_by(ScheduleBlock.day_of_week.asc(), ScheduleBlock.start_time.asc()))).scalars().all())
    notebooks = list((await db.execute(select(Notebook).where(Notebook.user_id == uid).order_by(Notebook.updated_at.desc()))).scalars().all())
    flashcards = list((await db.execute(select(Flashcard).where(Flashcard.user_id == uid).order_by(Flashcard.created_at.asc()))).scalars().all())
    quizzes = list((await db.execute(select(Quiz).where(Quiz.user_id == uid).order_by(Quiz.created_at.asc()))).scalars().all())
    focus_sessions = list((await db.execute(select(FocusSession).where(FocusSession.user_id == uid).order_by(FocusSession.finished_at.asc()))).scalars().all())
    office_documents = list((await db.execute(select(OfficeDocument).where(OfficeDocument.user_id == uid).order_by(OfficeDocument.updated_at.desc()))).scalars().all())
    documents = list((await db.execute(select(Document).where(Document.user_id == uid).order_by(Document.created_at.desc()))).scalars().all())

    payload = {
        "schema_version": 1,
        "exported_at": datetime.now(timezone.utc).isoformat(),
        "account": {
            "id": str(current_user.id),
            "email": current_user.email,
            "full_name": current_user.full_name,
            "timezone": current_user.timezone,
            "created_at": _iso(current_user.created_at),
        },
        "courses": [
            {
                "id": str(c.id),
                "name": c.name,
                "code": c.code,
                "color": c.color,
                "teacher": c.teacher,
                "source": c.source.value if hasattr(c.source, "value") else str(c.source),
            }
            for c in courses
        ],
        "tasks": [
            {
                "id": str(t.id),
                "course_id": str(t.course_id) if t.course_id else None,
                "title": t.title,
                "description": t.description,
                "status": t.status.value if hasattr(t.status, "value") else str(t.status),
                "priority": t.priority.value if hasattr(t.priority, "value") else str(t.priority),
                "due_at": _iso(t.due_at),
                "estimated_minutes": t.estimated_minutes,
                "delivery_status": t.delivery_status,
                "delivered_at": _iso(t.delivered_at),
            }
            for t in tasks
        ],
        "grades": [
            {
                "id": str(g.id),
                "course_id": str(g.course_id) if g.course_id else None,
                "title": g.title,
                "score": g.score,
                "max_score": g.max_score,
                "weight": g.weight,
                "graded_at": _iso(g.graded_at),
                "trimester": g.trimester,
                "unit": g.unit,
                "is_exam": g.is_exam,
                "notes": g.notes,
            }
            for g in grades
        ],
        "important_dates": [
            {
                "id": str(d.id),
                "title": d.title,
                "date": _iso(d.date),
                "notes": d.notes,
            }
            for d in important_dates
        ],
        "timetable_entries": [
            {
                "id": str(e.id),
                "course_id": str(e.course_id) if e.course_id else None,
                "title": e.title,
                "day_of_week": e.day_of_week,
                "start_time": _iso(e.start_time),
                "end_time": _iso(e.end_time),
                "location": e.location,
            }
            for e in timetable_entries
        ],
        "schedule_blocks": [
            {
                "id": str(b.id),
                "day_of_week": b.day_of_week,
                "start_time": _iso(b.start_time),
                "end_time": _iso(b.end_time),
                "label": b.label,
                "is_active": b.is_active,
            }
            for b in schedule_blocks
        ],
        "notebooks": [
            {
                "id": str(n.id),
                "title": n.title,
                "color": n.color,
                "content": n.content,
                "updated_at": _iso(n.updated_at),
            }
            for n in notebooks
        ],
        "flashcards": [
            {
                "id": str(f.id),
                "notebook_id": str(f.notebook_id) if f.notebook_id else None,
                "front": f.front,
                "back": f.back,
                "ease": f.ease,
                "interval_days": f.interval_days,
                "repetitions": f.repetitions,
                "due_at": _iso(f.due_at),
            }
            for f in flashcards
        ],
        "quizzes": [
            {
                "id": str(q.id),
                "notebook_id": str(q.notebook_id) if q.notebook_id else None,
                "title": q.title,
                "questions": q.questions,
                "score": q.score,
                "total": q.total,
                "completed_at": _iso(q.completed_at),
            }
            for q in quizzes
        ],
        "focus_sessions": [
            {
                "id": str(s.id),
                "minutes": s.minutes,
                "kind": s.kind,
                "finished_at": _iso(s.finished_at),
            }
            for s in focus_sessions
        ],
        "office_documents": [
            {
                "id": str(o.id),
                "title": o.title,
                "kind": o.kind,
                "folder": o.folder,
                "revision": o.revision,
                "updated_at": _iso(o.updated_at),
            }
            for o in office_documents
        ],
        "documents": [
            {
                "id": str(doc.id),
                "course_id": str(doc.course_id) if doc.course_id else None,
                "filename": doc.filename,
                "content_type": doc.content_type,
                "size_bytes": doc.size_bytes,
                "created_at": _iso(doc.created_at),
            }
            for doc in documents
        ],
    }

    content = json.dumps(payload, ensure_ascii=False, indent=2).encode("utf-8")
    return Response(
        content=content,
        media_type="application/json; charset=utf-8",
        headers={
            "Content-Disposition": 'attachment; filename="miiboo-mis-datos.json"',
            "Cache-Control": "no-store",
        },
    )


@router.get("/tasks.xlsx")
async def export_tasks_excel(current_user: CurrentUser, db: DbSession) -> Response:
    result = await db.execute(
        select(Task)
        .options(selectinload(Task.course.and_(Course.user_id == current_user.id)))
        .where(Task.user_id == current_user.id)
        .order_by(Task.due_at.asc().nullslast(), Task.created_at.desc())
    )
    tasks = list(result.scalars().all())

    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "Tareas"
    _style_header(
        sheet,
        [
            "Tarea",
            "Asignatura",
            "Estado",
            "Prioridad",
            "Entrega",
            "Minutos estimados",
            "Descripción",
        ],
        [44, 26, 14, 16, 18, 18, 60],
    )
    zone = account_zone(current_user.timezone)
    for row, task in enumerate(tasks, start=2):
        _write_text(sheet, row, 1, task.title)
        _write_text(sheet, row, 2, task.course.name if task.course else "Sin asignatura")
        sheet.cell(row=row, column=3, value=_STATUS.get(task.status.value, task.status.value))
        sheet.cell(
            row=row, column=4, value=_PRIORITY.get(task.priority.value, task.priority.value)
        )
        sheet.cell(row=row, column=5, value=_fmt(task.due_at, zone))
        sheet.cell(row=row, column=6, value=task.estimated_minutes)
        _write_text(sheet, row, 7, task.description or "", continuation="Descripción")
    return _xlsx_response(workbook, "tareas-academic-autopilot.xlsx")


@router.get("/notebooks.xlsx")
async def export_notebooks_excel(current_user: CurrentUser, db: DbSession) -> Response:
    result = await db.execute(
        select(Notebook)
        .where(Notebook.user_id == current_user.id)
        .order_by(Notebook.updated_at.desc())
    )
    notebooks = list(result.scalars().all())

    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "Cuadernos"
    _style_header(
        sheet, ["Cuaderno", "Actualizado", "Contenido"], [36, 18, 100]
    )
    zone = account_zone(current_user.timezone)
    for row, notebook in enumerate(notebooks, start=2):
        _write_text(sheet, row, 1, notebook.title)
        sheet.cell(row=row, column=2, value=_fmt(notebook.updated_at, zone))
        _write_text(sheet, row, 3, notebook.content or "", continuation="Contenido")
    return _xlsx_response(workbook, "cuadernos-academic-autopilot.xlsx")
