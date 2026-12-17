from test_peer_classwork import client, setup  # noqa: F401


def upload(c, headers, cid=None):
    data = b"%PDF-1.4-test"
    root = "/api/v1/files/uploads"
    session = c.post(
        root,
        headers=headers,
        json={
            "filename": "apuntes.pdf",
            "size_bytes": len(data),
            "content_type": "application/pdf",
            "class_id": cid,
        },
    )
    assert session.status_code == 201, session.text
    path = root + "/" + session.json()["id"]
    assert (
        c.put(
            path + "/chunk?index=0",
            headers={**headers, "Content-Type": "application/octet-stream"},
            content=data,
        ).status_code
        == 200
    )
    doc = c.post(path + "/complete", headers=headers)
    assert doc.status_code == 201, doc.text
    return "/api/v1/files/" + doc.json()["id"]


def test_individual_permissions_and_expulsion(client):  # noqa: F811
    c = client
    owner, peer, outsider, base = setup(c)
    info = c.get(base, headers=peer).json()
    assert all("email" not in m for m in info["members"])
    uid = next(m["user_id"] for m in info["members"] if m["role"] == "member")
    target = base + "/members/" + uid
    admin = base + "/members/" + info["owner_id"]

    def change(permission, enabled=True, actor=owner, member=target):
        return c.patch(
            member + "/permissions",
            headers=actor,
            json={"permission": permission, "enabled": enabled},
        ).status_code

    for actor in (peer, outsider):
        assert change("events", actor=actor) == 403
        assert c.delete(target, headers=actor).status_code == 403
    for actor in (peer, owner):
        assert change("events", actor=actor, member=admin) == 403
        assert c.delete(admin, headers=actor).status_code == 403
    assert change("owner") == 422
    other = c.post("/api/v1/classes", headers=owner, json={"name": "B"}).json()
    second = "/api/v1/classes/" + other["id"]
    assert change("events", member=second + "/members/" + uid) == 404
    assert c.post("/api/v1/classes/join", headers=peer, json={"code": other["code"]}).is_success
    when = "2030-01-01T10:00:00Z"

    def event_url(room):
        event = c.post(room + "/events", headers=owner, json={"title": "A", "start_at": when})
        return room + "/events/" + event.json()["id"]

    event, foreign = event_url(base), event_url(second)
    edit = {"title": "B"}
    assert c.patch(event, headers=peer, json=edit).status_code == 403
    assert change("events") == 200
    assert c.patch(event, headers=peer, json=edit).is_success
    assert c.patch(foreign, headers=peer, json=edit).status_code == 403
    assert c.delete(event, headers=peer).status_code == 403
    assert change("events", False) == 200
    assert c.patch(event, headers=peer, json=edit).status_code == 403

    task = c.post(base + "/assignments", headers=owner, json={"title": "Original"}).json()
    path = base + "/assignments/" + task["id"]
    assert c.put(
        path + "/work", headers=owner, json={"state": "pending", "note": "privada"}
    ).is_success
    assert change("deadlines") == 200
    assert c.patch(path, headers=peer, json={**edit, "due_at": when}).status_code == 403
    result = c.patch(path, headers=peer, json={"due_at": when}).json()
    assert result["title"] == "Original" and not result["works"]
    stored = c.get(base + "/assignments", headers=peer).json()[0]["due_at"]
    assert stored.startswith("2030-01-01T10:00:00")
    assert change("assignments") == 200
    assert change("deadlines", False) == 200
    assert c.patch(path, headers=peer, json={"due_at": None}).status_code == 403
    assert c.patch(path, headers=peer, json=edit).json()["due_at"] == stored
    assert c.delete(path, headers=peer).status_code == 403

    shared = upload(c, owner, info["id"])
    private = upload(c, owner)
    own = upload(c, peer, info["id"])
    assert c.delete(shared, headers=peer).status_code == 403
    assert change("documents") == 200
    assert c.delete(private, headers=peer).status_code == 404
    assert c.delete(shared, headers=peer).status_code == 204
    members = c.get(base, headers=peer).json()["members"]
    assert next(m for m in members if m["user_id"] == uid)["permissions"] == [
        "assignments",
        "documents",
    ]
    removed = c.delete(target, headers=owner).json()
    assert removed["member_count"] == 1 and removed["code"] != info["code"]
    assert c.get(base, headers=peer).status_code == 403
    assert c.patch(path, headers=peer, json=edit).status_code == 403
    assert c.get(own + "/download", headers=peer).status_code == 404
    assert c.get(second, headers=peer).is_success
    assert (
        c.post("/api/v1/classes/join", headers=peer, json={"code": info["code"]}).status_code == 404
    )
    assert c.post("/api/v1/classes/join", headers=peer, json={"code": removed["code"]}).is_success
    assert c.patch(path, headers=peer, json=edit).status_code == 403


def test_migration_existing_members_start_without_grants():
    from pathlib import Path
    from runpy import run_path

    import sqlalchemy as sa

    from alembic.migration import MigrationContext
    from alembic.operations import Operations

    migration = run_path(
        str(Path(__file__).parents[1] / "alembic/versions/0040_class_permissions.py")
    )
    with sa.create_engine("sqlite://").begin() as connection:
        connection.exec_driver_sql("CREATE TABLE class_memberships (role TEXT)")
        connection.exec_driver_sql("INSERT INTO class_memberships VALUES ('owner'), ('member')")
        with Operations.context(MigrationContext.configure(connection)):
            migration["upgrade"]()
        assert connection.exec_driver_sql(
            "SELECT role, permissions FROM class_memberships ORDER BY role"
        ).all() == [("member", "[]"), ("owner", "[]")]
