"""Modelos de administración, flags de mantenimiento, encuestas, avisos, telemetría y Sheets."""
from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import (
    JSON,
    Boolean,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    func,
    true,
)
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, TimestampMixin, UUIDPkMixin


class AdminAuditLog(UUIDPkMixin, Base):
    """Registro inmutable de acciones administrativas (quién, qué, antes/después y motivo)."""

    __tablename__ = "admin_audit_logs"

    actor_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    actor_email: Mapped[str] = mapped_column(String(320), nullable=False)
    action: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    target_type: Mapped[str] = mapped_column(String(48), nullable=False)
    target_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    reason: Mapped[str | None] = mapped_column(String(500), nullable=True)
    before_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    after_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    ip_prefix: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False, index=True
    )


class FeatureFlag(UUIDPkMixin, TimestampMixin, Base):
    """Estado de un apartado o interruptor de emergencia editable desde /admin."""

    __tablename__ = "feature_flags"

    key: Mapped[str] = mapped_column(String(64), unique=True, index=True, nullable=False)
    label: Mapped[str] = mapped_column(String(120), nullable=False)
    description: Mapped[str] = mapped_column(String(300), nullable=False, default="")
    # active | read_only | maintenance | hidden
    mode: Mapped[str] = mapped_column(
        String(24), default="active", server_default="active", nullable=False
    )
    reason: Mapped[str | None] = mapped_column(String(500), nullable=True)
    eta_text: Mapped[str | None] = mapped_column(String(120), nullable=True)
    enabled_for_groups: Mapped[list[str]] = mapped_column(
        JSON, default=list, server_default="[]", nullable=False
    )
    enabled_for_user_ids: Mapped[list[str]] = mapped_column(
        JSON, default=list, server_default="[]", nullable=False
    )
    blocked_user_ids: Mapped[list[str]] = mapped_column(
        JSON, default=list, server_default="[]", nullable=False
    )
    updated_by_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )


class UserGroup(UUIDPkMixin, TimestampMixin, Base):
    """Grupos de prueba/segmentación (p. ej. beta) para flags, encuestas y comunicados."""

    __tablename__ = "user_groups"

    name: Mapped[str] = mapped_column(String(64), unique=True, index=True, nullable=False)
    description: Mapped[str | None] = mapped_column(String(300), nullable=True)
    created_by_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )


class UserGroupMember(Base):
    """Pertenencia de una cuenta a un grupo administrativo."""

    __tablename__ = "user_group_members"

    group_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("user_groups.id", ondelete="CASCADE"), primary_key=True
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class AdminSurvey(UUIDPkMixin, TimestampMixin, Base):
    """Encuestas y votaciones emergentes opcionales (descartables, con «Otra» y propuestas)."""

    __tablename__ = "admin_surveys"

    title: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    # draft | active | paused | closed | retired
    status: Mapped[str] = mapped_column(
        String(24), default="draft", server_default="draft", nullable=False, index=True
    )
    options_json: Mapped[list[dict]] = mapped_column(
        JSON, default=list, server_default="[]", nullable=False
    )
    allow_other: Mapped[bool] = mapped_column(
        Boolean, default=True, server_default=true(), nullable=False
    )
    allow_user_proposals: Mapped[bool] = mapped_column(
        Boolean, default=True, server_default=true(), nullable=False
    )
    # Por decisión de producto, las encuestas nacen como ventana emergente al entrar.
    show_on_entry: Mapped[bool] = mapped_column(
        Boolean, default=True, server_default=true(), nullable=False
    )
    target_groups: Mapped[list[str]] = mapped_column(
        JSON, default=list, server_default="[]", nullable=False
    )
    target_user_ids: Mapped[list[str]] = mapped_column(
        JSON, default=list, server_default="[]", nullable=False
    )
    starts_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    ends_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_by_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )


class AdminSurveyResponse(UUIDPkMixin, TimestampMixin, Base):
    """Respuesta u omisión única por usuario y encuesta para no repetir ventanas emergentes."""

    __tablename__ = "admin_survey_responses"
    __table_args__ = (
        UniqueConstraint("survey_id", "user_id", name="uq_survey_response_user"),
    )

    survey_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("admin_surveys.id", ondelete="CASCADE"), nullable=False, index=True
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    # answered | skipped
    action: Mapped[str] = mapped_column(String(16), nullable=False)
    option_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    other_text: Mapped[str | None] = mapped_column(String(400), nullable=True)


class AdminSurveyProposal(UUIDPkMixin, TimestampMixin, Base):
    """Propuestas de funciones escritas por alumnos para votaciones moderadas."""

    __tablename__ = "admin_survey_proposals"

    survey_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("admin_surveys.id", ondelete="CASCADE"), nullable=False, index=True
    )
    user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    text: Mapped[str] = mapped_column(String(300), nullable=False)
    # pending | approved | rejected
    status: Mapped[str] = mapped_column(
        String(16), default="pending", server_default="pending", nullable=False
    )


class AdminSurveyProposalVote(Base):
    """Voto único de un alumno sobre una propuesta aprobada."""

    __tablename__ = "admin_survey_proposal_votes"

    proposal_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("admin_survey_proposals.id", ondelete="CASCADE"),
        primary_key=True,
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class AdminAnnouncement(UUIDPkMixin, TimestampMixin, Base):
    """Comunicados, novedades, nuevas versiones y avisos de resolución mostrados en la campana."""

    __tablename__ = "admin_announcements"

    title: Mapped[str] = mapped_column(String(200), nullable=False)
    body: Mapped[str] = mapped_column(Text, nullable=False)
    # announcement | release | maintenance | report_update
    kind: Mapped[str] = mapped_column(
        String(24), default="announcement", server_default="announcement", nullable=False
    )
    # info | warning | success
    severity: Mapped[str] = mapped_column(
        String(16), default="info", server_default="info", nullable=False
    )
    href: Mapped[str | None] = mapped_column(String(200), nullable=True)
    # draft | published | paused | retired
    status: Mapped[str] = mapped_column(
        String(24), default="draft", server_default="draft", nullable=False, index=True
    )
    target_groups: Mapped[list[str]] = mapped_column(
        JSON, default=list, server_default="[]", nullable=False
    )
    target_user_ids: Mapped[list[str]] = mapped_column(
        JSON, default=list, server_default="[]", nullable=False
    )
    app_version: Mapped[str | None] = mapped_column(String(32), nullable=True)
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_by_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )


class AnnouncementReceipt(Base):
    """Registro de lectura por usuario para cada comunicado."""

    __tablename__ = "announcement_receipts"

    announcement_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("admin_announcements.id", ondelete="CASCADE"),
        primary_key=True,
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    read_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class UserActivityEvent(UUIDPkMixin, Base):
    """Telemetría operativa de producto sin contenido privado ni registro de pulsaciones."""

    __tablename__ = "user_activity_events"
    __table_args__ = (
        Index("ix_activity_created_section", "created_at", "section"),
        Index("ix_activity_user_created", "user_id", "created_at"),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    # session_start | section_view | action | client_error | heartbeat
    event_type: Mapped[str] = mapped_column(String(24), nullable=False)
    section: Mapped[str | None] = mapped_column(String(48), nullable=True)
    duration_seconds: Mapped[int] = mapped_column(
        Integer, default=0, server_default="0", nullable=False
    )
    app_version: Mapped[str | None] = mapped_column(String(32), nullable=True)
    platform: Mapped[str] = mapped_column(
        String(24), default="web", server_default="web", nullable=False
    )
    meta_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False, index=True
    )


class SheetSyncJob(UUIDPkMixin, TimestampMixin, Base):
    """Cola persistente e idempotente para sincronizar reportes ATL-095 a Google Sheets sin IA."""

    __tablename__ = "sheet_sync_jobs"

    report_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("bug_reports.id", ondelete="CASCADE"),
        unique=True,
        nullable=False,
    )
    # pending | pending_config | synced | failed
    status: Mapped[str] = mapped_column(
        String(24), default="pending", server_default="pending", nullable=False, index=True
    )
    attempts: Mapped[int] = mapped_column(
        Integer, default=0, server_default="0", nullable=False
    )
    next_retry_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_error: Mapped[str | None] = mapped_column(String(500), nullable=True)
    sheet_row_key: Mapped[str | None] = mapped_column(String(64), nullable=True)
