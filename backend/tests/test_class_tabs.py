import sqlite3
import uuid

from test_peer_classwork import client, setup

def test_replies_pins_and_members(client):
    c=client;a,b,x,base=setup(c)
    first=c.post(base+"/messages",headers=a,json={"content":"Primera"}).json()
    second=c.post(base+"/messages",headers=b,json={"content":"Segunda"}).json()
    reply=c.post(base+"/messages",headers=b,json={"content":"Respuesta","parent_id":first["id"]})
    assert reply.status_code==201,reply.text
    assert reply.json()["parent_id"]==first["id"]
    history=c.get(base+"/messages",headers=a).json()
    assert next(m for m in history if m["id"]==reply.json()["id"])["parent_id"]==first["id"]
    assert c.post(base+"/messages",headers=x,json={"content":"Ajena","parent_id":first["id"]}).status_code==403
    assert c.patch(base+"/messages/"+second["id"],headers=b,json={"pinned":True}).status_code==403
    assert c.patch(base+"/messages/"+second["id"],headers=a,json={"pinned":True}).json()["pinned"]
    members=c.get(base,headers=b).json()["members"]
    assert all(m["username"] for m in members)
    other=c.post("/api/v1/classes",headers=b,json={"name":"Otra"}).json()
    assert c.post("/api/v1/classes/"+other["id"]+"/messages",headers=b,json={"content":"Fuera","parent_id":first["id"]}).status_code==404
    assert c.post(base+"/leave",headers=a).status_code==204
    assert c.get(base,headers=b).json()["my_role"]=="owner"
    assert c.get(base,headers=a).status_code==403


def test_search_class_history_permissions_and_cursor(client, tmp_path):
    owner, member, outsider, base = setup(client)

    def send(class_path, headers, content, **fields):
        response = client.post(
            class_path + "/messages", headers=headers, json={"content": content, **fields}
        )
        assert response.status_code == 201, response.text
        return response.json()

    post = send(base, owner, "Época 100%: guía antigua", kind="announcement")
    reply = send(base, member, "e\u0301POCA en la respuesta", parent_id=post["id"])
    other_class = client.post("/api/v1/classes", headers=owner, json={"name": "Otra aula"}).json()
    other = f"/api/v1/classes/{other_class['id']}"
    other_post = send(other, owner, "Época de otra aula")
    for number in range(100):
        send(base, owner, f"Publicación reciente {number}")

    # Fija la antigüedad y un empate real entre páginas, incluso si SQLite
    # asignó el mismo segundo a todas las publicaciones de la prueba.
    with sqlite3.connect(tmp_path / "chat.sqlite") as db:
        db.execute(
            "UPDATE class_messages SET created_at = ? WHERE id = ?",
            ("2000-01-01 09:00:00", uuid.UUID(post["id"]).hex),
        )
        db.execute(
            "UPDATE class_messages SET created_at = ? WHERE id = ?",
            ("2000-01-01 09:00:00.000000", uuid.UUID(reply["id"]).hex),
        )
    recent_ids = {message["id"] for message in client.get(base + "/messages", headers=owner).json()}
    assert post["id"] not in recent_ids
    assert reply["id"] not in recent_ids

    path = base + "/messages/search"
    for headers in (owner, member):
        first = client.get(path, headers=headers, params={"q": "ÉPOCA", "limit": 1})
        assert first.status_code == 200, first.text
        assert first.headers["Cache-Control"] == "private, no-store"
        page = first.json()
        cursor = page["next_cursor"]
        second = client.get(
            path, headers=headers,
            params={"q": "epoca", "limit": 1, "before": cursor["created_at"], "before_id": cursor["id"]},
        )
        assert second.status_code == 200, second.text
        hits = page["results"] + second.json()["results"]
        assert {hit["message"]["id"] for hit in hits} == {post["id"], reply["id"]}
        assert second.json()["next_cursor"] is None
        context = next(hit for hit in hits if hit["message"]["id"] == reply["id"])
        assert context["publication"]["id"] == post["id"]
        assert context["publication"]["content"] == post["content"]
        assert context["publication"]["pinned"]
        assert context["message"]["author_name"] == reply["author_name"]

    assert client.get(path, headers=outsider, params={"q": "epoca"}).status_code == 403
    assert client.get(path, params={"q": "epoca"}).status_code == 401
    assert client.get(other + "/messages/search", headers=member, params={"q": "epoca"}).status_code == 403
    assert [hit["message"]["id"] for hit in client.get(
        other + "/messages/search", headers=owner, params={"q": "epoca"}
    ).json()["results"]] == [other_post["id"]]
    assert client.get(path, headers=owner, params={"q": "inexistente"}).json()["results"] == []
    assert client.get(path, headers=owner, params={"q": "%"}).json()["results"][0]["message"]["id"] == post["id"]
    assert client.get(path, headers=owner, params={"q": reply["author_name"].upper()}).json()["results"][0]["message"]["id"] == reply["id"]
    assert client.get(path, headers=owner, params={"q": "epoca", "before_id": post["id"]}).status_code == 422
