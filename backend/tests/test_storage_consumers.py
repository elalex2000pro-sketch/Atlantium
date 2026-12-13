"""Public storage endpoints using only synthetic objects."""
import io
import uuid
from contextlib import asynccontextmanager
from pathlib import Path

import pytest
from chat_test_server import create_test_app
from fastapi.testclient import TestClient
from reportlab.pdfgen.canvas import Canvas
from test_chat_flow import account
from test_peer_classwork import setup
from test_storage_service import InMemoryS3Client

from app.core.config import settings
from app.core.rate_limit import limiter
from app.db.session import get_db
from app.models.ai_output import AiOutput
from app.models.book import BookMessage
from app.models.document import Document
from app.services import book_service, storage_service


@pytest.fixture
def client(tmp_path):
    limiter.reset()
    with TestClient(create_test_app(tmp_path)) as client:
        yield client


@pytest.fixture
def s3(monkeypatch):
    fake = InMemoryS3Client()
    monkeypatch.setattr(settings, "storage_backend", "s3")
    monkeypatch.setattr(settings, "s3_bucket", "storage-test")
    monkeypatch.setattr(settings, "aws_endpoint_url_s3", "https://objects.example.invalid")
    monkeypatch.setattr(settings, "aws_access_key_id", "synthetic")
    monkeypatch.setattr(settings, "aws_secret_access_key", "synthetic")
    monkeypatch.setattr(settings, "aws_region", "us-east-2")
    monkeypatch.setattr(storage_service, "_s3_client_factory", lambda **_: fake)
    return fake


def test_chat_objects_follow_conversation_lifetime(client, s3, monkeypatch):
    alice, _, _ = account(client, "alice")
    bob, profile, _ = account(client, "bob")
    outsider, _, _ = account(client, "eve")
    chat = client.post("/api/v1/chat/conversations", headers=alice, json={
        "kind": "group", "title": "Synthetic", "usernames": [profile["username"]],
    })
    assert chat.status_code == 201, chat.text
    base = "/api/v1/chat/conversations/" + chat.json()["id"]
    payload = {"file": ("notes.pdf", b"pdf-test", "application/pdf")}
    remote = client.post(base + "/messages", headers=alice, files=payload)
    assert remote.status_code == 201, remote.text
    assert len(s3.objects) == 1
    url = f"/api/v1/chat/messages/{remote.json()['id']}/attachment"

    monkeypatch.setattr(settings, "storage_backend", "local")
    local = client.post(base + "/messages", headers=alice, files=payload)
    assert local.status_code == 201, local.text
    local_url = f"/api/v1/chat/messages/{local.json()['id']}/attachment"
    assert client.get(url, headers=bob).content == b"pdf-test"
    s3.fail_on_operation["get_object"] = s3._client_error("SlowDown", "Synthetic", "GetObject", 503)
    assert client.get(url, headers=bob).status_code == 502
    s3.fail_on_operation.clear()
    assert client.get(local_url, headers=bob).content == b"pdf-test"
    assert client.get(url, headers=outsider).status_code == 403
    assert client.delete(base + "/members/me", headers=alice).status_code == 204
    assert client.get(url, headers=bob).content == b"pdf-test"
    assert client.delete(base + "/members/me", headers=bob).status_code == 204
    assert s3.objects == {}
    assert not any(path.is_file() for path in Path(settings.files_dir).rglob("*"))


def test_class_submission_storage_quota_and_cascade(client, s3, monkeypatch):
    owner, peer, outsider, base = setup(client)
    task = client.post(base + "/assignments", headers=owner, json={"title": "Synthetic"})
    assert task.status_code == 201, task.text
    path = f"{base}/assignments/{task.json()['id']}"
    upload = path + "/work/files"
    payload = {"file": ("notes.pdf", b"file-test", "application/pdf")}
    monkeypatch.setattr(settings, "storage_max_user_mb", 0)
    assert client.post(upload, headers=peer, files=payload).status_code == 413
    assert s3.objects == {}
    monkeypatch.setattr(settings, "storage_max_user_mb", 1)
    response = client.post(upload, headers=peer, files=payload)
    assert response.status_code == 201, response.text
    url = upload + "/" + response.json()["id"]
    monkeypatch.setattr(settings, "storage_backend", "local")
    assert client.get(url, headers=peer).content == b"file-test"
    assert client.get(url, headers=owner).status_code == 404
    assert client.get(url, headers=outsider).status_code == 403
    assert client.put(path + "/work", headers=peer, json={"state": "done", "shared": True}).status_code == 200
    assert client.get(url, headers=owner).content == b"file-test"
    assert client.delete(path, headers=owner).status_code == 204
    assert s3.objects == {}


def seed_studio_output(client, headers, user_id, source_id, *, content):
    pdf = io.BytesIO()
    canvas = Canvas(pdf)
    canvas.drawString(40, 740, content)
    canvas.save()
    uploaded = client.post("/api/v1/files", headers=headers, files={
        "file": ("resumen-historico.pdf", pdf.getvalue(), "application/pdf"),
    })
    assert uploaded.status_code == 201, uploaded.text
    document_id = uploaded.json()["id"]

    async def insert():
        async for db in client.app.dependency_overrides[get_db]():
            output = AiOutput(
                user_id=uuid.UUID(user_id), source_document_id=uuid.UUID(source_id),
                output_document_id=uuid.UUID(document_id), kind="summary",
                title="Resumen histórico", content=content, source="ai",
            )
            db.add(output)
            await db.commit()
            return str(output.id), document_id

    return client.portal.call(insert)


def test_historical_studio_output_can_be_exported_and_cleaned_up(client, s3, monkeypatch):
    user, profile, _ = account(client, "studio")
    outsider, _, _ = account(client, "outsider")
    uploaded = client.post("/api/v1/files", headers=user, files={
        "file": ("notes.txt", b"Material sintetico", "text/plain"),
    })
    assert uploaded.status_code == 201, uploaded.text

    output_id, document_id = seed_studio_output(
        client, user, profile["id"], uploaded.json()["id"], content="Material sintetico",
    )
    assert len(s3.objects) == 2

    monkeypatch.setattr(settings, "storage_backend", "local")
    outputs = "/api/v1/studio/outputs"
    rows = client.get(outputs + "?kind=summary", headers=user).json()
    assert [(row["id"], row["content"], row["output_document_id"]) for row in rows] == [
        (output_id, "Material sintetico", document_id),
    ]
    assert client.get(outputs, headers=outsider).json() == []
    assert client.get(outputs).status_code == 401
    word = f"{outputs}/{output_id}/word"
    assert client.get(word, headers=user).content.startswith(b"PK")
    assert client.get(word, headers=outsider).status_code == 404
    assert client.get(word).status_code == 401
    assert client.get(f"/api/v1/files/{document_id}/download", headers=user).content.startswith(b"%PDF")
    assert client.get(f"/api/v1/files/{document_id}/download", headers=outsider).status_code == 404
    assert client.delete(f"{outputs}/{output_id}", headers=outsider).status_code == 404
    assert client.delete(f"{outputs}/{output_id}", headers=user).status_code == 204
    assert len(s3.objects) == 1


def test_s3_pdf_drives_notebook_timetable_and_book(client, s3, monkeypatch):
    user, _, _ = account(client, "reader")
    outsider, _, _ = account(client, "unrelated")
    line = "Lunes 08:00-10:00 Matematicas Sala de estudio. " * 3
    pdf = io.BytesIO()
    canvas = Canvas(pdf)
    canvas.drawString(40, 740, line)
    canvas.save()
    upload = client.post("/api/v1/files", headers=user, files={
        "file": ("horario.pdf", pdf.getvalue(), "application/pdf"),
    })
    assert upload.status_code == 201
    doc_id = uuid.UUID(upload.json()["id"])
    monkeypatch.setattr(settings, "storage_backend", "local")

    async def get_document():
        async for db in client.app.dependency_overrides[get_db]():
            return await db.get(Document, doc_id)

    document = client.portal.call(get_document)
    extracted = book_service._extract_stored_book(document)
    assert "Matematicas" in extracted.sections[0].content
    notebook = client.post("/api/v1/notebooks", headers=user, json={"title": "Synthetic"})
    assert notebook.status_code == 201, notebook.text
    uri = f"/api/v1/notebooks/{notebook.json()['id']}/sources"
    reference = client.post(uri, headers=user, json={"document_id": str(doc_id)})
    assert reference.status_code == 201, reference.text
    fragment = f"{uri}/{reference.json()['id']}/fragment?page=1"
    assert "Matematicas" in client.get(fragment, headers=user).json()["fragment"]
    assert client.get(fragment, headers=outsider).status_code == 404

    body = {"document_id": str(doc_id)}
    url = "/api/v1/timetable/import"
    assert client.post(url, headers=outsider, json=body).status_code == 404
    response = client.post(url, headers=user, json=body)
    assert response.status_code == 201, response.text
    assert response.json()["source"] == "heuristic"
    assert response.json()["entries"][0]["title"].startswith("Matematicas")

    s3.objects.pop(("storage-test", document.storage_key))
    assert client.post(url, headers=user, json=body).status_code == 404
    assert client.get(f"/api/v1/files/{doc_id}/download", headers=user).status_code == 404


def test_removing_studio_output_keeps_a_document_linked_to_notebook(client, s3):
    user, profile, _ = account(client, "referenced")
    uploaded = client.post("/api/v1/files", headers=user, files={
        "file": ("notes.txt", b"fixture", "text/plain"),
    })
    assert uploaded.status_code == 201, uploaded.text

    output_id, generated_id = seed_studio_output(
        client, user, profile["id"], uploaded.json()["id"], content="fixture",
    )
    notebook = client.post("/api/v1/notebooks", headers=user, json={"title": "Synthetic"})
    assert notebook.status_code == 201, notebook.text
    link = client.post(f"/api/v1/notebooks/{notebook.json()['id']}/sources", headers=user, json={
        "document_id": generated_id,
    })
    assert link.status_code == 201, link.text
    removed = client.delete(f"/api/v1/studio/outputs/{output_id}", headers=user)
    assert removed.status_code == 204, removed.text
    assert len(s3.objects) == 2
    assert client.get(
        f"/api/v1/files/{generated_id}/download", headers=user
    ).content.startswith(b"%PDF")



def test_server_book_preserves_document_processing_and_historical_messages(client, s3, monkeypatch):
    owner, profile, _ = account(client, "book-owner")
    outsider, _, _ = account(client, "book-outsider")
    uploaded = client.post("/api/v1/files", headers=owner, files={
        "file": ("libro.txt", "Capítulo de prueba\nUn párrafo con contenido para leer.".encode(), "text/plain"),
    })
    assert uploaded.status_code == 201
    sessions = asynccontextmanager(client.app.dependency_overrides[get_db])
    monkeypatch.setattr(book_service, "AsyncSessionLocal", sessions)
    body = {"document_id": uploaded.json()["id"]}
    assert client.post("/api/v1/books/import", headers=outsider, json=body).status_code == 404
    imported = client.post("/api/v1/books/import", headers=owner, json=body)
    assert imported.status_code == 201, imported.text
    assert imported.json()["status"] == "processing"
    book_id = uuid.UUID(imported.json()["id"])
    path = f"/api/v1/books/{book_id}"
    assert client.get(path, headers=owner).json()["status"] == "ready"
    section = client.get(f"{path}/sections/0", headers=owner).json()
    assert "Un párrafo" in section["content"]
    citation = {
        "section_id": section["id"], "section_index": 0, "title": section["title"],
        "quote": "Un párrafo", "page_start": None, "page_end": None,
    }
    assert client.get(f"{path}/sections/0", headers=outsider).status_code == 404

    async def seed_messages():
        async for db in client.app.dependency_overrides[get_db]():
            db.add(BookMessage(
                book_id=book_id, user_id=uuid.UUID(profile["id"]), role="assistant", source="ai",
                content="Respuesta histórica", citations=[citation],
            ))
            await db.commit()

    client.portal.call(seed_messages)
    history = f"{path}/messages"
    assert client.get(history).status_code == 401
    assert client.get(history, headers=outsider).status_code == 404
    rows = client.get(history, headers=owner).json()
    assert [(row["content"], row["citations"]) for row in rows] == [
        ("Respuesta histórica", [citation]),
    ]


def test_account_deletion_retries_s3_cleanup_without_affecting_other_accounts(client, s3):
    from sqlalchemy import select

    from app.models.storage_cleanup import StorageCleanup
    from app.services import object_lifecycle

    owner, _, _ = account(client, "cleanup-owner")
    other, _, _ = account(client, "cleanup-other")
    for headers in (owner, other):
        uploaded = client.post(
            "/api/v1/files", headers=headers,
            files={"file": ("notes.txt", b"private", "text/plain")},
        )
        assert uploaded.status_code == 201, uploaded.text
    other_url = f"/api/v1/files/{uploaded.json()['id']}/download"
    assert len(s3.objects) == 2

    s3.fail_on_operation["delete_object"] = s3._client_error(
        "SlowDown", "Temporary failure", "DeleteObject", 503
    )
    response = client.request(
        "DELETE", "/api/v1/auth/me", headers=owner,
        json={"password": "ChatPassword123", "confirmation": "ELIMINAR"},
    )
    assert response.status_code == 200, response.text
    assert client.get("/api/v1/auth/me", headers=owner).status_code == 401
    assert len(s3.objects) == 2

    async def retry():
        async with asynccontextmanager(client.app.dependency_overrides[get_db])() as db:
            job = (await db.scalars(select(StorageCleanup))).one()
            assert (job.bucket, job.key) in s3.objects
            assert await object_lifecycle.process_cleanup(db, job_id=job.id) == 1
            assert await db.scalar(select(StorageCleanup.id)) is None

    s3.fail_on_operation.clear()
    client.portal.call(retry)
    assert len(s3.objects) == 1
    assert client.get(other_url, headers=other).content == b"private"
