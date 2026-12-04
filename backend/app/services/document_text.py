"""Extracción convencional de texto de archivos almacenados."""
from __future__ import annotations

from collections.abc import Iterable
from pathlib import Path

from pypdf import PdfReader

from app.models.document import Document
from app.services import storage_service
from app.services.document_processing import check_archive_size

try:
    from docx import Document as DocxDocument
except Exception:  # pragma: no cover
    DocxDocument = None

try:
    from openpyxl import load_workbook
except Exception:  # pragma: no cover
    load_workbook = None


class MissingDocumentError(ValueError):
    """The record exists but its contents are no longer in storage."""


class UnsupportedDocumentFormatError(ValueError):
    """The document extension has no conventional text reader."""


def extract_text(document: Document, *, max_chars: int, truncate: bool = True) -> str:
    try:
        with storage_service.document_temp_copy(document) as path:
            return _extract_text(path, Path(document.filename).suffix.lower(), max_chars, truncate)
    except storage_service.StorageNotFoundError as exc:
        raise MissingDocumentError("Archivo no encontrado en almacenamiento") from exc
    except (OSError, storage_service.StorageError) as exc:
        raise ValueError("No se pudo leer el archivo en almacenamiento") from exc


def _extract_text(path: Path, ext: str, max_chars: int, truncate: bool) -> str:
    if ext == ".pdf":
        try:
            with path.open("rb") as handle:
                reader = PdfReader(handle)
                return _collect_text((page.extract_text() or "" for page in reader.pages), max_chars, truncate)
        except Exception as exc:
            raise ValueError("No se pudo extraer texto del PDF") from exc

    if ext in (".txt", ".md", ".csv"):
        try:
            with path.open(encoding="utf-8", errors="replace") as handle:
                return _collect_text([handle.read(max_chars + 1)], max_chars, truncate)
        except OSError as exc:
            raise ValueError("No se pudo leer el archivo de texto") from exc

    if ext == ".docx" and DocxDocument is not None:
        try:
            check_archive_size(path)
            doc = DocxDocument(str(path))
            return _collect_text((paragraph.text for paragraph in doc.paragraphs), max_chars, truncate)
        except Exception as exc:
            raise ValueError("No se pudo leer el archivo DOCX") from exc

    if ext in (".xlsx", ".xlsm") and load_workbook is not None:
        try:
            check_archive_size(path)
            with path.open("rb") as handle:
                workbook = load_workbook(handle, read_only=True, data_only=True)
                try:
                    return _collect_text(_workbook_lines(workbook, truncate), max_chars, truncate)
                finally:
                    workbook.close()
        except Exception as exc:
            raise ValueError("No se pudo leer el archivo de Excel") from exc

    raise UnsupportedDocumentFormatError(ext or "desconocido")


def _workbook_lines(workbook, truncate: bool) -> Iterable[str]:
    for sheet in workbook.worksheets:
        yield f"# Hoja: {sheet.title}"
        for index, row in enumerate(sheet.iter_rows(values_only=True)):
            if truncate and index > 1500:
                yield "... (hoja truncada)"
                break
            cells = [str(value).strip() for value in row if value is not None and str(value).strip()]
            if cells:
                yield " | ".join(cells)


def _collect_text(parts: Iterable[str], max_chars: int, truncate: bool) -> str:
    collected = []
    remaining = max_chars
    for part in parts:
        if collected:
            part = "\n" + part
        if len(part) > remaining:
            if not truncate:
                raise ValueError("El archivo supera el límite de texto")
            collected.append(part[:remaining] + "\n\n[...texto truncado...]")
            break
        collected.append(part)
        remaining -= len(part)
    return "".join(collected).strip()
