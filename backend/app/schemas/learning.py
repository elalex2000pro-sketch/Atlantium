"""Esquemas de flashcards y examenes."""
from __future__ import annotations

import unicodedata
import uuid
from datetime import datetime
from typing import Annotated

from pydantic import (
    AfterValidator,
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    ValidationError,
    field_validator,
    model_validator,
)
from pydantic_core import PydanticCustomError


class FlashcardCreate(BaseModel):
    front: str = Field(min_length=1, max_length=2000)
    back: str = Field(min_length=1, max_length=4000)
    notebook_id: uuid.UUID | None = None


class FlashcardUpdate(BaseModel):
    front: str | None = Field(default=None, min_length=1, max_length=2000)
    back: str | None = Field(default=None, min_length=1, max_length=4000)


class FlashcardRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    notebook_id: uuid.UUID | None
    front: str
    back: str
    source: str
    ease: float
    interval_days: int
    repetitions: int
    due_at: datetime
    created_at: datetime


class FlashcardReview(BaseModel):
    quality: int = Field(ge=0, le=5)


class FlashcardReviewResult(BaseModel):
    card: FlashcardRead
    next_due: datetime
    interval_days: int


class GenerateFromNotebook(BaseModel):
    notebook_id: uuid.UUID


class BulkFlashcardCreate(FlashcardCreate):
    @field_validator("front", "back", mode="before")
    @classmethod
    def validate_unicode(cls, value: object) -> object:
        if isinstance(value, str) and any(0xD800 <= ord(char) <= 0xDFFF for char in value):
            # Un sustituto sin pareja tampoco se puede codificar en el JSON del error.
            raise ValidationError.from_exception_data(cls.__name__, [{
                "type": PydanticCustomError("flashcard_text", "La tarjeta contiene caracteres no válidos."),
                "loc": (),
                "input": None,
            }])
        return value

    @field_validator("front", "back")
    @classmethod
    def validate_text(cls, value: str) -> str:
        if any(
            (ord(char) < 32 and char not in "\t\r\n")
            or 0x7F <= ord(char) <= 0x9F
            for char in value
        ):
            raise PydanticCustomError("flashcard_text", "La tarjeta contiene caracteres no válidos.")
        trimmed = value.strip()
        if not trimmed:
            raise PydanticCustomError("flashcard_empty", "La pregunta y la respuesta son obligatorias.")
        return trimmed


class FlashcardBulkCreate(BaseModel):
    flashcards: list[BulkFlashcardCreate] = Field(min_length=1, max_length=100)


class QuizQuestion(BaseModel):
    question: str
    options: list[str]
    answer: int
    explanation: str | None = None


def _valid_quiz_text(value: str) -> str:
    if "\x00" in value or any(0xD800 <= ord(char) <= 0xDFFF for char in value):
        raise PydanticCustomError("quiz_text", "El texto contiene caracteres no válidos.")
    return value


ManualQuizOption = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=500),
    AfterValidator(_valid_quiz_text),
]


class ManualQuizQuestion(QuizQuestion):
    question: Annotated[
        str,
        StringConstraints(strip_whitespace=True, min_length=1, max_length=2000),
        AfterValidator(_valid_quiz_text),
    ]
    options: list[ManualQuizOption] = Field(min_length=2, max_length=4)
    answer: int = Field(strict=True, ge=0, le=3)
    explanation: Annotated[
        str,
        StringConstraints(strip_whitespace=True, max_length=4000),
        AfterValidator(_valid_quiz_text),
    ] | None = None


class ManualQuizWrite(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: Annotated[
        str,
        StringConstraints(strip_whitespace=True, min_length=1, max_length=300),
        AfterValidator(_valid_quiz_text),
    ]
    notebook_id: uuid.UUID | None = None
    questions: list[ManualQuizQuestion] = Field(min_length=1, max_length=50)

    @model_validator(mode="after")
    def check_answers_and_options(self) -> ManualQuizWrite:
        for index, question in enumerate(self.questions, start=1):
            if question.answer >= len(question.options):
                raise PydanticCustomError(
                    "quiz_answer", f"Elige una respuesta válida en la pregunta {index}.",
                )
            normalized = {
                " ".join(unicodedata.normalize("NFKC", option).casefold().split())
                for option in question.options
            }
            if len(normalized) != len(question.options) or "" in normalized:
                raise PydanticCustomError(
                    "quiz_options", f"Las opciones de la pregunta {index} deben tener texto y ser distintas.",
                )
        return self


class QuizRead(BaseModel):
    id: uuid.UUID
    notebook_id: uuid.UUID | None
    title: str
    source: str
    questions: list[QuizQuestion]
    score: int | None
    total: int
    completed_at: datetime | None
    created_at: datetime


class QuizSubmit(BaseModel):
    answers: list[int]
    # Obligatorio para exámenes manuales. Los demás admiten entregar solo las respuestas.
    expected_questions: list[QuizQuestion] | None = Field(default=None, max_length=50)


class QuizResult(BaseModel):
    quiz: QuizRead
    score: int
    total: int
    details: list[bool]


class FlashcardsGenerated(BaseModel):
    created: int
    source: str
    flashcards: list[FlashcardRead]
