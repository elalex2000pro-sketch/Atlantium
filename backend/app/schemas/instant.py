"""Instantes de estudio en UTC, también al leer fechas sin zona desde SQLite."""
from datetime import datetime
from typing import Annotated

from pydantic import AfterValidator

from app.core.dates import as_utc

UTCDateTime = Annotated[datetime, AfterValidator(as_utc)]
