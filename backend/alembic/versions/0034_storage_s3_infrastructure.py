"""Add additive S3 storage, multipart session, idempotency, and quota columns."""
import sqlalchemy as sa

from alembic import op

revision = "0034_storage_s3_infrastructure"
down_revision = "0033_gemini_timestamp_defaults"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "documents",
        sa.Column(
            "storage_backend",
            sa.String(16),
            nullable=False,
            server_default="local",
        ),
    )
    op.add_column("documents", sa.Column("storage_bucket", sa.String(255), nullable=True))
    op.add_column("documents", sa.Column("storage_key", sa.String(1000), nullable=True))
    op.add_column("documents", sa.Column("etag", sa.String(255), nullable=True))

    op.add_column(
        "upload_sessions",
        sa.Column(
            "storage_backend",
            sa.String(16),
            nullable=False,
            server_default="local",
        ),
    )
    op.add_column("upload_sessions", sa.Column("storage_bucket", sa.String(255), nullable=True))
    op.add_column("upload_sessions", sa.Column("storage_key", sa.String(1000), nullable=True))
    op.add_column("upload_sessions", sa.Column("multipart_upload_id", sa.String(512), nullable=True))
    op.add_column(
        "upload_sessions",
        sa.Column(
            "uploaded_parts",
            sa.JSON(),
            nullable=False,
            server_default="[]",
        ),
    )
    op.add_column(
        "upload_sessions",
        sa.Column(
            "reserved_bytes",
            sa.BigInteger(),
            nullable=False,
            server_default="0",
        ),
    )
    op.add_column("upload_sessions", sa.Column("idempotency_key", sa.String(128), nullable=True))
    op.add_column(
        "upload_sessions",
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=True),
    )

    op.create_index("ix_upload_sessions_status", "upload_sessions", ["status"])
    op.create_index("ix_upload_sessions_expires_at", "upload_sessions", ["expires_at"])
    op.create_index(
        "uq_upload_sessions_user_idempotency",
        "upload_sessions",
        ["user_id", "idempotency_key"],
        unique=True,
        postgresql_where=sa.text("idempotency_key IS NOT NULL"),
        sqlite_where=sa.text("idempotency_key IS NOT NULL"),
    )


def downgrade() -> None:
    op.drop_index("uq_upload_sessions_user_idempotency", table_name="upload_sessions")
    op.drop_index("ix_upload_sessions_expires_at", table_name="upload_sessions")
    op.drop_index("ix_upload_sessions_status", table_name="upload_sessions")

    for col in (
        "expires_at",
        "idempotency_key",
        "reserved_bytes",
        "uploaded_parts",
        "multipart_upload_id",
        "storage_key",
        "storage_bucket",
        "storage_backend",
    ):
        op.drop_column("upload_sessions", col)

    for col in ("etag", "storage_key", "storage_bucket", "storage_backend"):
        op.drop_column("documents", col)
