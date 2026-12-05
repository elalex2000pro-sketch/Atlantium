"""Rutas de perfiles retiradas y copia histórica de credenciales sintéticas."""
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path

import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations

from app.core import crypto
from test_chat_flow import account
import test_peer_classwork

client = test_peer_classwork.client

PROFILE = "/api/v1/assistant/profile"


def test_retired_profile_routes_remain_unavailable(client):
    for name in ("former-profile", "other-profile"):
        auth, user, _ = account(client, name)
        assert client.delete(f"{PROFILE}/keys/gemini", headers=auth).status_code == 404
        assert client.delete(f"{PROFILE}/gemini-keys/{user['id']}", headers=auth).status_code == 404
        response = client.put(PROFILE, headers=auth, json={"provider": "openai", "api_key": "fixture"})
        assert response.status_code == 404
        assert client.get("/api/v1/auth/me", headers=auth).json()["id"] == user["id"]


def test_migration_copies_ciphertext_to_selected_provider_and_keeps_original():
    file = Path(__file__).resolve().parents[1] / "alembic/versions/0029_user_ai_keys.py"
    spec = spec_from_file_location("user_ai_keys_migration", file)
    migration = module_from_spec(spec)
    spec.loader.exec_module(migration)
    assert migration.down_revision == "0028_grade_classification"
    engine = sa.create_engine("sqlite://")
    encrypted = crypto.encrypt("clave-de-migracion-simulada")
    with engine.begin() as db:
        db.exec_driver_sql("CREATE TABLE users (id UUID PRIMARY KEY, ai_provider VARCHAR(16) NOT NULL, ai_api_key_encrypted VARCHAR(512))")
        db.execute(sa.text("INSERT INTO users VALUES ('a', 'openrouter', :key), ('b', 'gemini', NULL)"), {"key": encrypted})
        with Operations.context(MigrationContext.configure(db)):
            migration.upgrade()
        assert db.exec_driver_sql("SELECT user_id, provider, encrypted_key FROM user_ai_keys").all() == [
            ("a", "openrouter", encrypted),
        ]
        assert db.exec_driver_sql("SELECT ai_api_key_encrypted FROM users ORDER BY id").scalars().all() == [
            encrypted, None,
        ]
