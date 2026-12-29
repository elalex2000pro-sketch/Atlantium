"""Real REST and WebSocket chat regressions with an isolated test database."""

from __future__ import annotations

import asyncio
import json
import os
import uuid
from concurrent.futures import Future, ThreadPoolExecutor
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from chat_test_server import create_test_app
from fastapi.testclient import TestClient

from app.api.v1 import realtime
from app.core.rate_limit import limiter
from app.models.chat import ChatMessage


@pytest.fixture
def client(tmp_path: Path):
    limiter.reset()
    with TestClient(create_test_app(
        tmp_path, database_url=os.environ.get("ATLANTIUM_CHAT_TEST_POSTGRES")
    )) as client:
        yield client


def account(client, name):
    response = client.post(
        "/api/v1/auth/register",
        json={
            "email": name + "@example.com",
            "password": "ChatPassword123",
            "full_name": name,
        },
    )
    assert response.status_code == 201, response.text
    token = response.json()["access_token"]
    headers = {"Authorization": "Bearer " + token}
    profile = client.get("/api/v1/auth/me", headers=headers).json()
    return headers, profile, token


def direct(client, headers, username):
    response = client.post(
        "/api/v1/chat/conversations",
        headers=headers,
        json={"kind": "direct", "usernames": ["@" + username]},
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


def test_handles_search_and_direct_identity(client):
    alice, a, _ = account(client, "alice")
    bob, b, _ = account(client, "bob")
    assert a["username"] and b["username"] and a["username"] != b["username"]
    changed = client.put("/api/v1/auth/username", headers=bob, json={"username": "@Study_Bob"})
    assert changed.status_code == 200 and changed.json()["username"] == "study_bob"
    assert (
        client.put(
            "/api/v1/auth/username", headers=alice, json={"username": "STUDY_BOB"}
        ).status_code
        == 409
    )
    assert (
        client.get("/api/v1/chat/users?q=@study_b", headers=alice).json()[0]["username"]
        == "study_bob"
    )
    assert (
        client.get("/api/v1/chat/users?q=@study_", headers=alice).json()[0]["username"]
        == "study_bob"
    )
    assert client.get("/api/v1/chat/users?q=@study%", headers=alice).json() == []
    assert client.get("/api/v1/chat/users?q=bob@example.com", headers=alice).json() == []
    assert (
        client.post(
            "/api/v1/chat/conversations",
            headers=alice,
            json={"kind": "direct", "usernames": ["@study"]},
        ).status_code
        == 400
    )
    conversation = direct(client, alice, "STUDY_BOB")
    assert direct(client, bob, a["username"]) == conversation
    assert (
        client.delete(
            "/api/v1/chat/conversations/" + conversation + "/members/me", headers=alice
        ).status_code
        == 400
    )
    assert direct(client, alice, "study_bob") == conversation


def test_message_receipts_attachments_and_membership(client):
    alice, _, _ = account(client, "alice")
    bob, b, _ = account(client, "bob")
    outsider, _, _ = account(client, "eve")
    conversation = direct(client, alice, b["username"])
    base = "/api/v1/chat/conversations/" + conversation
    sent = client.post(base + "/messages", headers=alice, data={"content": "Hola"})
    assert sent.status_code == 201 and sent.json()["status"] == "sent"
    assert client.post(base + "/read", headers=outsider).status_code == 403
    assert client.get(base + "/messages", headers=outsider).status_code == 403
    assert client.post("/api/v1/chat/delivered", headers=bob).status_code == 204
    assert client.get(base + "/messages", headers=alice).json()[0]["status"] == "delivered"
    assert client.post(base + "/read", headers=bob).status_code == 204
    assert client.get(base + "/messages", headers=alice).json()[0]["status"] == "read"
    client.post(base + "/delivered", headers=bob)
    assert client.get(base + "/messages", headers=alice).json()[0]["status"] == "read"
    for filename, body, mime in [
        ("photo.png", b"png-test", "image/png"),
        ("notes.pdf", b"%PDF-test", "application/pdf"),
        ("notes.docx", b"word-test", "application/octet-stream"),
    ]:
        response = client.post(
            base + "/messages",
            headers=alice,
            files={"file": (filename, body, "application/octet-stream")},
        )
        assert response.status_code == 201, response.text
        attachment = response.json()
        assert attachment["attachment"]["content_type"] == mime
        assert attachment["attachment"]["size_bytes"] == len(body)
        url = "/api/v1/chat/messages/" + attachment["id"] + "/attachment"
        assert client.get(url, headers=bob).content == body
        assert client.get(url, headers=outsider).status_code == 403
    assert (
        client.post(
            base + "/messages", headers=alice, files={"file": ("bad.exe", b"bad")}
        ).status_code
        == 400
    )
    assert (
        client.post(
            base + "/messages", headers=alice, files={"file": ("empty.pdf", b"")}
        ).status_code
        == 400
    )
    assert (
        client.post(
            base + "/messages",
            headers=alice,
            files={"file": ("large.pdf", b"a" * (25 * 1024 * 1024 + 1))},
        ).status_code
        == 413
    )


def test_group_ticks_wait_for_every_recipient(client):
    alice, _, _ = account(client, "alice")
    bob, b, _ = account(client, "bob")
    cara, c, _ = account(client, "cara")
    conversation = client.post(
        "/api/v1/chat/conversations",
        headers=alice,
        json={"kind": "group", "title": "Estudio", "usernames": [b["username"], c["username"]]},
    ).json()["id"]
    base = "/api/v1/chat/conversations/" + conversation
    client.post(base + "/messages", headers=alice, data={"content": "Todos"})
    client.post(base + "/read", headers=bob)
    assert client.get(base + "/messages", headers=alice).json()[0]["status"] == "sent"
    client.post(base + "/delivered", headers=cara)
    assert client.get(base + "/messages", headers=alice).json()[0]["status"] == "delivered"
    client.post(base + "/read", headers=cara)
    assert client.get(base + "/messages", headers=alice).json()[0]["status"] == "read"


@contextmanager
def presence_socket(client, token):
    """Send a normal ASGI disconnect and join the handler without cancelling it."""
    incoming = asyncio.Queue()
    accepted = Future()
    scope = {
        "type": "websocket",
        "scheme": "ws",
        "path": "/api/v1/ws",
        "query_string": b"",
        "headers": [],
        "subprotocols": [],
    }

    async def run():
        disconnect_at = None

        async def receive():
            nonlocal disconnect_at
            message = await incoming.get()
            if message["type"] == "websocket.disconnect":
                disconnect_at = datetime.now(UTC)
            return message

        async def send(message):
            if not accepted.done():
                if message["type"] == "websocket.accept":
                    return
                if message["type"] == "websocket.send" and message.get("text") == '{"event":"authenticated"}':
                    accepted.set_result(None)
                    return
                raise AssertionError(f"Unexpected message before authenticated: {message}")

        incoming.put_nowait({"type": "websocket.connect"})
        incoming.put_nowait({"type": "websocket.receive", "text": json.dumps({"type": "auth", "token": token})})
        try:
            await client.app(scope, receive, send)
            assert disconnect_at is not None
        except BaseException as error:
            if not accepted.done():
                accepted.set_exception(error)
            raise
        return disconnect_at

    # A bound for a stuck handshake or handler, not a delay before reading REST.
    handler = client.portal.start_task_soon(run)
    try:
        accepted.result(timeout=10)
        yield handler
    finally:
        if not handler.done():
            client.portal.call(incoming.put_nowait, {"type": "websocket.disconnect", "code": 1000})
        try:
            handler.result(timeout=10)
        except TimeoutError:
            handler.cancel()
            raise


def test_presence_is_real_and_last_seen_persists(client):
    alice, _, _ = account(client, "alice")
    _, b, token = account(client, "bob")
    conversation = direct(client, alice, b["username"])
    url = "/api/v1/chat/conversations/" + conversation + "/presence"
    assert client.get(url, headers=alice).json()[0]["online"] is False
    with presence_socket(client, token) as last_socket:
        with presence_socket(client, token):
            assert client.get(url, headers=alice).json()[0]["online"] is True
        assert client.get(url, headers=alice).json()[0]["online"] is True
    offline = client.get(url, headers=alice).json()[0]
    assert offline["online"] is False
    last_seen = datetime.fromisoformat(offline["last_seen_at"])
    # SQLite returns the stored UTC timestamp without its timezone.
    if last_seen.tzinfo is None:
        last_seen = last_seen.replace(tzinfo=UTC)
    assert last_seen >= last_socket.result()


def test_websocket_delivers_message_and_receipt_events(client):
    alice, _, a_token = account(client, "alice")
    bob, b, b_token = account(client, "bob")
    conversation = direct(client, alice, b["username"])
    with client.websocket_connect("/api/v1/ws") as a_socket:
        a_socket.send_json({"type": "auth", "token": a_token})
        assert a_socket.receive_json() == {"event": "authenticated"}
        with client.websocket_connect("/api/v1/ws") as b_socket:
            b_socket.send_json({"type": "auth", "token": b_token})
            assert b_socket.receive_json() == {"event": "authenticated"}
            presence = a_socket.receive_json()
            assert presence["data"]["action"] == "presence"
            assert presence["data"]["online"] is True
            response = client.post(
                "/api/v1/chat/conversations/" + conversation + "/messages",
                headers=alice,
                data={"content": "Realtime"},
            )
            received = b_socket.receive_json()
            while received.get("data", {}).get("action") != "message":
                received = b_socket.receive_json()
            assert received["data"]["message"]["id"] == response.json()["id"]
            assert received["data"]["message"]["status"] == "sent"
            # The sender also receives its own message event before the receipt.
            assert a_socket.receive_json()["data"]["action"] == "message"
            client.post("/api/v1/chat/delivered", headers=bob)
            assert a_socket.receive_json()["data"]["status"] == "delivered"
            client.post("/api/v1/chat/conversations/" + conversation + "/read", headers=bob)
            assert a_socket.receive_json()["data"]["status"] == "read"
        assert a_socket.receive_json()["data"]["online"] is False


def test_read_cursor_does_not_acknowledge_unseen_messages(client):
    alice, _, _ = account(client, "alice")
    bob, b, _ = account(client, "bob")
    conversation = direct(client, alice, b["username"])
    base = "/api/v1/chat/conversations/" + conversation
    first = client.post(base + "/messages", headers=alice, data={"content": "Visto"}).json()
    second = client.post(base + "/messages", headers=alice, data={"content": "Aun no visto"}).json()
    assert client.post(base + "/read?through=" + first["id"], headers=bob).status_code == 204
    messages = client.get(base + "/messages", headers=alice).json()
    assert [message["status"] for message in messages] == ["read", "sent"]
    assert client.get("/api/v1/chat/conversations", headers=bob).json()[0]["unread_count"] == 1
    assert client.post(base + "/read?through=" + second["id"], headers=bob).status_code == 204
    client.post(base + "/read?through=" + first["id"], headers=bob)
    assert client.get("/api/v1/chat/conversations", headers=bob).json()[0]["unread_count"] == 0


def test_incremental_messages_paginate_without_gaps_or_duplicates(client):
    alice, a, _ = account(client, "alice")
    bob, b, _ = account(client, "bob")
    conversation = direct(client, alice, b["username"])
    base = "/api/v1/chat/conversations/" + conversation + "/messages"
    # More than 50 pending messages, including timestamp ties across pages.
    start = datetime(2026, 1, 1, tzinfo=UTC)
    # Include hexadecimal letters so SQLite's UUID column never coerces IDs
    # made only of digits into integers (unlike PostgreSQL's native UUID type).
    ids = [uuid.UUID(int=(0xABCDEF << 104) + i + 1) for i in range(128)]

    async def seed():
        async with realtime.AsyncSessionLocal() as session:
            session.add_all([
                ChatMessage(
                    id=message_id,
                    conversation_id=uuid.UUID(conversation),
                    sender_id=uuid.UUID(a["id"]),
                    content=str(index),
                    created_at=start + timedelta(seconds=index // 65),
                )
                for index, message_id in reversed(list(enumerate(ids)))
            ])
            await session.commit()

    client.portal.call(seed)
    start_page = client.get(base, headers=bob, params={"after": "start", "limit": 17})
    assert start_page.status_code == 200
    assert [item["id"] for item in start_page.json()] == [str(value) for value in ids[:17]]
    latest = client.get(base, headers=bob).json()
    assert [item["id"] for item in latest] == [str(value) for value in ids[-50:]]
    # The old history request remains available.
    older = client.get(base, headers=bob, params={"before": start + timedelta(seconds=1)}).json()
    assert len(older) == 50 and all(item["created_at"].startswith("2026-01-01T00:00:00") for item in older)

    cursor = str(ids[0])
    recovered = []
    for _ in range(10):
        response = client.get(base, headers=bob, params={"after": cursor, "limit": 17})
        assert response.status_code == 200, response.text
        page = response.json()
        if not page:
            break
        recovered.extend(page)
        cursor = page[-1]["id"]
    assert [item["id"] for item in recovered] == [str(value) for value in ids[1:]]
    assert len({item["id"] for item in recovered}) == 127
    assert all(item["status"] == "sent" for item in recovered)
    assert client.get(base, headers=bob, params={"after": cursor}).json() == []
    # A later write is picked up using the same last cursor, without old history.
    sent = client.post(base, headers=alice, data={"content": "Nuevo"}).json()
    assert [item["id"] for item in client.get(base, headers=bob, params={"after": cursor}).json()] == [sent["id"]]


def test_incremental_messages_validate_cursor_and_membership(client):
    alice, _, _ = account(client, "alice")
    bob, b, _ = account(client, "bob")
    outsider, c, _ = account(client, "eve")
    conversation = direct(client, alice, b["username"])
    other_conversation = direct(client, alice, c["username"])
    base = "/api/v1/chat/conversations/" + conversation + "/messages"
    other_base = "/api/v1/chat/conversations/" + other_conversation + "/messages"
    message = client.post(base, headers=alice, data={"content": "Privado"}).json()
    foreign = client.post(other_base, headers=alice, data={"content": "Otro hilo"}).json()
    assert client.get(base, params={"after": message["id"]}).status_code == 401
    assert client.get(base, headers=outsider, params={"after": "start"}).status_code == 403
    assert client.get(base, headers=outsider, params={"after": message["id"]}).status_code == 403
    for cursor in [str(uuid.uuid4()), foreign["id"]]:
        response = client.get(base, headers=bob, params={"after": cursor})
        assert response.status_code == 404
        assert response.json()["detail"] == "Mensaje de referencia no encontrado"
    assert client.get(base, headers=bob, params={"after": "invalid"}).status_code == 422
    assert client.get(base, headers=bob, params={"after": message["id"], "before": message["created_at"]}).status_code == 422
    for limit in [0, 201]:
        assert client.get(base, headers=bob, params={"after": message["id"], "limit": limit}).status_code == 422


def test_hidden_chat_is_personal_and_restores_without_losing_history(client):
    alice, a, _ = account(client, "hidealice")
    bob, b, _ = account(client, "hidebob")
    outsider, _, _ = account(client, "hideeve")
    private_id = direct(client, alice, b["username"])
    list_route = "/api/v1/chat/conversations"
    group = client.post(list_route, headers=alice, json={
        "kind": "group", "title": "Grupo ocultable", "usernames": [b["username"]],
    }).json()

    def listed(headers, *, hidden=False):
        result = client.get(list_route, headers=headers, params={"hidden": hidden})
        assert result.status_code == 200
        return {chat["id"] for chat in result.json()}

    private = f"{list_route}/{private_id}"
    group_route = f"{list_route}/{group['id']}"
    old = client.post(group_route + "/messages", headers=bob, data={"content": "Acta previa"},
                      files={"file": ("Acta.txt", b"texto", "text/plain")}).json()
    assert client.put(group_route + "/hidden", headers=outsider).status_code == 403
    assert client.put(group_route + "/hidden", headers=alice).status_code == 204
    assert client.put(group_route + "/hidden", headers=alice).status_code == 204
    assert client.put(private + "/hidden", headers=alice).status_code == 204
    assert client.put(private + "/hidden", headers=bob).status_code == 204

    session = client.post("/api/v1/auth/login", json={
        "email": "hidealice@example.com", "password": "ChatPassword123",
    }).json()
    second_device = {"Authorization": "Bearer " + session["access_token"]}
    assert listed(second_device) == set()
    assert listed(second_device, hidden=True) == {group["id"], private_id}
    assert listed(bob) == {group["id"]}
    assert client.get(group_route, headers=second_device).status_code == 404
    assert client.get(group_route + f"/messages/{old['id']}/context", headers=alice).status_code == 404
    assert client.get("/api/v1/chat/search/messages?q=Acta", headers=alice).json()["results"] == []
    assert client.get("/api/v1/chat/search/conversations?q=Grupo", headers=alice).json()["results"] == []

    assert direct(client, second_device, b["username"]) == private_id
    assert listed(alice) == {private_id}
    assert listed(bob, hidden=True) == {private_id}
    assert client.delete(group_route + "/hidden", headers=second_device).status_code == 204
    assert listed(alice) == {private_id, group["id"]}
    restored = client.get(group_route, headers=alice).json()
    assert {m["user"]["id"] for m in restored["members"]} == {a["id"], b["id"]}
    assert restored["last_message"]["id"] == old["id"]
    assert client.get(
        f"/api/v1/chat/messages/{old['id']}/attachment", headers=alice
    ).content == b"texto"

    assert client.put(group_route + "/hidden", headers=alice).status_code == 204
    # El envío de texto y el de adjuntos pueden recuperar el chat en paralelo.
    with ThreadPoolExecutor(max_workers=2) as pool:
        sent = [
            pool.submit(client.post, group_route + "/messages", headers=bob, data={"content": "Nuevo"}),
            pool.submit(client.post, group_route + "/messages", headers=bob,
                        files={"file": ("Nuevo.txt", b"nuevo", "text/plain")}),
        ]
        assert [future.result().status_code for future in sent] == [201, 201]
    assert listed(second_device) == {private_id, group["id"]}
    assert listed(second_device, hidden=True) == set()
    assert len(client.get(group_route + "/messages", headers=alice).json()) == 3


def test_search_old_messages_attachments_participants_and_context(client):
    alice, _, _ = account(client, "buscaalice")
    bob, b, _ = account(client, "buscabob")
    charlie, c, _ = account(client, "buscacharlie")
    list_route = "/api/v1/chat/conversations"
    group = client.post(list_route, headers=alice, json={
        "kind": "group", "title": "Biología Ártica", "usernames": [b["username"]],
    }).json()["id"]
    unrelated = direct(client, alice, c["username"])
    root = f"{list_route}/{group}"
    old = client.post(root + "/messages", headers=bob, data={"content": "Lección CIÉNCIAS 100%"},
                      files={"file": ("Revisión-Ártica.txt", b"texto", "text/plain")}).json()
    match = client.post(root + "/messages", headers=bob, data={"content": "Segunda lección"}).json()
    for _ in range(51):
        assert client.post(root + "/messages", headers=bob, data={"content": "Relleno"}).status_code == 201
    foreign = client.post(f"{list_route}/{unrelated}/messages", headers=charlie,
                          data={"content": "Lección externa"}).json()

    def search(kind, headers=alice, **params):
        result = client.get(f"/api/v1/chat/search/{kind}", headers=headers, params=params)
        assert result.status_code == 200, result.text
        assert result.headers["cache-control"] == "private, no-store"
        return result.json()

    assert search("conversations", q="BIOLOGIA aRTICA")["results"] == [
        {"id": group, "title": "Biología Ártica"},
    ]
    assert search("conversations", q="@" + b["username"])["results"][0]["id"] == group
    assert search("conversations", q="buscacharlie")["results"][0]["id"] == unrelated
    first = search("messages", q="LECCIO\u0301N", conversation_id=group, limit=1)
    assert first["results"][0]["message"]["id"] == match["id"]
    second = search("messages", q="leccion", conversation_id=group, limit=1, cursor=first["next_cursor"])
    hit = second["results"][0]
    assert hit["message"]["id"] == old["id"]
    assert hit["message"]["sender_name"] == b["full_name"]
    assert hit["message"]["created_at"]
    assert hit["conversation"]["id"] == group
    assert second["next_cursor"] is None
    assert search("messages", q="revision-artica.txt")["results"][0]["message"]["id"] == old["id"]
    assert search("messages", q="%")["results"][0]["message"]["id"] == old["id"]
    assert [row["message"]["id"] for row in search("messages", charlie, q="leccion")["results"]] == [foreign["id"]]
    assert client.get("/api/v1/chat/search/messages", headers=charlie,
                      params={"q": "leccion", "conversation_id": group}).status_code == 403
    assert client.get("/api/v1/chat/search/messages", headers=alice,
                      params={"q": "leccion", "conversation_id": group, "cursor": foreign["id"]}).status_code == 404
    assert client.get("/api/v1/chat/search/messages?q=x&limit=51", headers=alice).status_code == 422
    assert old["id"] not in [row["id"] for row in client.get(root + "/messages", headers=alice).json()]
    result = client.get(root + f"/messages/{old['id']}/context", headers=alice)
    assert result.status_code == 200, result.text
    assert len(result.json()) == 21
    assert [row["id"] for row in result.json()[:2]] == [old["id"], match["id"]]
    assert client.get(root + f"/messages/{old['id']}/context", headers=charlie).status_code == 403
    assert client.get(root + f"/messages/{foreign['id']}/context", headers=alice).status_code == 404


def test_hidden_chat_survives_server_restart(tmp_path):
    database_url = os.environ.get("ATLANTIUM_CHAT_TEST_POSTGRES")
    limiter.reset()
    with TestClient(create_test_app(tmp_path, database_url=database_url)) as first:
        alice, _, _ = account(first, "restartalice")
        _, bob, _ = account(first, "restartbob")
        chat_id = direct(first, alice, bob["username"])
        route = f"/api/v1/chat/conversations/{chat_id}"
        message = first.post(route + "/messages", headers=alice, data={"content": "Persistente"})
        assert message.status_code == 201
        assert first.put(route + "/hidden", headers=alice).status_code == 204

    with TestClient(create_test_app(tmp_path, database_url=database_url)) as restarted:
        assert restarted.get("/api/v1/chat/conversations", headers=alice).json() == []
        hidden = restarted.get("/api/v1/chat/conversations?hidden=true", headers=alice).json()
        assert hidden[0]["id"] == chat_id
        assert hidden[0]["last_message"]["id"] == message.json()["id"]


def test_list_conversations_avoids_n_plus_one_queries(client):
    from sqlalchemy import event

    alice, _, _ = account(client, "batchalice")
    expected_unread: dict[str, int] = {}
    expected_last_text: dict[str, str] = {}
    expected_member_counts: dict[str, int] = {}

    peers = [account(client, f"batchpeer{i}") for i in range(8)]
    for i, (peer_headers, peer_profile, _) in enumerate(peers):
        if i < 6:
            cid = direct(client, alice, peer_profile["username"])
            expected_member_counts[cid] = 2
        else:
            other_profile = peers[i - 2][1]
            res = client.post(
                "/api/v1/chat/conversations",
                headers=alice,
                json={
                    "kind": "group",
                    "title": f"Grupo {i}",
                    "usernames": ["@" + peer_profile["username"], "@" + other_profile["username"]],
                },
            )
            assert res.status_code == 201, res.text
            cid = res.json()["id"]
            expected_member_counts[cid] = 3

        route = f"/api/v1/chat/conversations/{cid}"
        if i % 2 == 1:
            assert client.post(route + "/messages", headers=peer_headers, data={"content": f"u1-{i}"}).status_code == 201
            assert client.post(route + "/messages", headers=peer_headers, data={"content": f"u2-{i}"}).status_code == 201
            if i == 1:
                assert client.post(route + "/read", headers=alice).status_code == 204
                expected_unread[cid] = 0
            else:
                expected_unread[cid] = 2
            expected_last_text[cid] = f"u2-{i}"
        else:
            assert client.post(route + "/messages", headers=alice, data={"content": f"mine-{i}"}).status_code == 201
            expected_unread[cid] = 0
            expected_last_text[cid] = f"mine-{i}"

    sync_engine = realtime.AsyncSessionLocal.kw["bind"].sync_engine
    select_statements: list[str] = []

    def count_select(_conn, _cursor, statement, _parameters, _context, _executemany):
        if statement.lstrip().upper().startswith("SELECT"):
            select_statements.append(statement)

    event.listen(sync_engine, "before_cursor_execute", count_select)
    try:
        response = client.get("/api/v1/chat/conversations", headers=alice)
    finally:
        event.remove(sync_engine, "before_cursor_execute", count_select)

    assert response.status_code == 200, response.text
    rows = response.json()
    assert len(rows) == 8
    for row in rows:
        cid = row["id"]
        assert len(row["members"]) == expected_member_counts[cid]
        assert row["unread_count"] == expected_unread[cid]
        assert row["last_message"] is not None
        assert row["last_message"]["content"] == expected_last_text[cid]

    # Antes eran 1 (auth) + 1 (list) + 4*N (34 para 8 chats); ahora <= 8 constantes.
    assert len(select_statements) <= 8, f"Expected <= 8 SELECTs, got {len(select_statements)}"

