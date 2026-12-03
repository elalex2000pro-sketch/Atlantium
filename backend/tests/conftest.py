"""Configuracion de pytest: variables de entorno para importar la app sin .env."""
import os

import pytest

# Valores de prueba para que `app.core.config.Settings` pueda instanciarse.
os.environ.setdefault("SECRET_KEY", "test-secret-key-0123456789abcdef0123456789abcdef")
os.environ.setdefault(
    "DATABASE_URL", "postgresql+asyncpg://u:p@localhost:5432/academic_autopilot"
)
os.environ.setdefault(
    "DATABASE_URL_SYNC", "postgresql+psycopg2://u:p@localhost:5432/academic_autopilot"
)
os.environ.setdefault("ENABLE_SCHEDULER", "false")

@pytest.fixture
def simulated_provider_policy(monkeypatch):
    """Exercise existing adapter contracts independently of the product policy."""
    from app.services import ai_gateway

    policy = ai_gateway.provider_block_reason
    monkeypatch.setattr(
        ai_gateway, "provider_block_reason",
        lambda provider, **options: policy(provider, **options) if provider == "local" else None,
    )
