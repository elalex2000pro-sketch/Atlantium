"""Reserve client session identifiers without modifying existing focus sessions."""
from alembic import op
import sqlalchemy as sa

revision = "0032_focus_session_receipts"
down_revision = "0031_gemini_credentials"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "focus_session_receipts",
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("client_session_id", sa.Uuid(), primary_key=True),
        sa.Column("session_id", sa.Uuid(), sa.ForeignKey("focus_sessions.id", ondelete="SET NULL")),
        sa.Column("minutes", sa.Integer(), nullable=False),
        sa.Column("kind", sa.String(10), nullable=False),
    )
    op.create_index("ix_focus_session_receipts_session_id", "focus_session_receipts", ["session_id"])


def downgrade():
    op.drop_table("focus_session_receipts")
