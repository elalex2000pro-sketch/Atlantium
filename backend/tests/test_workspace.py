import test_peer_classwork
from test_chat_flow import account

client = test_peer_classwork.client

ROOT = "/api/v1/workspace"


def test_workspace(client):
    a, _, _ = account(client, "workspace")
    b, _, _ = account(client, "other")
    for kind, path in [("note", "notebooks"), ("office", "office/documents"), ("task", "tasks")]:
        base = "/api/v1/" + path
        item = client.post(base, headers=a, json={"title": "Trabajo"}).json()
        ident = item["id"]
        live = base + "/" + ident
        action = ROOT + "/" + kind + "/" + ident

        def change(op, headers=a, action=action):
            return client.post(action, headers=headers, json={"action": op, "folder": "Clase"})

        for op in ["favorite", "move", "open", "trash", "restore", "purge"]:
            assert change(op, b).status_code == 404
        for op in ["favorite", "move", "open"]:
            assert change(op).is_success
        assert change("purge").status_code == 409
        assert client.delete(live, headers=a).status_code == 204
        assert client.get(live, headers=a).status_code == 404
        assert not client.get(base, headers=a).json()
        assert not client.get(ROOT, headers=b).json()
        (entry,) = client.get(ROOT, headers=a).json()
        assert (
            entry["deleted"]
            and entry["favorite"]
            and entry["folder"] == "Clase"
            and entry["opened"]
        )
        assert change("restore").is_success
        assert client.get(live, headers=a).json()["title"] == "Trabajo"
        if kind == "office":
            assert client.get(live + "/versions", headers=a).json()
        assert change("trash").is_success and change("purge").is_success
        assert not client.get(ROOT, headers=a).json()


def test_recover_file(client):
    a, _, _ = account(client, "workspacefile")
    b, _, _ = account(client, "outsidefile")
    files = "/api/v1/files"
    response = client.post(files, headers=a, files={"file": ("nota.txt", b"texto", "text/plain")})
    assert response.is_success, response.text
    ident = response.json()["id"]
    url = ROOT + "/file/" + ident
    download = files + "/" + ident + "/download"
    assert client.post(url, headers=a, json={"action": "trash"}).is_success
    assert client.get(download, headers=a).status_code == 404
    assert client.get(files, headers=a).json() == []
    assert client.post(url, headers=b, json={"action": "restore"}).status_code == 404
    assert client.post(url, headers=a, json={"action": "restore"}).is_success
    assert client.get(download, headers=a).content == b"texto"
    assert client.post(url, headers=a, json={"action": "trash"}).is_success
    assert client.post(url, headers=a, json={"action": "purge"}).is_success
    assert client.get(download, headers=a).status_code == 404


def test_mixed_batch(client):
    a, _, _ = account(client, "mixedbatch")
    b, _, _ = account(client, "mixedother")
    ids = [
        client.post("/api/v1/notebooks", headers=h, json={"title": "Lote"}).json()["id"]
        for h in [a, b, a]
    ]
    response = client.post(
        ROOT + "/batch",
        headers=a,
        json={"items": [{"kind": "note", "id": i, "action": "trash"} for i in ids]},
    )
    assert [r["ok"] for r in response.json()] == [True, False, True]
    assert len(client.get("/api/v1/notebooks", headers=b).json()) == 1
    assert not client.get("/api/v1/notebooks", headers=a).json()


def test_shared_favorite_revoked(client):
    from test_peer_classwork import setup

    owner, peer, outsider, base = setup(client)
    ident = client.post("/api/v1/notebooks", headers=owner, json={"title": "Apunte común"}).json()[
        "id"
    ]
    url = "/api/v1/notebooks/" + ident + "/share"
    assert client.put(
        url, headers=owner, json={"class_id": base.split("/")[-1], "permission": "read"}
    ).is_success
    action = ROOT + "/note/" + ident
    assert client.post(action, headers=peer, json={"action": "favorite"}).is_success
    assert client.get(ROOT, headers=peer).json()[0]["favorite"]
    assert client.post(action, headers=peer, json={"action": "trash"}).status_code == 404
    assert client.get(ROOT, headers=outsider).json() == []
    assert client.delete(url, headers=owner).is_success
    assert client.get(ROOT, headers=peer).json() == []
    assert client.post(action, headers=peer, json={"action": "favorite"}).status_code == 404
