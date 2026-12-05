"""Retira credenciales y configuración de la IA antigua y Telegram."""

from alembic import op

revision = "0036_remove_legacy_ai_data"
down_revision = "0035_storage_consumers"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("DROP TABLE user_ai_keys, gemini_credentials, reminder_settings RESTRICT")
    op.execute("""
        ALTER TABLE users
            DROP COLUMN ai_provider RESTRICT,
            DROP COLUMN ai_api_key_encrypted RESTRICT,
            DROP COLUMN ai_model RESTRICT,
            DROP COLUMN ai_base_url RESTRICT
    """)


def downgrade() -> None:
    raise RuntimeError(
        "0036 eliminó datos de forma irreversible. Restaura un respaldo anterior a 0036."
    )
