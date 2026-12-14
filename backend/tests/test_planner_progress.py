"""Una sesión de estudio no es otra entrega y su progreso sobrevive al recálculo."""
from datetime import datetime, timedelta, timezone

from test_chat_flow import account
from test_peer_classwork import client


def _plan_case(client, *, minutes=180, title="Estudiar los ecosistemas", block="13:00"):
    auth, _, _ = account(client, "plansessions")
    tomorrow = datetime.now(timezone.utc).date() + timedelta(days=1)
    result = client.post("/api/v1/schedule/blocks", headers=auth, json={
        "day_of_week": tomorrow.weekday(), "start_time": "09:00", "end_time": block,
    })
    assert result.status_code == 201
    result = client.post("/api/v1/tasks", headers=auth, json={
        "title": title, "estimated_minutes": minutes,
        "due_at": (tomorrow + timedelta(days=4)).isoformat() + "T18:00:00Z",
    })
    assert result.status_code == 201
    return auth, result.json(), tomorrow


def _plan(client, auth):
    result = client.get("/api/v1/tasks/optimized", headers=auth)
    assert result.status_code == 200
    return result.json()


def _mark(client, auth, task_id):
    response = client.post(f"/api/v1/tasks/{task_id}/complete", headers=auth)
    assert response.status_code == 200
    return response.json()


def _task(client, auth, task_id):
    response = client.get(f"/api/v1/tasks/{task_id}", headers=auth)
    assert response.status_code == 200
    return response.json()


def test_stable_ids_and_progress_in_either_order(client):
    auth, parent, day = _plan_case(client)
    plan = _plan(client, auth)
    assert plan["total_scheduled_minutes"] == 180
    first, last = plan["scheduled"]
    assert first["parent_task_id"] == last["parent_task_id"] == parent["id"]
    assert _plan(client, auth)["scheduled"] == plan["scheduled"]
    assert _mark(client, auth, last["task_id"])["status"] == "completed"
    _mark(client, auth, last["task_id"])
    repeated = _plan(client, auth)
    assert repeated["scheduled"] == [first]
    assert repeated["total_scheduled_minutes"] == 90
    assert _task(client, auth, parent["id"])["status"] == "in_progress"
    assert _task(client, auth, last["task_id"])["status"] == "completed"
    _mark(client, auth, first["task_id"])
    assert _task(client, auth, parent["id"])["status"] == "completed"
    assert _plan(client, auth)["scheduled"] == []
    agenda = client.get("/api/v1/schedule/day", params={"date": day}, headers=auth).json()
    assert agenda["total_minutes"] == agenda["completed_minutes"] == 180
    assert agenda["progress_percent"] == 100


def test_last_available_slot_cannot_complete_a_whole_project(client):
    auth, parent, day = _plan_case(client, minutes=180, block="10:30")
    plan = _plan(client, auth)
    assert plan["unscheduled_task_ids"] == [parent["id"]]
    part, = plan["scheduled"]
    assert part["parent_task_id"] == parent["id"] and part["estimated_minutes"] == 90
    assert part["title"].endswith("(Parte 1/2)")
    _mark(client, auth, part["task_id"])
    # Cambia la disponibilidad. Una sesión hecha se conserva y no vuelve a ofrecerse.
    client.delete("/api/v1/schedule/blocks/" + client.get(
        "/api/v1/schedule/blocks", headers=auth,
    ).json()[0]["id"], headers=auth)
    assert _plan(client, auth)["unscheduled_task_ids"] == [parent["id"]]
    assert _task(client, auth, part["task_id"])["status"] == "completed"
    response = client.post("/api/v1/schedule/blocks", headers=auth, json={
        "day_of_week": day.weekday(), "start_time": "12:00", "end_time": "13:30",
    })
    assert response.status_code == 201
    remaining, = _plan(client, auth)["scheduled"]
    assert remaining["estimated_minutes"] == 90 and remaining["title"].endswith("(Parte 2/2)")
    assert _task(client, auth, parent["id"])["status"] == "in_progress"


def test_replan_after_delivery_undo_only_reopens_unfinished_work(client):
    auth, parent, _ = _plan_case(client)
    first, second = _plan(client, auth)["scheduled"]
    _mark(client, auth, first["task_id"])
    path = "/api/v1/tasks/" + parent["id"] + "/delivery"
    assert client.post(path, headers=auth, json={}).status_code == 200
    assert _plan(client, auth)["scheduled"] == []
    assert client.delete(path, headers=auth).status_code == 200
    assert _plan(client, auth)["scheduled"] == [second]
    assert _task(client, auth, first["task_id"])["status"] == "completed"


def test_title_and_duration_edits_reuse_only_open_sessions(client):
    auth, parent, _ = _plan_case(client, title="A" * 500)
    first, last = _plan(client, auth)["scheduled"]
    assert len(first["title"]) <= 500
    assert _task(client, auth, first["task_id"])["title"].endswith("(Parte 1/2)")
    _mark(client, auth, first["task_id"])
    response = client.patch("/api/v1/tasks/" + parent["id"], headers=auth, json={
        "title": "Trabajo revisado", "estimated_minutes": 120,
    })
    assert response.status_code == 200
    current, = _plan(client, auth)["scheduled"]
    assert current["task_id"] == last["task_id"]
    assert current["title"] == "Trabajo revisado (Parte 2/2)"
    assert current["estimated_minutes"] == 30
    assert _task(client, auth, first["task_id"])["title"] == first["title"]


def test_short_task_and_unscheduled_task_never_gain_spurious_parts(client):
    auth, parent, _ = _plan_case(client, minutes=15)
    item, = _plan(client, auth)["scheduled"]
    assert item["task_id"] == parent["id"]
    assert item["parent_task_id"] is None
    assert _plan(client, auth)["total_scheduled_minutes"] == 15
    assert len(client.get("/api/v1/tasks", headers=auth).json()) == 1


def test_two_tabs_replan_and_finish_the_same_project(client):
    from concurrent.futures import ThreadPoolExecutor

    auth, parent, _ = _plan_case(client)
    with ThreadPoolExecutor(max_workers=4) as pool:
        plans = [pool.submit(_plan, client, auth) for _ in range(4)]
        sessions = plans[0].result()["scheduled"]
        assert all(future.result()["scheduled"] == sessions for future in plans)
        marks = [pool.submit(_mark, client, auth, item["task_id"]) for item in sessions]
        another_plan = pool.submit(_plan, client, auth)
        assert all(future.result()["status"] == "completed" for future in marks)
        another_plan.result()
    assert _plan(client, auth)["scheduled"] == []
    assert _task(client, auth, parent["id"])["status"] == "completed"
    assert len(client.get("/api/v1/tasks", headers=auth).json()) == 3


def test_changing_an_estimate_does_not_complete_a_project_by_itself(client):
    auth, parent, _ = _plan_case(client)
    first, _ = _plan(client, auth)["scheduled"]
    _mark(client, auth, first["task_id"])
    path = "/api/v1/tasks/" + parent["id"]
    assert client.patch(path, headers=auth, json={"estimated_minutes": 75}).status_code == 200
    assert _plan(client, auth)["scheduled"] == []
    assert _task(client, auth, parent["id"])["status"] == "in_progress"
    assert client.patch(path, headers=auth, json={"estimated_minutes": 135}).status_code == 200
    assert _plan(client, auth)["total_scheduled_minutes"] == 45
    assert _task(client, auth, first["task_id"])["status"] == "completed"
