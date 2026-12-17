"""Permisos delegados por pertenencia al aula."""

import sqlalchemy as sa

from alembic import op

revision = "0040_class_permissions"
down_revision = "0039_course_archived_at"


def upgrade() -> None:
    op.add_column(
        "class_memberships",
        sa.Column("permissions", sa.JSON(), nullable=False, server_default="[]"),
    )


def downgrade() -> None:
    op.drop_column("class_memberships", "permissions")
