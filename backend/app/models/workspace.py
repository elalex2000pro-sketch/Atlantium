"""Private organization metadata. Material stays in its original store."""

import uuid
from datetime import datetime

from sqlalchemy import JSON, DateTime, ForeignKey, String, select
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class WorkspaceEntry(Base):
    __tablename__ = "workspace_entries"
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    kind: Mapped[str] = mapped_column(String(12), primary_key=True)
    item_id: Mapped[uuid.UUID] = mapped_column(primary_key=True)
    favorite: Mapped[bool] = mapped_column(default=False)
    folder: Mapped[str] = mapped_column(String(100), default="")
    opened: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    deleted: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), index=True)
    previous: Mapped[dict] = mapped_column(JSON, default=dict)


def visible(model, kind):
    entry = WorkspaceEntry
    return (
        ~select(entry.item_id)
        .where(
            entry.user_id == model.user_id,
            entry.item_id == model.id,
            entry.kind == kind,
            entry.deleted.is_not(None),
        )
        .exists()
    )
