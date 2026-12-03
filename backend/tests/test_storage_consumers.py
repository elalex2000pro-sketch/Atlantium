"""Public storage endpoints using only synthetic objects."""
import base64
import io
import uuid
from pathlib import Path

import pytest
from chat_test_server import create_test_app
from fastapi import HTTPException
from fastapi.testclient import TestClient
from reportlab.pdfgen.canvas import Canvas
from test_assistant_attachments import PNG_BYTES
from test_chat_flow import account
from test_peer_classwork import setup
from test_storage_service import InMemoryS3Client

from app.api.v1 import assistant
from app.core.config import settings
from app.core.rate_limit import limiter
from app.db.session import get_db
from app.models.document import Document
from app.services import ai_generate, ai_studio_service, book_service, storage_service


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


def test_studio_reads_s3_and_generates_downloadable_document(client, s3, monkeypatch):
    user, _, _ = account(client, "studio")
    outsider, _, _ = account(client, "outsider")
    uploaded = client.post("/api/v1/files", headers=user, files={
        "file": ("notes.txt", b"Material sintetico", "text/plain"),
    })
    assert uploaded.status_code == 201, uploaded.text

    async def summarize(db, user, text, kind):
        assert text == "Material sintetico"
        return {"title": "Resumen de prueba", "summary": text}

    monkeypatch.setattr(ai_studio_service, "call_llm", summarize)
    body = {"document_id": uploaded.json()["id"], "kind": "summary"}
    assert client.post("/api/v1/studio/generate", headers=outsider, json=body).status_code == 404
    output = client.post("/api/v1/studio/generate", headers=user, json=body)
    assert output.status_code == 201, output.text
    assert len(s3.objects) == 2

    monkeypatch.setattr(settings, "storage_backend", "local")
    document_id = output.json()["output_document_id"]
    assert client.get(f"/api/v1/files/{document_id}/download", headers=user).content.startswith(b"%PDF")
    assert client.delete(f"/api/v1/studio/outputs/{output.json()['id']}", headers=user).status_code == 204
    assert len(s3.objects) == 1


def test_s3_pdf_drives_notebook_timetable_and_book(client, s3, monkeypatch):
    user, profile, _ = account(client, "reader")
    outsider, outsider_profile, _ = account(client, "unrelated")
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
    image = client.post("/api/v1/files", headers=user, files={
        "file": ("horario.png", PNG_BYTES, "image/png"),
    })
    assert image.status_code == 201
    image_id = uuid.UUID(image.json()["id"])
    monkeypatch.setattr(settings, "storage_backend", "local")

    async def read_documents(user_id):
        async for db in client.app.dependency_overrides[get_db]():
            image_url, _, _ = await assistant._load_attachment(db, user_id, image_id)
            _, text, _ = await assistant._load_attachment(db, user_id, doc_id)
            return image_url, text, await db.get(Document, doc_id)

    own_id = uuid.UUID(profile["id"])
    image_url, text, document = client.portal.call(read_documents, own_id)
    assert image_url == "data:image/png;base64," + base64.b64encode(PNG_BYTES).decode()
    assert "Matematicas" in text
    with pytest.raises(HTTPException) as exc:
        client.portal.call(read_documents, uuid.UUID(outsider_profile["id"]))
    assert exc.value.status_code == 404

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

    async def schedule(*args, **kwargs):
        assert "Matematicas" in args[3]
        return {"entries": [{"day_of_week": 0, "title": "Matematicas",
                             "start_time": "08:00", "end_time": "10:00"}]}

    monkeypatch.setattr(ai_generate, "generate_json", schedule)
    body = {"document_id": str(doc_id)}
    url = "/api/v1/timetable/import"
    assert client.post(url, headers=outsider, json=body).status_code == 404
    response = client.post(url, headers=user, json=body)
    assert response.status_code == 201, response.text

    s3.objects.pop(("storage-test", document.storage_key))
    assert client.post(url, headers=user, json=body).status_code == 404
    assert client.get(f"/api/v1/files/{doc_id}/download", headers=user).status_code == 404


def test_removing_studio_output_keeps_a_document_linked_to_notebook(client, s3, monkeypatch):
    user, _, _ = account(client, "referenced")
    uploaded = client.post("/api/v1/files", headers=user, files={
        "file": ("notes.txt", b"fixture", "text/plain"),
    })
    assert uploaded.status_code == 201, uploaded.text

    async def summarize(*args):
        return {"title": "Resumen", "summary": "fixture"}

    monkeypatch.setattr(ai_studio_service, "call_llm", summarize)
    output = client.post("/api/v1/studio/generate", headers=user, json={
        "document_id": uploaded.json()["id"], "kind": "summary",
    })
    assert output.status_code == 201, output.text
    generated_id = output.json()["output_document_id"]
    notebook = client.post("/api/v1/notebooks", headers=user, json={"title": "Synthetic"})
    assert notebook.status_code == 201, notebook.text
    link = client.post(f"/api/v1/notebooks/{notebook.json()['id']}/sources", headers=user, json={
        "document_id": generated_id,
    })
    assert link.status_code == 201, link.text
    removed = client.delete(f"/api/v1/studio/outputs/{output.json()['id']}", headers=user)
    assert removed.status_code == 204, removed.text
    assert len(s3.objects) == 2
    assert client.get(
        f"/api/v1/files/{generated_id}/download", headers=user
    ).content.startswith(b"%PDF")
