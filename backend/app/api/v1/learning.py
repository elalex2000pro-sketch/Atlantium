"""Tarjetas con repaso espaciado y exámenes a partir de apuntes."""
from __future__ import annotations

import json
import uuid
from datetime import timedelta

from fastapi import APIRouter, HTTPException, Query, status
from sqlalchemy import func, select, update

from app.api.deps import CurrentUser, DbSession
from app.db.base import utcnow
from app.models.flashcard import Flashcard
from app.models.notebook import Notebook
from app.models.quiz import Quiz
from app.schemas.learning import (
    FlashcardBulkCreate,
    FlashcardCreate,
    FlashcardRead,
    FlashcardReview,
    FlashcardReviewResult,
    FlashcardsGenerated,
    FlashcardUpdate,
    GenerateFromNotebook,
    ManualQuizWrite,
    QuizQuestion,
    QuizRead,
    QuizResult,
    QuizSubmit,
)

router = APIRouter(tags=["learning"])


# ---------------------------------------------------------------------------
# Flashcards
# ---------------------------------------------------------------------------
@router.get("/flashcards", response_model=list[FlashcardRead])
async def list_flashcards(
    current_user: CurrentUser,
    db: DbSession,
    notebook_id: uuid.UUID | None = None,
    due_only: bool = Query(default=False),
) -> list[Flashcard]:
    stmt = select(Flashcard).where(Flashcard.user_id == current_user.id)
    if notebook_id is not None:
        stmt = stmt.where(Flashcard.notebook_id == notebook_id)
    if due_only:
        stmt = stmt.where(Flashcard.due_at <= utcnow())
    stmt = stmt.order_by(Flashcard.due_at.asc(), Flashcard.created_at.asc())
    result = await db.execute(stmt)
    return list(result.scalars().all())


@router.post("/flashcards", response_model=FlashcardRead, status_code=status.HTTP_201_CREATED)
async def create_flashcard(
    payload: FlashcardCreate, current_user: CurrentUser, db: DbSession
) -> Flashcard:
    if payload.notebook_id is not None:
        await _get_owned_notebook(payload.notebook_id, current_user.id, db)
    card = Flashcard(
        user_id=current_user.id,
        notebook_id=payload.notebook_id,
        front=payload.front.strip(),
        back=payload.back.strip(),
        source="manual",
    )
    db.add(card)
    await db.commit()
    await db.refresh(card)
    return card


@router.post(
    "/flashcards/bulk",
    response_model=FlashcardsGenerated,
    status_code=status.HTTP_201_CREATED,
)
async def create_flashcards_bulk(
    payload: FlashcardBulkCreate, current_user: CurrentUser, db: DbSession
) -> FlashcardsGenerated:
    notebook_ids = {item.notebook_id for item in payload.flashcards if item.notebook_id is not None}
    if notebook_ids:
        owned_ids = await db.scalars(
            select(Notebook.id).where(Notebook.id.in_(notebook_ids), Notebook.user_id == current_user.id)
        )
        if set(owned_ids) != notebook_ids:
            raise HTTPException(status_code=404, detail="Cuaderno no encontrado.")

    cards = [
        Flashcard(
            user_id=current_user.id,
            notebook_id=item.notebook_id,
            front=item.front,
            back=item.back,
            source="manual",
        )
        for item in payload.flashcards
    ]
    db.add_all(cards)
    await db.flush()
    # Lee los valores persistidos en una sola consulta y conserva el orden del lote.
    persisted = await db.scalars(
        select(Flashcard)
        .where(Flashcard.id.in_([card.id for card in cards]))
        .execution_options(populate_existing=True)
    )
    by_id = {card.id: card for card in persisted}
    result = FlashcardsGenerated(
        created=len(cards), source="manual", flashcards=[by_id[card.id] for card in cards]
    )
    await db.commit()
    return result


@router.patch("/flashcards/{card_id}", response_model=FlashcardRead)
async def update_flashcard(
    card_id: uuid.UUID,
    payload: FlashcardUpdate,
    current_user: CurrentUser,
    db: DbSession,
) -> Flashcard:
    card = await _get_owned_card(card_id, current_user.id, db)
    data = payload.model_dump(exclude_unset=True)
    for key, value in data.items():
        setattr(card, key, value)
    await db.commit()
    await db.refresh(card)
    return card


@router.delete("/flashcards/{card_id}", status_code=status.HTTP_204_NO_CONTENT, response_model=None)
async def delete_flashcard(card_id: uuid.UUID, current_user: CurrentUser, db: DbSession) -> None:
    card = await _get_owned_card(card_id, current_user.id, db)
    await db.delete(card)
    await db.commit()


@router.post(
    "/flashcards/generate",
    response_model=FlashcardsGenerated,
    status_code=status.HTTP_201_CREATED,
)
async def generate_flashcards(
    payload: GenerateFromNotebook, current_user: CurrentUser, db: DbSession
) -> FlashcardsGenerated:
    notebook = await _get_owned_notebook(payload.notebook_id, current_user.id, db)
    content = (notebook.content or "").strip()
    pairs = _heuristic_pairs(content)
    if not pairs:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No hay suficientes apuntes para crear tarjetas. Añade conceptos con sus definiciones o listas con un encabezado.",
        )

    cards: list[Flashcard] = []
    for front, back in pairs:
        card = Flashcard(
            user_id=current_user.id,
            notebook_id=notebook.id,
            front=front,
            back=back,
            source="heuristic",
        )
        db.add(card)
        cards.append(card)
    await db.commit()
    for card in cards:
        await db.refresh(card)
    return FlashcardsGenerated(created=len(cards), source="heuristic", flashcards=cards)


@router.post("/flashcards/{card_id}/review", response_model=FlashcardReviewResult)
async def review_flashcard(
    card_id: uuid.UUID,
    payload: FlashcardReview,
    current_user: CurrentUser,
    db: DbSession,
) -> FlashcardReviewResult:
    card = await _get_owned_card(card_id, current_user.id, db)
    quality = payload.quality

    # SM-2 simplificado: calidad < 3 reinicia el intervalo.
    if quality < 3:
        card.repetitions = 0
        card.interval_days = 1
    else:
        if card.repetitions == 0:
            card.interval_days = 1
        elif card.repetitions == 1:
            card.interval_days = 6
        else:
            card.interval_days = max(1, round(card.interval_days * card.ease))
        card.repetitions += 1

    card.ease = max(
        1.3, card.ease + (0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02))
    )
    card.due_at = utcnow() + timedelta(days=card.interval_days)
    await db.commit()
    await db.refresh(card)
    return FlashcardReviewResult(
        card=FlashcardRead.model_validate(card),
        next_due=card.due_at,
        interval_days=card.interval_days,
    )


@router.get("/flashcards/stats")
async def flashcard_stats(current_user: CurrentUser, db: DbSession) -> dict[str, int]:
    now = utcnow()
    total = await db.scalar(
        select(func.count()).select_from(Flashcard).where(Flashcard.user_id == current_user.id)
    )
    due = await db.scalar(
        select(func.count())
        .select_from(Flashcard)
        .where(Flashcard.user_id == current_user.id, Flashcard.due_at <= now)
    )
    return {"total": int(total or 0), "due": int(due or 0)}


# ---------------------------------------------------------------------------
# Examenes (quizzes)
# ---------------------------------------------------------------------------
@router.post("/quizzes/generate", response_model=QuizRead, status_code=status.HTTP_201_CREATED)
async def generate_quiz(
    payload: GenerateFromNotebook, current_user: CurrentUser, db: DbSession
) -> QuizRead:
    notebook = await _get_owned_notebook(payload.notebook_id, current_user.id, db)
    content = (notebook.content or "").strip()
    questions = _heuristic_questions(content)
    if not questions:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No hay suficientes apuntes para crear un examen. Añade al menos cuatro conceptos con respuestas distintas.",
        )

    quiz = Quiz(
        user_id=current_user.id,
        notebook_id=notebook.id,
        title=f"Examen: {notebook.title}"[:300],
        questions=json.dumps(questions, ensure_ascii=False),
        source="heuristic",
        total=len(questions),
    )
    db.add(quiz)
    await db.commit()
    await db.refresh(quiz)
    return _quiz_read(quiz)


@router.post("/quizzes", response_model=QuizRead, status_code=status.HTTP_201_CREATED)
async def create_manual_quiz(
    payload: ManualQuizWrite, current_user: CurrentUser, db: DbSession
) -> QuizRead:
    if payload.notebook_id is not None:
        await _get_owned_notebook(payload.notebook_id, current_user.id, db)
    quiz = Quiz(user_id=current_user.id, source="manual", **_manual_quiz_values(payload))
    db.add(quiz)
    await db.commit()
    await db.refresh(quiz)
    return _quiz_read(quiz)


@router.put("/quizzes/{quiz_id}", response_model=QuizRead)
async def update_manual_quiz(
    quiz_id: uuid.UUID, payload: ManualQuizWrite, current_user: CurrentUser, db: DbSession
) -> QuizRead:
    quiz = await _get_owned_quiz(quiz_id, current_user.id, db)
    if quiz.source != "manual":
        raise HTTPException(status_code=409, detail="Solo se pueden editar exámenes manuales.")
    if quiz.completed_at is not None:
        raise HTTPException(status_code=409, detail="Este examen ya se ha completado.")
    if payload.notebook_id is not None:
        await _get_owned_notebook(payload.notebook_id, current_user.id, db)
    return _quiz_read(await _write_pending_manual_quiz(quiz, db, **_manual_quiz_values(payload)))


@router.get("/quizzes", response_model=list[QuizRead])
async def list_quizzes(current_user: CurrentUser, db: DbSession) -> list[QuizRead]:
    result = await db.execute(
        select(Quiz).where(Quiz.user_id == current_user.id).order_by(Quiz.created_at.desc())
    )
    return [_quiz_read(quiz) for quiz in result.scalars().all()]


@router.get("/quizzes/{quiz_id}", response_model=QuizRead)
async def get_quiz(quiz_id: uuid.UUID, current_user: CurrentUser, db: DbSession) -> QuizRead:
    return _quiz_read(await _get_owned_quiz(quiz_id, current_user.id, db))


@router.post("/quizzes/{quiz_id}/submit", response_model=QuizResult)
async def submit_quiz(
    quiz_id: uuid.UUID,
    payload: QuizSubmit,
    current_user: CurrentUser,
    db: DbSession,
) -> QuizResult:
    quiz = await _get_owned_quiz(quiz_id, current_user.id, db)
    questions = json.loads(quiz.questions)
    if quiz.source == "manual":
        if quiz.completed_at is not None:
            raise HTTPException(status_code=409, detail="Este examen ya se ha completado.")
        if payload.expected_questions is None:
            raise HTTPException(
                status_code=409, detail="Falta la versión de las preguntas. Vuelve a abrir el examen.",
            )
        if payload.expected_questions != [QuizQuestion.model_validate(item) for item in questions]:
            raise HTTPException(
                status_code=409, detail="Las preguntas han cambiado. Vuelve a abrir el examen.",
            )
        if len(payload.answers) != len(questions) or any(
            not 0 <= answer < len(question["options"])
            for answer, question in zip(payload.answers, questions)
        ):
            raise HTTPException(status_code=422, detail="Selecciona una opción válida en cada pregunta.")
    details = [
        index < len(payload.answers) and payload.answers[index] == question.get("answer")
        for index, question in enumerate(questions)
    ]
    score = sum(1 for ok in details if ok)
    if quiz.source == "manual":
        quiz = await _write_pending_manual_quiz(
            quiz, db, score=score, total=len(questions), completed_at=utcnow(),
        )
    else:
        quiz.score = score
        quiz.total = len(questions)
        quiz.completed_at = utcnow()
        await db.commit()
        await db.refresh(quiz)
    return QuizResult(
        quiz=_quiz_read(quiz), score=score, total=quiz.total, details=details
    )


@router.delete("/quizzes/{quiz_id}", status_code=status.HTTP_204_NO_CONTENT, response_model=None)
async def delete_quiz(quiz_id: uuid.UUID, current_user: CurrentUser, db: DbSession) -> None:
    quiz = await _get_owned_quiz(quiz_id, current_user.id, db)
    await db.delete(quiz)
    await db.commit()


# ---------------------------------------------------------------------------
# Utilidades
# ---------------------------------------------------------------------------
def _manual_quiz_values(payload: ManualQuizWrite) -> dict:
    return {
        "title": payload.title,
        "notebook_id": payload.notebook_id,
        "questions": json.dumps(
            [question.model_dump() for question in payload.questions], ensure_ascii=False,
        ),
        "total": len(payload.questions),
    }


async def _write_pending_manual_quiz(quiz: Quiz, db: DbSession, **values) -> Quiz:
    # La condición se evalúa al escribir, incluso si otra transacción modificó
    # la fila después de leerla. Así la nota siempre corresponde a las preguntas.
    result = await db.execute(
        update(Quiz)
        .where(
            Quiz.id == quiz.id,
            Quiz.user_id == quiz.user_id,
            Quiz.source == "manual",
            Quiz.completed_at.is_(None),
            Quiz.questions == quiz.questions,
        )
        .values(**values)
        .returning(Quiz)
        .execution_options(populate_existing=True)
    )
    saved = result.scalar_one_or_none()
    if saved is None:
        raise HTTPException(
            status_code=409, detail="El examen se ha editado o completado. Vuelve a abrirlo.",
        )
    await db.commit()
    return saved


def _quiz_read(quiz: Quiz) -> QuizRead:
    questions = [QuizQuestion(**item) for item in json.loads(quiz.questions)]
    return QuizRead(
        id=quiz.id,
        notebook_id=quiz.notebook_id,
        title=quiz.title,
        source=quiz.source,
        questions=questions,
        score=quiz.score,
        total=quiz.total,
        completed_at=quiz.completed_at,
        created_at=quiz.created_at,
    )


def _heuristic_pairs(content: str) -> list[tuple[str, str]]:
    """Extrae tarjetas de encabezados con viñetas o líneas «concepto: definición»."""
    if len(content) < 20:
        return []

    pairs: list[tuple[str, str]] = []
    heading: str | None = None
    bullets: list[str] = []

    def add_pair(front: str, back: str) -> None:
        if any(char.isalnum() for char in front) and any(char.isalnum() for char in back):
            pairs.append((front, back))

    def flush() -> None:
        nonlocal heading, bullets
        if heading and any(char.isalnum() for char in heading) and bullets:
            add_pair(f"¿Qué es {heading}?", "; ".join(bullets[:5]))
        heading, bullets = None, []

    for raw in content.splitlines():
        line = raw.strip()
        if not line:
            continue
        if line.startswith("#"):
            flush()
            heading = line.lstrip("#").strip()
            continue
        if line.startswith(("- ", "* ", "+ ")):
            item = line[2:].strip()
            if heading and any(char.isalnum() for char in item):
                bullets.append(item)
            elif ":" in item:
                left, right = item.split(":", 1)
                if left.strip() and right.strip():
                    add_pair(left.strip(), right.strip())
            continue
        if ":" in line and len(line) < 300:
            left, right = line.split(":", 1)
            if 2 <= len(left.strip()) <= 90 and right.strip():
                add_pair(left.strip(), right.strip())
    flush()

    if not pairs:
        for line in content.splitlines():
            if line.lstrip().startswith("#"):
                continue
            text = line.strip(" -#\t")
            if len(text) >= 15 and not text.endswith(":"):
                add_pair(f"¿Qué recuerdas de «{text[:50]}»?", text[:500])
            if len(pairs) >= 12:
                break
    return pairs[:30]


def _heuristic_questions(content: str) -> list[dict]:
    pairs = [pair for pair in _heuristic_pairs(content) if len(pair[0]) <= 120]
    # Una opción por respuesta, aunque los apuntes repitan la definición.
    answers = {}
    for _, back in pairs:
        answers.setdefault(back.casefold(), back)
    if len(answers) < 4:
        return []

    questions: list[dict] = []
    for index, (front, back) in enumerate(pairs[:8]):
        distractors = [answer for key, answer in answers.items() if key != back.casefold()][:3]
        options = [back, *distractors]
        # Rotacion determinista para que la correcta no quede siempre primera.
        shift = index % len(options)
        options = options[shift:] + options[:shift]
        questions.append(
            {
                "question": front if front.endswith("?") else f"¿Qué se relaciona con «{front}»?",
                "options": options,
                "answer": options.index(back),
                "explanation": f"Respuesta correcta: {back}",
            }
        )
    return questions


async def _get_owned_notebook(
    notebook_id: uuid.UUID, user_id: uuid.UUID, db: DbSession
) -> Notebook:
    notebook = await db.get(Notebook, notebook_id)
    if notebook is None or notebook.user_id != user_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Cuaderno no encontrado")
    return notebook


async def _get_owned_card(card_id: uuid.UUID, user_id: uuid.UUID, db: DbSession) -> Flashcard:
    card = await db.get(Flashcard, card_id)
    if card is None or card.user_id != user_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Tarjeta no encontrada")
    return card


async def _get_owned_quiz(quiz_id: uuid.UUID, user_id: uuid.UUID, db: DbSession) -> Quiz:
    quiz = await db.get(Quiz, quiz_id)
    if quiz is None or quiz.user_id != user_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Examen no encontrado")
    return quiz
