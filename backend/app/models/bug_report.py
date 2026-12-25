"""Reportes de fallos y sugerencias enviados por alumnos dentro de la app."""
from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import JSON, DateTime, ForeignKey, String, Text
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, TimestampMixin, UUIDPkMixin


class BugReport(UUIDPkMixin, TimestampMixin, Base):
    __tablename__ = "bug_reports"

    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    category: Mapped[str] = mapped_column(String(24), default="bug", nullable=False)
    message: Mapped[str] = mapped_column(Text, nullable=False)
    route: Mapped[str | None] = mapped_column(String(200), nullable=True)
    app_version: Mapped[str | None] = mapped_column(String(32), nullable=True)
    platform: Mapped[str] = mapped_column(String(24), default="web", nullable=False)

    # Triaje administrativo y seguimiento (compatible con filas existentes ATL-095).
    status: Mapped[str] = mapped_column(
        String(24), default="open", server_default="open", nullable=False, index=True
    )
    priority: Mapped[str] = mapped_column(
        String(16), default="normal", server_default="normal", nullable=False
    )
    duplicate_of_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("bug_reports.id", ondelete="SET NULL"),
        nullable=True,
    )
    internal_notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    resolution_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    resolved_by_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    diagnostics: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    sheet_sync_status: Mapped[str] = mapped_column(
        String(24), default="pending", server_default="pending", nullable=False
    )
    sheet_synced_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    sheet_last_error: Mapped[str | None] = mapped_column(String(500), nullable=True)
