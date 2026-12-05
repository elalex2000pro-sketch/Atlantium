"""Fragmentos de fuentes y referencias de los cuadernos."""
from __future__ import annotations

import re
import uuid
from pathlib import Path

from fastapi import HTTPException
from pypdf import PdfReader
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.concurrency import run_in_threadpool

from app.core.config import settings
from app.models.book import Book, BookSection
from app.models.document import Document
from app.models.notebook import NotebookSource
from app.services import document_text, storage_service


def _fragments(text: str, url: str, **metadata):
    # Las citas guardan el desplazamiento relativo y la página o sección original.
    for offset in range(0, len(text), 1000):
        fragment = text[offset:offset + 1200]
        if not fragment.strip():
            continue
        fragment_url = f"{url}?offset={offset}"
        if metadata.get("section_id"):
            fragment_url += f"&section_id={metadata['section_id']}"
        if metadata.get("page"):
            fragment_url += f"&page={metadata['page']}"
        yield dict(metadata, fragment=fragment, offset=offset, url=fragment_url)


async def load_source_fragments(db: AsyncSession, notebook_id: uuid.UUID, source_id: uuid.UUID):
    source = await db.scalar(select(NotebookSource).where(
        NotebookSource.notebook_id == notebook_id, NotebookSource.id == source_id,
    ))
    if source is None:
        raise HTTPException(404, "Fuente no encontrada en este cuaderno")

    url = f"/api/v1/notebooks/{notebook_id}/sources/{source.id}/fragment"
    metadata = {
        "source_id": str(source.id),
        "book_id": str(source.book_id) if source.book_id else None,
        "document_id": str(source.document_id) if source.document_id else None,
    }

    if source.book_id:
        book = await db.get(Book, source.book_id)
        if book is None or not book.text_available:
            return []
        sections = await db.scalars(
            select(BookSection).where(BookSection.book_id == book.id).order_by(BookSection.section_index)
        )
        return [
            fragment
            for section in sections
            for fragment in _fragments(
                section.content, url, **metadata, title=book.title,
                section_id=str(section.id), page=section.page_start, page_end=section.page_end,
            )
        ]

    document = await db.get(Document, source.document_id)
    if document is None:
        return []
    try:
        parts = await run_in_threadpool(_document_parts, document)
    except Exception:
        return []
    return [
        fragment
        for page, page_text in parts
        for fragment in _fragments(page_text, url, **metadata, title=document.filename, page=page, page_end=page)
    ]


def _document_parts(document: Document) -> list[tuple[int | None, str]]:
    if Path(document.filename).suffix.lower() != ".pdf":
        return [(None, document_text.extract_text(document, max_chars=settings.book_max_chars, truncate=False))]
    parts = []
    remaining = settings.book_max_chars
    with storage_service.document_temp_copy(document) as path, path.open("rb") as handle:
        reader = PdfReader(handle)
        for number, page in enumerate(reader.pages, 1):
            text = page.extract_text() or ""
            remaining -= len(text)
            if remaining < 0:
                raise ValueError("El archivo supera el límite de texto")
            parts.append((number, text))
    return parts


def with_references(text, citations):
    numbers = {int(number) for number in re.findall(r"\[(\d+)\]", text)}
    if not numbers <= {citation["number"] for citation in citations}:
        numbers = set()
    return text + "\n\nFuentes:\n" + "\n".join(
        f"[{citation['number']}] {citation['title']} · página {citation.get('page') or 'sin paginación'} · {citation['url']}"
        for citation in citations if citation["number"] in numbers
    )
