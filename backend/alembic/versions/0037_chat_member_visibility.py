"""Guarda la ocultación de conversaciones por miembro."""

import sqlalchemy as sa
from alembic import op

revision = "0037_chat_member_visibility"
down_revision = "0036_remove_legacy_ai_data"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("chat_members", sa.Column("hidden_at", sa.DateTime(timezone=True)))


def downgrade() -> None:
    op.drop_column("chat_members", "hidden_at")
