"""Add Gemini credentials without modifying the stored provider keys."""
from alembic import op
import sqlalchemy as sa

revision = "0031_gemini_credentials"
down_revision = "0030_assistant_operations"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "gemini_credentials",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("label", sa.String(80), nullable=False),
        sa.Column("encrypted_key", sa.Text(), nullable=False),
        sa.Column("active", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_gemini_credentials_user_id", "gemini_credentials", ["user_id"])
    op.create_index(
        "uq_gemini_credentials_active", "gemini_credentials", ["user_id"], unique=True,
        postgresql_where=sa.text("active"), sqlite_where=sa.text("active"),
    )


def downgrade():
    op.drop_table("gemini_credentials")
