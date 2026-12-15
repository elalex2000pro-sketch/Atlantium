"""Exportaciones a Excel (tareas y cuadernos)."""
from __future__ import annotations

import io
import re
from collections.abc import Iterator
from datetime import datetime
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Response
from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter
from sqlalchemy import select
from sqlalchemy.orm import selectinload

from app.api.deps import CurrentUser, DbSession
from app.core.dates import account_zone, as_utc
from app.models.course import Course
from app.models.notebook import Notebook
from app.models.task import Task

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
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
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
    text = _INVALID_XML.sub("�", value)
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
