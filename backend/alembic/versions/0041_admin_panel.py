"""Añade columnas y tablas del panel de administración (/admin), encuestas, avisos, telemetría y Sheets."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0041_admin_panel"
down_revision = "0040_class_permissions"
branch_labels = None
depends_on = None


def _timestamps() -> tuple[sa.Column, sa.Column]:
    return (
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
    )


def upgrade() -> None:
    # --- Extensiones en users ---
    op.add_column(
        "users",
        sa.Column("is_superadmin", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    op.add_column(
        "users",
        sa.Column("is_suspended", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    op.add_column(
        "users",
        sa.Column("suspended_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "users",
        sa.Column("suspended_reason", sa.String(500), nullable=True),
    )
    op.add_column("users", sa.Column("admin_notes", sa.Text(), nullable=True))
    op.add_column(
        "users",
        sa.Column("admin_permissions", sa.JSON(), nullable=False, server_default="[]"),
    )
    op.add_column(
        "users",
        sa.Column("totp_secret_encrypted", sa.String(512), nullable=True),
    )
    op.add_column(
        "users",
        sa.Column("totp_enabled", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    op.add_column(
        "users",
        sa.Column("totp_recovery_hashes", sa.JSON(), nullable=False, server_default="[]"),
    )
    op.add_column(
        "users",
        sa.Column("totp_verified_at", sa.DateTime(timezone=True), nullable=True),
    )

    # --- Extensiones en bug_reports (ATL-095) ---
    op.add_column(
        "bug_reports",
        sa.Column("status", sa.String(24), nullable=False, server_default="open"),
    )
    op.add_column(
        "bug_reports",
        sa.Column("priority", sa.String(16), nullable=False, server_default="normal"),
    )
    op.add_column(
        "bug_reports",
        sa.Column("duplicate_of_id", postgresql.UUID(as_uuid=True), nullable=True),
    )
    op.add_column("bug_reports", sa.Column("internal_notes", sa.Text(), nullable=True))
    op.add_column("bug_reports", sa.Column("resolution_message", sa.Text(), nullable=True))
    op.add_column(
        "bug_reports",
        sa.Column("resolved_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "bug_reports",
        sa.Column("resolved_by_id", postgresql.UUID(as_uuid=True), nullable=True),
    )
    op.add_column("bug_reports", sa.Column("diagnostics", sa.JSON(), nullable=True))
    op.add_column(
        "bug_reports",
        sa.Column("sheet_sync_status", sa.String(24), nullable=False, server_default="pending"),
    )
    op.add_column(
        "bug_reports",
        sa.Column("sheet_synced_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "bug_reports",
        sa.Column("sheet_last_error", sa.String(500), nullable=True),
    )
    op.create_index("ix_bug_reports_status", "bug_reports", ["status"])

    if op.get_bind().dialect.name != "sqlite":
        op.create_foreign_key(
            "fk_bug_reports_duplicate_of_id",
            "bug_reports",
            "bug_reports",
            ["duplicate_of_id"],
            ["id"],
            ondelete="SET NULL",
        )
        op.create_foreign_key(
            "fk_bug_reports_resolved_by_id",
            "bug_reports",
            "users",
            ["resolved_by_id"],
            ["id"],
            ondelete="SET NULL",
        )

    # --- Auditoría ---
    op.create_table(
        "admin_audit_logs",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, nullable=False),
        sa.Column(
            "actor_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("actor_email", sa.String(320), nullable=False),
        sa.Column("action", sa.String(80), nullable=False),
        sa.Column("target_type", sa.String(48), nullable=False),
        sa.Column("target_id", sa.String(64), nullable=True),
        sa.Column("reason", sa.String(500), nullable=True),
        sa.Column("before_json", sa.JSON(), nullable=True),
        sa.Column("after_json", sa.JSON(), nullable=True),
        sa.Column("ip_prefix", sa.String(64), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
    )
    op.create_index("ix_admin_audit_logs_action", "admin_audit_logs", ["action"])
    op.create_index("ix_admin_audit_logs_created_at", "admin_audit_logs", ["created_at"])

    # --- Feature flags y grupos ---
    op.create_table(
        "feature_flags",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, nullable=False),
        sa.Column("key", sa.String(64), nullable=False, unique=True),
        sa.Column("label", sa.String(120), nullable=False),
        sa.Column("description", sa.String(300), nullable=False, server_default=""),
        sa.Column("mode", sa.String(24), nullable=False, server_default="active"),
        sa.Column("reason", sa.String(500), nullable=True),
        sa.Column("eta_text", sa.String(120), nullable=True),
        sa.Column("enabled_for_groups", sa.JSON(), nullable=False, server_default="[]"),
        sa.Column("enabled_for_user_ids", sa.JSON(), nullable=False, server_default="[]"),
        sa.Column("blocked_user_ids", sa.JSON(), nullable=False, server_default="[]"),
        sa.Column(
            "updated_by_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        *_timestamps(),
    )
    op.create_index("ix_feature_flags_key", "feature_flags", ["key"], unique=True)

    op.create_table(
        "user_groups",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, nullable=False),
        sa.Column("name", sa.String(64), nullable=False, unique=True),
        sa.Column("description", sa.String(300), nullable=True),
        sa.Column(
            "created_by_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        *_timestamps(),
    )
    op.create_index("ix_user_groups_name", "user_groups", ["name"], unique=True)

    op.create_table(
        "user_group_members",
        sa.Column(
            "group_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("user_groups.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column(
            "user_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
    )

    # --- Encuestas emergentes ---
    op.create_table(
        "admin_surveys",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, nullable=False),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("status", sa.String(24), nullable=False, server_default="draft"),
        sa.Column("options_json", sa.JSON(), nullable=False, server_default="[]"),
        sa.Column("allow_other", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("allow_user_proposals", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("show_on_entry", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("target_groups", sa.JSON(), nullable=False, server_default="[]"),
        sa.Column("target_user_ids", sa.JSON(), nullable=False, server_default="[]"),
        sa.Column("starts_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("ends_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_by_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        *_timestamps(),
    )
    op.create_index("ix_admin_surveys_status", "admin_surveys", ["status"])

    op.create_table(
        "admin_survey_responses",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, nullable=False),
        sa.Column(
            "survey_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("admin_surveys.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "user_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("action", sa.String(16), nullable=False),
        sa.Column("option_id", sa.String(64), nullable=True),
        sa.Column("other_text", sa.String(400), nullable=True),
        *_timestamps(),
        sa.UniqueConstraint("survey_id", "user_id", name="uq_survey_response_user"),
    )
    op.create_index("ix_admin_survey_responses_survey_id", "admin_survey_responses", ["survey_id"])
    op.create_index("ix_admin_survey_responses_user_id", "admin_survey_responses", ["user_id"])

    op.create_table(
        "admin_survey_proposals",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, nullable=False),
        sa.Column(
            "survey_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("admin_surveys.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "user_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("text", sa.String(300), nullable=False),
        sa.Column("status", sa.String(16), nullable=False, server_default="pending"),
        *_timestamps(),
    )
    op.create_index("ix_admin_survey_proposals_survey_id", "admin_survey_proposals", ["survey_id"])

    op.create_table(
        "admin_survey_proposal_votes",
        sa.Column(
            "proposal_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("admin_survey_proposals.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column(
            "user_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
    )

    # --- Comunicados y lecturas ---
    op.create_table(
        "admin_announcements",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, nullable=False),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("body", sa.Text(), nullable=False),
        sa.Column("kind", sa.String(24), nullable=False, server_default="announcement"),
        sa.Column("severity", sa.String(16), nullable=False, server_default="info"),
        sa.Column("href", sa.String(200), nullable=True),
        sa.Column("status", sa.String(24), nullable=False, server_default="draft"),
        sa.Column("target_groups", sa.JSON(), nullable=False, server_default="[]"),
        sa.Column("target_user_ids", sa.JSON(), nullable=False, server_default="[]"),
        sa.Column("app_version", sa.String(32), nullable=True),
        sa.Column("published_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_by_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        *_timestamps(),
    )
    op.create_index("ix_admin_announcements_status", "admin_announcements", ["status"])

    op.create_table(
        "announcement_receipts",
        sa.Column(
            "announcement_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("admin_announcements.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column(
            "user_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column(
            "read_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
    )

    # --- Telemetría operativa ---
    op.create_table(
        "user_activity_events",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, nullable=False),
        sa.Column(
            "user_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("event_type", sa.String(24), nullable=False),
        sa.Column("section", sa.String(48), nullable=True),
        sa.Column("duration_seconds", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("app_version", sa.String(32), nullable=True),
        sa.Column("platform", sa.String(24), nullable=False, server_default="web"),
        sa.Column("meta_json", sa.JSON(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
    )
    op.create_index("ix_user_activity_events_user_id", "user_activity_events", ["user_id"])
    op.create_index("ix_user_activity_events_created_at", "user_activity_events", ["created_at"])
    op.create_index("ix_activity_created_section", "user_activity_events", ["created_at", "section"])
    op.create_index("ix_activity_user_created", "user_activity_events", ["user_id", "created_at"])

    # --- Cola de sincronización Google Sheets ---
    op.create_table(
        "sheet_sync_jobs",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, nullable=False),
        sa.Column(
            "report_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("bug_reports.id", ondelete="CASCADE"),
            nullable=False,
            unique=True,
        ),
        sa.Column("status", sa.String(24), nullable=False, server_default="pending"),
        sa.Column("attempts", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("next_retry_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_error", sa.String(500), nullable=True),
        sa.Column("sheet_row_key", sa.String(64), nullable=True),
        *_timestamps(),
    )
    op.create_index("ix_sheet_sync_jobs_status", "sheet_sync_jobs", ["status"])


def downgrade() -> None:
    op.drop_index("ix_sheet_sync_jobs_status", table_name="sheet_sync_jobs")
    op.drop_table("sheet_sync_jobs")

    op.drop_index("ix_activity_user_created", table_name="user_activity_events")
    op.drop_index("ix_activity_created_section", table_name="user_activity_events")
    op.drop_index("ix_user_activity_events_created_at", table_name="user_activity_events")
    op.drop_index("ix_user_activity_events_user_id", table_name="user_activity_events")
    op.drop_table("user_activity_events")

    op.drop_table("announcement_receipts")
    op.drop_index("ix_admin_announcements_status", table_name="admin_announcements")
    op.drop_table("admin_announcements")

    op.drop_table("admin_survey_proposal_votes")
    op.drop_index("ix_admin_survey_proposals_survey_id", table_name="admin_survey_proposals")
    op.drop_table("admin_survey_proposals")
    op.drop_index("ix_admin_survey_responses_user_id", table_name="admin_survey_responses")
    op.drop_index("ix_admin_survey_responses_survey_id", table_name="admin_survey_responses")
    op.drop_table("admin_survey_responses")
    op.drop_index("ix_admin_surveys_status", table_name="admin_surveys")
    op.drop_table("admin_surveys")

    op.drop_table("user_group_members")
    op.drop_index("ix_user_groups_name", table_name="user_groups")
    op.drop_table("user_groups")
    op.drop_index("ix_feature_flags_key", table_name="feature_flags")
    op.drop_table("feature_flags")

    op.drop_index("ix_admin_audit_logs_created_at", table_name="admin_audit_logs")
    op.drop_index("ix_admin_audit_logs_action", table_name="admin_audit_logs")
    op.drop_table("admin_audit_logs")

    if op.get_bind().dialect.name != "sqlite":
        op.drop_constraint("fk_bug_reports_resolved_by_id", "bug_reports", type_="foreignkey")
        op.drop_constraint("fk_bug_reports_duplicate_of_id", "bug_reports", type_="foreignkey")
    op.drop_index("ix_bug_reports_status", table_name="bug_reports")
    for col in (
        "sheet_last_error",
        "sheet_synced_at",
        "sheet_sync_status",
        "diagnostics",
        "resolved_by_id",
        "resolved_at",
        "resolution_message",
        "internal_notes",
        "duplicate_of_id",
        "priority",
        "status",
    ):
        op.drop_column("bug_reports", col)

    for col in (
        "totp_verified_at",
        "totp_recovery_hashes",
        "totp_enabled",
        "totp_secret_encrypted",
        "admin_permissions",
        "admin_notes",
        "suspended_reason",
        "suspended_at",
        "is_suspended",
        "is_superadmin",
    ):
        op.drop_column("users", col)
