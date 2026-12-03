"""Transactional queue of objects and incomplete uploads to reconcile."""
from datetime import datetime

from sqlalchemy import Boolean, DateTime, String, event, func
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class StorageCleanup(Base):
    __tablename__ = "storage_cleanup"

    id: Mapped[int] = mapped_column(primary_key=True)
    backend: Mapped[str] = mapped_column(String(16))
    bucket: Mapped[str | None] = mapped_column(String(255))
    key: Mapped[str] = mapped_column(String(1000))
    multipart_id: Mapped[str | None] = mapped_column(String(512))
    incomplete: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    available_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), index=True, server_default=func.now()
    )


@event.listens_for(Base.metadata, "after_create")
def _sqlite_cleanup_triggers(metadata, connection, **_kwargs):
    if connection.dialect.name != "sqlite":
        return
    specs = (
        ("documents", "coalesce(OLD.storage_key, OLD.storage_path)", "NULL", "0", "1"),
        ("chat_messages", "OLD.attachment_path", "NULL", "0", "1"),
        ("class_work_files", "OLD.storage_path", "NULL", "0", "1"),
        (
            "upload_sessions", "coalesce(OLD.storage_key, OLD.storage_path)",
            "OLD.multipart_upload_id", "1",
            "OLD.status <> 'completed'",
        ),
    )
    for table, key, multipart, incomplete, condition in specs:
        connection.exec_driver_sql(f"""
            CREATE TRIGGER IF NOT EXISTS storage_cleanup_{table}
            AFTER DELETE ON {table}
            WHEN ({condition}) AND ({key}) IS NOT NULL
            BEGIN
                INSERT INTO storage_cleanup (backend, bucket, key, multipart_id, incomplete)
                VALUES (OLD.storage_backend, OLD.storage_bucket, {key}, {multipart}, {incomplete});
            END
        """)
