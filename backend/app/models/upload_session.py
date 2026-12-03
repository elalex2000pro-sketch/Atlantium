"""Modelo de sesion de subida por trozos (archivos grandes y reanudables)."""
from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import JSON, BigInteger, DateTime, ForeignKey, Index, Integer, String, text
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, TimestampMixin, UUIDPkMixin


class UploadSession(UUIDPkMixin, TimestampMixin, Base):
    """Subida en curso (o finalizada) de un archivo por trozos.

    En modo local el archivo se escribe incrementalmente en `storage_path + ".part"`;
    en modo S3 cada trozo se sube como parte multipart (`multipart_upload_id`) y
    se persiste en `uploaded_parts` para permitir reanudacion, idempotencia y limpieza.
    Al completarse se consolida el objeto, se crea el `Document` y `reserved_bytes`
    pasa a 0 dentro de la misma transaccion.
    """

    __tablename__ = "upload_sessions"
    __table_args__ = (
        Index("ix_upload_sessions_status", "status"),
        Index("ix_upload_sessions_expires_at", "expires_at"),
        Index(
            "uq_upload_sessions_user_idempotency",
            "user_id",
            "idempotency_key",
            unique=True,
            postgresql_where=text("idempotency_key IS NOT NULL"),
            sqlite_where=text("idempotency_key IS NOT NULL"),
        ),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    course_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("courses.id", ondelete="SET NULL"), index=True
    )
    class_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("shared_classes.id", ondelete="SET NULL"),
        index=True,
    )
    document_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("documents.id", ondelete="SET NULL")
    )

    filename: Mapped[str] = mapped_column(String(500), nullable=False)
    content_type: Mapped[str] = mapped_column(
        String(200), default="application/octet-stream"
    )
    # Tamano total declarado por el cliente (bytes).
    size_bytes: Mapped[int] = mapped_column(BigInteger, nullable=False)
    # Bytes ya recibidos y persistidos (en .part local o partes S3 confirmadas).
    received_bytes: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    chunk_size: Mapped[int] = mapped_column(Integer, nullable=False)
    # pending | completing | completed | aborted | expired
    status: Mapped[str] = mapped_column(String(16), default="pending", nullable=False)
    # Ruta relativa final (o clave POSIX en S3) que usara el Document.
    storage_path: Mapped[str] = mapped_column(String(1000), nullable=False)

    # Infraestructura de almacenamiento S3/local, reserva de cuota e idempotencia.
    storage_backend: Mapped[str] = mapped_column(
        String(16), default="local", server_default="local", nullable=False
    )
    storage_bucket: Mapped[str | None] = mapped_column(String(255), nullable=True)
    storage_key: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    multipart_upload_id: Mapped[str | None] = mapped_column(String(512), nullable=True)
    uploaded_parts: Mapped[list[dict]] = mapped_column(
        JSON, default=list, server_default="[]", nullable=False
    )
    reserved_bytes: Mapped[int] = mapped_column(
        BigInteger, default=0, server_default="0", nullable=False
    )
    idempotency_key: Mapped[str | None] = mapped_column(String(128), nullable=True)
    expires_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )

    def __repr__(self) -> str:  # pragma: no cover
        return (
            f"<UploadSession {self.filename!r} {self.received_bytes}/{self.size_bytes}>"
        )
