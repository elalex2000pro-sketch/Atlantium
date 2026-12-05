"""Citas y permisos sobre fuentes e historiales de cuadernos existentes."""
import io
import uuid

from docx import Document
from test_peer_classwork import client as client, setup

from app.db.session import get_db
from app.models.book import Book, BookSection
from app.models.notebook import NotebookMessage

BASE = "/api/v1"


def test_historical_book_citation_opens_and_exports_under_notebook_permissions(client):
    owner, peer, outsider, classroom = setup(client)
    owner_id = uuid.UUID(client.get(f"{BASE}/auth/me", headers=owner).json()["id"])
    peer_id = uuid.UUID(client.get(f"{BASE}/auth/me", headers=peer).json()["id"])
    notebook_id = uuid.UUID(client.post(
        f"{BASE}/notebooks", headers=owner, json={"title": "Biología"},
    ).json()["id"])
    notebook = f"{BASE}/notebooks/{notebook_id}"
    passage = "La mitocondria produce ATP mediante respiración celular."

    async def seed_book():
        async for db in client.app.dependency_overrides[get_db]():
            book = Book(
                user_id=owner_id, title="Células", source_filename="celulas.pdf",
                status="ready", format="pdf", size_bytes=400,
            )
            db.add(book)
            await db.flush()
            section = BookSection(
                book_id=book.id, section_index=0, title="Página 7", page_start=7,
                page_end=8, content="a" * 1000 + passage,
            )
            db.add(section)
            await db.commit()
            return str(book.id), str(section.id)

    book_id, section_id = client.portal.call(seed_book)
    response = client.post(f"{notebook}/sources", headers=owner, json={"book_id": book_id})
    assert response.status_code == 201
    source_id = response.json()["id"]
    fragment_path = f"{notebook}/sources/{source_id}/fragment"
    url = f"{fragment_path}?offset=1000&section_id={section_id}&page=7"
    citation = {
        "number": 1, "source_id": source_id, "book_id": book_id, "document_id": None,
        "title": "Células", "fragment": passage, "offset": 1000, "section_id": section_id,
        "page": 7, "page_end": 8, "url": url,
    }

    async def seed_messages():
        async for db in client.app.dependency_overrides[get_db]():
            original = NotebookMessage(
                notebook_id=notebook_id, user_id=owner_id, role="assistant",
                content="Produce ATP [1].", citations=[citation],
                actions=[{"tool": "create_summary", "ok": True}],
            )
            peer_message = NotebookMessage(
                notebook_id=notebook_id, user_id=peer_id, role="assistant", content="Nota del compañero",
            )
            db.add_all([original, peer_message])
            await db.commit()
            return str(original.id), str(peer_message.id)

    message_id, peer_message_id = client.portal.call(seed_messages)
    messages = f"{notebook}/messages"
    assert client.get(messages, headers=peer).status_code == 404
    assert client.get(url, headers=peer).status_code == 404
    assert client.put(f"{notebook}/share", headers=owner, json={
        "class_id": classroom.rsplit("/", 1)[-1], "permission": "read",
    }).status_code == 200
    for headers in (owner, peer):
        response = client.get(url, headers=headers)
        assert response.status_code == 200
        assert response.json() == {key: value for key, value in citation.items() if key != "number"}
    assert client.get(url, headers=outsider).status_code == 404
    assert client.get(url).status_code == 401
    assert client.get(url.replace("page=7", "page=8"), headers=owner).status_code == 404
    assert client.get(url.replace(source_id, str(uuid.uuid4())), headers=owner).status_code == 404
    assert client.get(messages, headers=outsider).status_code == 404
    owner_rows = client.get(messages, headers=owner).json()
    assert [(row["id"], row["citations"], row["actions"]) for row in owner_rows] == [
        (message_id, [citation], [{"tool": "create_summary", "ok": True}]),
    ]
    assert [row["id"] for row in client.get(messages, headers=peer).json()] == [peer_message_id]

    note = f"{messages}/{message_id}/note"
    assert client.post(note, headers=peer).status_code == 404
    assert client.post(f"{messages}/{peer_message_id}/note", headers=peer).status_code == 404
    assert client.post(f"{messages}/{peer_message_id}/note", headers=owner).status_code == 404
    saved = client.post(note, headers=owner)
    assert saved.status_code == 200
    content = saved.json()["content"]
    assert f"[1] Células · página 7 · {url}" in content
    assert client.post(note, headers=owner).json()["content"] == content
    assert client.get(f"{notebook}/word", headers=peer).status_code == 404
    word = client.get(f"{notebook}/word", headers=owner)
    assert word.status_code == 200
    paragraphs = Document(io.BytesIO(word.content)).paragraphs
    assert any(url in paragraph.text for paragraph in paragraphs)
    assert client.get(f"{notebook}/word", headers=outsider).status_code == 404


def test_non_pdf_fragment_keeps_source_relative_offsets(client):
    owner, _, _, _ = setup(client)
    notebook = client.post(f"{BASE}/notebooks", headers=owner, json={"title": "Apuntes"}).json()
    document = client.post(f"{BASE}/files", headers=owner, files={
        "file": ("apuntes.txt", b"a" * 1000 + b"Parrafo final", "text/plain"),
    })
    assert document.status_code == 201
    sources = f"{BASE}/notebooks/{notebook['id']}/sources"
    linked = client.post(sources, headers=owner, json={"document_id": document.json()["id"]})
    assert linked.status_code == 201
    url = f"{sources}/{linked.json()['id']}/fragment?offset=1000"
    fragment = client.get(url, headers=owner).json()
    assert (fragment["fragment"], fragment["page"], fragment["offset"], fragment["url"]) == (
        "Parrafo final", None, 1000, url,
    )
