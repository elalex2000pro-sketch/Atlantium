"""Guarda el archivado/ocultación persistente de asignaturas sincronizadas (ATL-010)."""

import sqlalchemy as sa
from alembic import op

revision = "0039_course_archived_at"
down_revision = "0038_bug_reports"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("courses", sa.Column("archived_at", sa.DateTime(timezone=True)))


def downgrade() -> None:
    op.drop_column("courses", "archived_at")
