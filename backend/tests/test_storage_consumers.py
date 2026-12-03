"""Public storage endpoints using only synthetic objects."""
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.core.config import settings
from app.core.rate_limit import limiter
from app.services import ai_studio_service, storage_service
from chat_test_server import create_test_app
from test_chat_flow import account
from test_peer_classwork import setup
from test_storage_service import InMemoryS3Client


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
