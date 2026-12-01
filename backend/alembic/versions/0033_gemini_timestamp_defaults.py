"""Provide server timestamp defaults for Gemini credentials."""
from alembic import op
import sqlalchemy as sa

revision = "0033_gemini_timestamp_defaults"
down_revision = "0032_focus_session_receipts"
branch_labels = None
depends_on = None


def upgrade():
    op.alter_column("gemini_credentials", "created_at", server_default=sa.func.now())
    op.alter_column("gemini_credentials", "updated_at", server_default=sa.func.now())


def downgrade():
    op.alter_column("gemini_credentials", "created_at", server_default=None)
    op.alter_column("gemini_credentials", "updated_at", server_default=None)
