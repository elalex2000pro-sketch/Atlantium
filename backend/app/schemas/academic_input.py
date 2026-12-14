"""Validación de los datos académicos escritos por el estudiante."""
from __future__ import annotations

from typing import Annotated

from pydantic import StringConstraints, field_validator

AcademicTitle = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=300)]
CourseOrTaskName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]


def required_when_present(first: str, *others: str):
    """En un PATCH se puede omitir una columna obligatoria, pero no vaciarla."""
    @field_validator(first, *others, mode="before")
    def check_value(value: object) -> object:
        if value is None:
            raise ValueError("Este campo no se puede borrar.")
        return value

    return check_value
