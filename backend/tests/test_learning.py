import json
import sqlite3
import uuid

import pytest

from app.db.session import get_db
from app.models.user import User

from app.core.config import settings
from app.services import ai_gateway, ai_generate
from test_chat_flow import account
import test_chat_flow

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


@pytest.mark.parametrize("provider", [None, "gemini"])
def test_generate_from_notes_without_ai(client, monkeypatch, provider):
    monkeypatch.setattr(settings, "ai_api_key", "")
    monkeypatch.setattr(settings, "ai_enabled", provider is not None)
    headers, student, _ = account(client, "student")
    if provider:
        async def seed_legacy_profile():
            async for db in client.app.dependency_overrides[get_db]():
                user = await db.get(User, uuid.UUID(student["id"]))
                user.ai_provider = provider
                await db.commit()

        client.portal.call(seed_legacy_profile)

    async def unexpected_ai(*args, **kwargs):
        pytest.fail("Repaso no debe cargar perfiles ni llamar a la IA")

    monkeypatch.setattr(ai_generate, "generate_json", unexpected_ai)
    monkeypatch.setattr(ai_gateway, "load_profile", unexpected_ai)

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
    assert client.get(BASE + "/flashcards/stats", headers=owner).json() == {"total": 6, "due": 5}
    assert client.get(BASE + "/flashcards", headers=other).json() == []
    assert client.get(BASE + "/quizzes", headers=other).json() == []
    assert client.post(f"{BASE}/flashcards/{card_id}/review", headers=other, json={"quality": 5}).status_code == 404
    assert client.get(quiz_path, headers=other).status_code == 404
    assert client.post(quiz_path + "/submit", headers=other, json={"answers": [0]}).status_code == 404
    assert client.get(f"{BASE}/notebooks/{notebook['id']}", headers=owner).json() == notebook
