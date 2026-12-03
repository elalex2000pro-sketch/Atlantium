"""Location metadata for chat and classwork, and transactional object cleanup."""
import sqlalchemy as sa

from alembic import op

revision = "0035_storage_consumers"
down_revision = "0034_storage_s3_infrastructure"
branch_labels = None
depends_on = None

_ATTACHMENT_TABLES = ("chat_messages", "class_work_files")
_PATH_COLUMNS = {
    "documents": "storage_path",
    "chat_messages": "attachment_path",
    "class_work_files": "storage_path",
    "upload_sessions": "storage_path",
}


def upgrade():
    for table in _ATTACHMENT_TABLES:
        op.add_column(
            table, sa.Column("storage_backend", sa.String(16), server_default="local", nullable=False)
        )
        op.add_column(table, sa.Column("storage_bucket", sa.String(255)))
    op.create_table(
        "storage_cleanup",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column("backend", sa.String(16), nullable=False),
        sa.Column("bucket", sa.String(255)),
        sa.Column("key", sa.String(1000), nullable=False),
        sa.Column("multipart_id", sa.String(512)),
        sa.Column("incomplete", sa.Boolean, server_default=sa.false(), nullable=False),
        sa.Column("available_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_index("ix_storage_cleanup_available_at", "storage_cleanup", ["available_at"])
    op.execute("""
        CREATE FUNCTION enqueue_storage_cleanup() RETURNS trigger LANGUAGE plpgsql AS $$
        DECLARE
            record_json jsonb := to_jsonb(OLD);
            object_key text := coalesce(record_json->>'storage_key', record_json->>TG_ARGV[0]);
            incomplete_upload boolean := TG_TABLE_NAME = 'upload_sessions';
        BEGIN
            IF object_key IS NOT NULL AND
                (NOT incomplete_upload OR record_json->>'status' <> 'completed') THEN
                INSERT INTO storage_cleanup (backend, bucket, key, multipart_id, incomplete)
                VALUES (record_json->>'storage_backend', record_json->>'storage_bucket', object_key,
                        record_json->>'multipart_upload_id', incomplete_upload);
            END IF;
            RETURN OLD;
        END;
        $$
    """)
    for table, path in _PATH_COLUMNS.items():
        op.execute(
            f"CREATE TRIGGER storage_cleanup_{table} AFTER DELETE ON {table} "
            f"FOR EACH ROW EXECUTE FUNCTION enqueue_storage_cleanup('{path}')"
        )


def downgrade():
    for table in _PATH_COLUMNS:
        op.execute(f"DROP TRIGGER storage_cleanup_{table} ON {table}")
    op.execute("DROP FUNCTION enqueue_storage_cleanup()")
    op.drop_table("storage_cleanup")
    for table in _ATTACHMENT_TABLES:
        op.drop_column(table, "storage_bucket")
        op.drop_column(table, "storage_backend")
