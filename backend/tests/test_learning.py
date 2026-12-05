import asyncio
import json
import sqlite3
import uuid
from concurrent.futures import ThreadPoolExecutor
from threading import Event

import pytest

import httpx
from test_chat_flow import account
import test_chat_flow

from app.api.v1 import learning

client = test_chat_flow.client


BASE = "/api/v1"
NOTES = """Mitocondria: produce energía celular
Ribosoma: sintetiza proteínas
Membrana: regula el intercambio de sustancias
Núcleo: contiene el ADN
"""
GENERATORS = ("/flashcards/generate", "/quizzes/generate")


def create_notebook(client, headers, content):
    response = client.post(
        BASE + "/notebooks", headers=headers, json={"title": "Biología", "content": content},
    )
    assert response.status_code == 201, response.text
    return response.json()


def test_generate_from_notes_without_ai(client, monkeypatch):
    headers, _, _ = account(client, "student")

    async def unexpected_ai(*args, **kwargs):
        pytest.fail("El repaso determinista no debe realizar solicitudes HTTP")

    monkeypatch.setattr(httpx.AsyncClient, "send", unexpected_ai)

    notebook = create_notebook(client, headers, NOTES)
    payload = {"notebook_id": notebook["id"]}
    responses = [client.post(BASE + path, headers=headers, json=payload) for path in GENERATORS]
    assert [response.status_code for response in responses] == [201, 201]
    cards, quiz = [response.json() for response in responses]
    expected = dict(line.split(": ", 1) for line in NOTES.splitlines())
    assert cards["created"] == quiz["total"] == len(expected)
    assert cards["source"] == quiz["source"] == "heuristic"
    assert {card["front"]: card["back"] for card in cards["flashcards"]} == expected
    assert all(card["notebook_id"] == notebook["id"] for card in cards["flashcards"])
    assert quiz["notebook_id"] == notebook["id"]
    for concept, question in zip(expected, quiz["questions"], strict=True):
        assert concept in question["question"]
        assert question["options"][question["answer"]] == expected[concept]
        assert set(question["options"]) == set(expected.values())

    submitted = client.post(
        f"{BASE}/quizzes/{quiz['id']}/submit", headers=headers,
        json={"answers": [question["answer"] for question in quiz["questions"]]},
    )
    assert submitted.status_code == 200 and submitted.json()["score"] == quiz["total"]


@pytest.mark.parametrize("content", ["", "Breve", "# Encabezado sin apuntes", "::::::::::::::::::::::::::::::"])
def test_insufficient_notes_create_no_material(client, content):
    headers, _, _ = account(client, "student")
    notebook = create_notebook(client, headers, content)
    for path in GENERATORS:
        response = client.post(BASE + path, headers=headers, json={"notebook_id": notebook["id"]})
        assert response.status_code == 400
        assert "No hay suficientes apuntes" in response.json()["detail"]
    assert client.get(BASE + "/flashcards", headers=headers).json() == []
    assert client.get(BASE + "/quizzes", headers=headers).json() == []


def test_exam_requires_four_distinct_answers(client):
    headers, _, _ = account(client, "student")
    notebook = create_notebook(client, headers, NOTES.split("Núcleo:")[0] + "Cloroplasto: Produce energía celular")
    response = client.post(BASE + "/quizzes/generate", headers=headers, json={"notebook_id": notebook["id"]})
    assert response.status_code == 400
    assert "cuatro conceptos con respuestas distintas" in response.json()["detail"]


def test_generation_preserves_material_progress_and_user_isolation(client, tmp_path):
    owner, _, _ = account(client, "owner")
    other, _, _ = account(client, "other")
    notebook = create_notebook(client, owner, NOTES)
    payload = {"notebook_id": notebook["id"]}
    for path in GENERATORS:
        assert client.post(BASE + path, headers=other, json=payload).status_code == 404
        assert client.post(BASE + path, headers=owner, json={"notebook_id": "invalid"}).status_code == 422

    manual = client.post(
        BASE + "/flashcards", headers=owner, json={**payload, "front": "Pregunta", "back": "Respuesta"},
    )
    assert manual.status_code == 201
    assert manual.json()["source"] == "manual"
    existing_card = client.post(
        BASE + "/flashcards", headers=owner, json={**payload, "front": "Tarjeta anterior", "back": "Respuesta anterior"},
    ).json()
    card_id = existing_card["id"]
    reviewed = client.post(f"{BASE}/flashcards/{card_id}/review", headers=owner, json={"quality": 5})
    assert reviewed.status_code == 200
    assert reviewed.json()["card"]["repetitions"] == 1

    quiz_id = uuid.uuid4()
    with sqlite3.connect(tmp_path / "chat.sqlite") as db:
        db.execute("UPDATE flashcards SET source = 'ai' WHERE id = ?", (uuid.UUID(card_id).hex,))
        db.execute(
            """INSERT INTO quizzes
               (id, user_id, notebook_id, title, source, questions, total, created_at, updated_at)
               SELECT ?, user_id, notebook_id, 'Examen anterior', 'ai', ?, 1, created_at, updated_at
               FROM flashcards WHERE id = ?""",
            (quiz_id.hex, json.dumps([{"question": "Pregunta anterior", "options": ["Sí", "No"], "answer": 0}]),
             uuid.UUID(card_id).hex),
        )
    quiz_path = f"{BASE}/quizzes/{quiz_id}"
    submitted = client.post(quiz_path + "/submit", headers=owner, json={"answers": [0]})
    assert submitted.status_code == 200 and submitted.json()["score"] == 1

    for path in GENERATORS:
        assert client.post(BASE + path, headers=owner, json=payload).status_code == 201

    cards = {card["id"]: card for card in client.get(BASE + "/flashcards", headers=owner).json()}
    assert cards[manual.json()["id"]] == manual.json()
    assert cards[card_id] == {**reviewed.json()["card"], "source": "ai"}
    assert client.get(quiz_path, headers=owner).json() == submitted.json()["quiz"]
    for quiz in client.get(BASE + "/quizzes", headers=owner).json():
        assert client.put(f"{BASE}/quizzes/{quiz['id']}", headers=owner, json=manual_quiz()).status_code == 409
    # El contrato histórico sigue admitiendo correcciones sucesivas.
    assert client.post(quiz_path + "/submit", headers=owner, json={"answers": [1]}).json()["score"] == 0
    assert client.get(BASE + "/flashcards/stats", headers=owner).json() == {"total": 6, "due": 5}
    assert client.get(BASE + "/flashcards", headers=other).json() == []
    assert client.get(BASE + "/quizzes", headers=other).json() == []
    assert client.post(f"{BASE}/flashcards/{card_id}/review", headers=other, json={"quality": 5}).status_code == 404
    assert client.get(quiz_path, headers=other).status_code == 404
    assert client.post(quiz_path + "/submit", headers=other, json={"answers": [0]}).status_code == 404
    assert client.get(f"{BASE}/notebooks/{notebook['id']}", headers=owner).json() == notebook


def manual_quiz(**changes):
    return {
        "title": " Repaso de geografía ",
        "questions": [
            {"question": " Capital de España ", "options": [" Sevilla ", " Madrid "], "answer": 1},
            {
                "question": " Capital de Portugal ",
                "options": [" Lisboa ", " Oporto "],
                "answer": 0,
                "explanation": " Lisboa es la capital. ",
            },
        ],
        **changes,
    }


def test_manual_quiz_lifecycle_and_permissions(client):
    owner, _, _ = account(client, "owner")
    other, _, _ = account(client, "other")
    notebook = create_notebook(client, owner, NOTES)
    quizzes = BASE + "/quizzes"
    payload = manual_quiz(notebook_id=notebook["id"])
    assert client.post(quizzes, json=payload).status_code == 401
    assert client.post(quizzes, headers=other, json=payload).status_code == 404

    response = client.post(quizzes, headers=owner, json=payload)
    assert response.status_code == 201, response.text
    original = response.json()
    path = f"{quizzes}/{original['id']}"
    assert original["source"] == "manual"
    assert original["notebook_id"] == notebook["id"]
    assert original["title"] == payload["title"].strip()
    assert original["questions"][0] == {
        "question": "Capital de España", "options": ["Sevilla", "Madrid"], "answer": 1,
        "explanation": None,
    }
    assert original["score"] is None and original["total"] == 2

    assert client.put(path, headers=other, json=manual_quiz()).status_code == 404
    assert client.get(path, headers=other).status_code == 404
    foreign_notebook = create_notebook(client, other, NOTES)
    assert client.put(path, headers=owner, json=manual_quiz(notebook_id=foreign_notebook["id"])).status_code == 404
    assert client.get(path, headers=owner).json() == original

    edited = manual_quiz(title="Capitales", questions=payload["questions"][::-1])
    response = client.put(path, headers=owner, json=edited)
    assert response.status_code == 200, response.text
    updated = response.json()
    assert updated["notebook_id"] is None
    assert updated["created_at"] == original["created_at"]
    assert updated["questions"] == original["questions"][::-1]
    assert client.get(quizzes, headers=owner).json() == [updated]

    submit = path + "/submit"
    for extra in ({}, {"expected_questions": None}, {"expected_questions": original["questions"]}):
        rejected = client.post(submit, headers=owner, json={"answers": [1, 0], **extra})
        assert rejected.status_code == 409, rejected.text
        assert "Vuelve a abrir el examen" in rejected.json()["detail"]
        assert client.get(path, headers=owner).json() == updated

    snapshot = {"expected_questions": updated["questions"]}
    for invalid in ([], [0], [0, -1], [0, 3], [0, 1, 0]):
        assert client.post(submit, headers=owner, json={"answers": invalid, **snapshot}).status_code == 422
    assert client.get(path, headers=owner).json() == updated
    assert client.post(submit, headers=other, json={"answers": [0, 1]}).status_code == 404
    response = client.post(submit, headers=owner, json={"answers": [0, 0], **snapshot})
    assert response.status_code == 200, response.text
    graded = response.json()
    assert graded["score"] == 1 and graded["total"] == 2 and graded["details"] == [True, False]
    assert graded["quiz"]["completed_at"]
    assert client.put(path, headers=owner, json=edited).status_code == 409
    assert client.post(submit, headers=owner, json={"answers": [0, 1]}).status_code == 409
    assert client.get(path, headers=owner).json() == graded["quiz"]
    assert client.delete(path, headers=owner).status_code == 204


@pytest.mark.parametrize("changes", [
    {"title": " \t\n "},
    {"title": "a" * 301},
    {"questions": []},
    {"questions": [manual_quiz()["questions"][0]] * 51},
    {"questions": [{"question": " ", "options": ["a", "b"], "answer": 0}]},
    {"questions": [{"question": "q" * 2001, "options": ["a", "b"], "answer": 0}]},
    {"questions": [{"question": "q", "options": ["a"], "answer": 0}]},
    {"questions": [{"question": "q", "options": ["a", "b", "c", "d", "e"], "answer": 0}]},
    {"questions": [{"question": "q", "options": ["a", "\t"], "answer": 0}]},
    {"questions": [{"question": "q", "options": ["a", "b" * 501], "answer": 0}]},
    {"questions": [{"question": "q", "options": [" Río   Azul ", "ＲÍＯ azul"], "answer": 0}]},
    {"questions": [{"question": "q", "options": ["a", "b"], "answer": -1}]},
    {"questions": [{"question": "q", "options": ["a", "b"], "answer": 2}]},
    {"questions": [{"question": "q", "options": ["a", "b"], "answer": True}]},
    {"questions": [{"question": "q", "options": ["a", "b"], "answer": 0, "explanation": "a" * 4001}]},
    {"source": "heuristic"},
])
def test_manual_quiz_validation(client, changes):
    headers, _, _ = account(client, "student")
    quizzes = BASE + "/quizzes"
    original = client.post(quizzes, headers=headers, json=manual_quiz()).json()
    path = f"{quizzes}/{original['id']}"
    payload = manual_quiz(**changes)
    assert client.post(quizzes, headers=headers, json=payload).status_code == 422
    assert client.put(path, headers=headers, json=payload).status_code == 422
    assert client.get(quizzes, headers=headers).json() == [original]


@pytest.mark.parametrize("submit_first", [False, True])
def test_manual_edit_and_submission_cannot_commit_against_stale_questions(client, monkeypatch, submit_first):
    headers, _, _ = account(client, "student")
    original = client.post(BASE + "/quizzes", headers=headers, json=manual_quiz()).json()
    path = f"{BASE}/quizzes/{original['id']}"
    edited = manual_quiz(title="Reordenado", questions=original["questions"][::-1])
    answers = {"answers": [1, 0], "expected_questions": original["questions"]}

    paused, resume = Event(), Event()
    write = learning._write_pending_manual_quiz

    async def hold_one_write(quiz, db, **values):
        if ("score" in values) != submit_first:
            paused.set()
            assert await asyncio.to_thread(resume.wait, 10), "La otra solicitud no terminó"
        return await write(quiz, db, **values)

    monkeypatch.setattr(learning, "_write_pending_manual_quiz", hold_one_write)

    def edit():
        return client.put(path, headers=headers, json=edited)

    def submit():
        return client.post(path + "/submit", headers=headers, json=answers)

    with ThreadPoolExecutor(max_workers=1) as pool:
        losing_request = pool.submit(edit if submit_first else submit)
        try:
            assert paused.wait(10), "La solicitud no llegó a la escritura"
            winner = (submit if submit_first else edit)()
            assert winner.status_code == 200, winner.text
        finally:
            resume.set()
        assert losing_request.result(timeout=10).status_code == 409

    persisted = client.get(path, headers=headers).json()
    if submit_first:
        assert persisted == winner.json()["quiz"]
        assert persisted["questions"] == original["questions"] and persisted["score"] == 2
    else:
        assert persisted == winner.json()
        assert persisted["questions"] == edited["questions"] and persisted["score"] is None
