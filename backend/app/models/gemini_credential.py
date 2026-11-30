"""Additional encrypted Gemini credentials for a single account."""
import uuid

from sqlalchemy import Boolean, ForeignKey, Index, String, Text, Uuid, false, text
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, TimestampMixin


class GeminiCredential(TimestampMixin, Base):
    __tablename__ = "gemini_credentials"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True,
    )
    label: Mapped[str] = mapped_column(String(80), nullable=False)
    encrypted_key: Mapped[str] = mapped_column(Text, nullable=False, deferred_raiseload=True)
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default=false())

    __table_args__ = (
        Index("uq_gemini_credentials_active", user_id, unique=True,
              postgresql_where=text("active"), sqlite_where=text("active")),
    )
