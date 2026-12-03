"""Servicios para IA Studio: extraccion de texto, generacion de PDF y resumen/infografia."""
from __future__ import annotations

import json
import re
import uuid
from collections.abc import Iterable
from pathlib import Path
from typing import Any

from pypdf import PdfReader
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.concurrency import run_in_threadpool

from app.core.config import settings
from app.core.logging import get_logger
from app.core.text import normalize_filename
from app.db.base import utcnow
from app.models.ai_output import AiOutput
from app.models.document import Document
from app.models.user import User
from app.services import ai_gateway, object_lifecycle, storage_service
from app.services.ai_errors import (
    AiRequestRejected,
    GeminiResponseError,
    gemini_error_code,
    log_provider_error,
)
from app.services.document_processing import check_archive_size
from app.services.pdf_service import build_infographic_pdf, build_mindmap_pdf, build_summary_pdf

try:
    from docx import Document as DocxDocument
except Exception:  # pragma: no cover
    DocxDocument = None

try:
    from openpyxl import load_workbook
except Exception:  # pragma: no cover
    load_workbook = None

logger = get_logger(__name__)


class MissingDocumentError(ValueError):
    """The record exists but its contents are no longer in storage."""


def extract_text(document: Document, *, truncate: bool = True) -> str:
    try:
        with storage_service.document_temp_copy(document) as path:
            return _extract_text(path, Path(document.filename).suffix.lower(), truncate)
    except storage_service.StorageNotFoundError as exc:
        raise MissingDocumentError("Archivo no encontrado en almacenamiento") from exc
    except (OSError, storage_service.StorageError) as exc:
        raise ValueError("No se pudo leer el archivo en almacenamiento") from exc


def _extract_text(path: Path, ext: str, truncate: bool) -> str:
    if ext == ".pdf":
        try:
            with path.open("rb") as handle:
                reader = PdfReader(handle)
                return _collect_text((page.extract_text() or "" for page in reader.pages), truncate)
        except Exception as exc:
            raise ValueError("No se pudo extraer texto del PDF") from exc

    if ext in (".txt", ".md", ".csv"):
        try:
            with path.open(encoding="utf-8", errors="replace") as handle:
                limit = settings.ai_studio_max_chars if truncate else settings.book_max_chars
                return _collect_text([handle.read(limit + 1)], truncate)
        except OSError as exc:
            raise ValueError("No se pudo leer el archivo de texto") from exc

    if ext == ".docx" and DocxDocument is not None:
        try:
            check_archive_size(path)
            doc = DocxDocument(str(path))
            return _collect_text((paragraph.text for paragraph in doc.paragraphs), truncate)
        except Exception as exc:
            raise ValueError("No se pudo leer el archivo DOCX") from exc

    if ext in (".xlsx", ".xlsm") and load_workbook is not None:
        try:
            check_archive_size(path)
            with path.open("rb") as handle:
                workbook = load_workbook(handle, read_only=True, data_only=True)
                try:
                    return _collect_text(_workbook_lines(workbook, truncate), truncate)
                finally:
                    workbook.close()
        except Exception as exc:
            raise ValueError("No se pudo leer el archivo de Excel") from exc

    raise ValueError(f"Formato no soportado para resumen/infografia: {ext or 'desconocido'}")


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


def _collect_text(parts: Iterable[str], truncate: bool) -> str:
    limit = settings.ai_studio_max_chars if truncate else settings.book_max_chars
    collected = []
    remaining = limit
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


async def call_llm(
    db: AsyncSession, user: User, user_text: str, kind: str,
) -> dict[str, Any]:
    """Pide al modelo del perfil un resultado estructurado."""
    system_summary = (
        "Eres un asistente academico especializado en resumir documentos en espanol. "
        "Devuelve SIEMPRE un JSON valido con este esquema: {\"title\": \"...\", \"summary\": \"texto claro y conciso\", \"key_points\": [\"...\", \"...\"], \"keywords\": [\"...\"]}"
    )
    system_infog = (
        "Eres un asistente academico especializado en crear infografias. "
        "Devuelve SIEMPRE un JSON valido con este esquema: {\"title\": \"...\", \"subtitle\": \"...\", \"sections\": [{\"title\": \"...\", \"items\": [\"...\", \"...\"]}], \"stats\": [{\"label\": \"...\", \"value\": \"...\"]}, \"keywords\": [\"...\"]}"
    )
    system_mindmap = (
        "Eres un asistente academico especializado en mapas mentales. "
        "Devuelve SIEMPRE un JSON valido con este esquema: {\"title\": \"...\", \"center\": \"idea central en pocas palabras\", \"branches\": [{\"title\": \"rama principal\", \"children\": [\"detalle corto\", \"detalle corto\"]}]}. "
        "Incluye entre 4 y 8 ramas y entre 2 y 5 detalles por rama, todos cortos."
    )

    prompt = (
        "Este es el contenido del documento (posiblemente truncado):\n\n"
        f"{user_text}\n\n"
        "Genera un resultado academico, accionable y directo en espanol."
    )

    messages = [
        {
            "role": "system",
            "content": (
                system_mindmap
                if kind == "mindmap"
                else (system_infog if kind == "infographic" else system_summary)
            ),
        },
        {"role": "user", "content": prompt},
    ]
    msg = await ai_gateway.request_ai(
        db, user, "studio", "texto", ai_gateway.ChatRequest(messages),
    )
    content = msg.get("content") or ""
    content = content.strip()
    if not content:
        raise RuntimeError("Respuesta vacia del modelo")

    try:
        return _extract_json(content)
    except Exception as exc:
        raise RuntimeError("El LLM no devolvio JSON valido") from exc


def _extract_json(content: str) -> dict[str, Any]:
    """Extrae el primer objeto JSON del texto, aunque el modelo anada prosa o ```."""
    text = content.strip()
    if text.startswith("```"):
        text = re.sub(r"^```[a-zA-Z]*\n?", "", text)
        text = re.sub(r"\n?```$", "", text).strip()
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        pass
    start = text.find("{")
    end = text.rfind("}")
    if start != -1 and end > start:
        return json.loads(text[start : end + 1])
    raise ValueError("No se encontro JSON en la respuesta")


def _heuristic_summary(doc_title: str, text: str) -> dict[str, Any]:
    sentences = [s.strip() for s in text.split("\n") if s.strip()]
    first = sentences[:5]
    return {
        "title": f"Resumen - {doc_title}",
        "summary": " ".join(first) or doc_title,
        "key_points": first,
        "keywords": [],
    }


def _heuristic_infographic(doc_title: str, text: str) -> dict[str, Any]:
    first = text.split("\n")[:6]
    return {
        "title": f"Infografia - {doc_title}",
        "subtitle": "Generada por motor de reglas",
        "sections": [{"title": "Ideas principales", "items": [x.strip() for x in first if x.strip()][:8]}],
        "stats": [],
        "keywords": [],
    }


def _heuristic_mindmap(doc_title: str, text: str) -> dict[str, Any]:
    lines = [x.strip() for x in text.split("\n") if x.strip()][:6]
    return {
        "title": f"Mapa mental - {doc_title}",
        "center": doc_title[:80],
        "branches": [{"title": line[:60], "children": []} for line in lines],
    }


async def generate(
    db: AsyncSession,
    user: User,
    document: Document,
    kind: str,
) -> AiOutput:
    source = "ai"
    text = await run_in_threadpool(extract_text, document)
    try:
        data = await call_llm(db, user, text, kind)
    except AiRequestRejected:
        raise
    except Exception as exc:  # noqa: BLE001
        provider = ai_gateway.active_provider(user)
        log_provider_error(logger, provider, exc)
        if provider == "gemini":
            raise GeminiResponseError(gemini_error_code(exc)) from None
        source = "heuristic"
        if kind == "summary":
            data = _heuristic_summary(normalize_filename(document.filename), text)
        elif kind == "mindmap":
            data = _heuristic_mindmap(normalize_filename(document.filename), text)
        else:
            data = _heuristic_infographic(normalize_filename(document.filename), text)

    if kind == "summary":
        pdf_bytes = build_summary_pdf(
            data.get("title", "Resumen"),
            {"filename": document.filename, "created_at": utcnow().strftime("%Y-%m-%d %H:%M")},
            data.get("summary", ""),
            data.get("key_points", []) or [],
        )
    elif kind == "mindmap":
        pdf_bytes = build_mindmap_pdf(
            data.get("title", "Mapa mental"),
            data.get("center", ""),
            data.get("branches", []) or [],
        )
    else:
        pdf_bytes = build_infographic_pdf(
            data.get("title", "Infografia"),
            data.get("subtitle", ""),
            data.get("sections", []) or [],
            data.get("stats", []) or [],
        )

    user_id = user.id
    source_id = document.id
    course_id = document.course_id
    key = f"{user_id}/generated/{kind}-{uuid.uuid4().hex}.pdf"
    title = normalize_filename(str(data.get("title", f"{kind} - {document.filename}")))[:500]
    content = (data.get("summary", "") if kind == "summary" else json.dumps(data))[:200000]

    async def pdf_chunks():
        yield pdf_bytes

    async with object_lifecycle.store_new_file(
        db, user_id, key, pdf_chunks(), size=len(pdf_bytes), content_type="application/pdf"
    ) as stored:
        output_id = uuid.uuid4()
        db.add(Document(
            id=output_id,
            user_id=user_id,
            course_id=course_id,
            filename=normalize_filename(f"{data.get('title', 'Documento')} [{kind}].pdf"),
            content_type="application/pdf",
            size_bytes=stored.size_bytes,
            storage_path=stored.key,
            storage_backend=stored.backend,
            storage_bucket=stored.bucket,
            storage_key=stored.key,
            etag=stored.etag,
        ))
        await db.flush()
        ai_out = AiOutput(
            user_id=user_id,
            source_document_id=source_id,
            output_document_id=output_id,
            kind=kind,
            title=title,
            content=content,
            source=source,
        )
        db.add(ai_out)
    await db.refresh(ai_out)
    return ai_out
