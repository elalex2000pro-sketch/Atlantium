"""Organización privada sin modificar el contenido existente."""

import sqlalchemy as sa

from alembic import op

revision = "0042_workspace"
down_revision = "0041_admin_panel"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "workspace_entries",
        sa.Column(
            "user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
        ),
        sa.Column("kind", sa.String(12), primary_key=True),
        sa.Column("item_id", sa.Uuid(), primary_key=True),
        sa.Column("favorite", sa.Boolean(), nullable=False),
        sa.Column("folder", sa.String(100), nullable=False),
        sa.Column("opened", sa.DateTime(timezone=True)),
        sa.Column("deleted", sa.DateTime(timezone=True), index=True),
        sa.Column("previous", sa.JSON(), nullable=False),
    )


def downgrade():
    op.drop_table("workspace_entries")
