"""Conservación de perfiles y credenciales ficticias en migraciones y API."""
import uuid
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path

import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy import select
from sqlalchemy.orm import undefer

from app.core import crypto
from app.db.session import get_db
from app.models.gemini_credential import GeminiCredential
from app.models.user import User
from app.models.user_ai_key import UserAiKey
from test_chat_flow import account
import test_peer_classwork

client = test_peer_classwork.client


PROFILE = "/api/v1/assistant/profile"


def test_retired_profile_does_not_change_credentials(client):
    auth, me, _ = account(client, "gemini-credentials")
    other_auth, other, _ = account(client, "other-gemini-credentials")
    my_id, other_id = uuid.UUID(me["id"]), uuid.UUID(other["id"])

    async def seed():
        async for db in client.app.dependency_overrides[get_db]():
            user = await db.get(User, my_id)
            user.ai_provider = "gemini"
            user.ai_model = "gemini-example"
            other_user = await db.get(User, other_id)
            other_user.ai_provider = "gemini"
            named = GeminiCredential(
                user_id=my_id, label="Activa", encrypted_key=crypto.encrypt("fixture-active"), active=True,
            )
            keys = [
                UserAiKey(user_id=my_id, provider="gemini", encrypted_key=crypto.encrypt("fixture-primary")),
                UserAiKey(user_id=my_id, provider="openai", encrypted_key=crypto.encrypt("fixture-openai")),
                UserAiKey(user_id=other_id, provider="gemini", encrypted_key=crypto.encrypt("fixture-other")),
            ]
            db.add_all([named, *keys])
            await db.commit()
            return named.id, named.encrypted_key, {(key.user_id, key.provider): key.encrypted_key for key in keys}

    key_id, ciphertext, stored_keys = client.portal.call(seed)
    for auth_header in (auth, other_auth):
        assert client.delete(f"{PROFILE}/keys/gemini", headers=auth_header).status_code == 404
        assert client.delete(f"{PROFILE}/gemini-keys/{key_id}", headers=auth_header).status_code == 404
        response = client.put(PROFILE, headers=auth_header, json={"provider": "openai", "api_key": "fixture-new"})
        assert response.status_code == 404
        assert "fixture-new" not in response.text

    async def verify():
        async for db in client.app.dependency_overrides[get_db]():
            user = await db.get(User, my_id)
            named = await db.get(GeminiCredential, key_id, options=[undefer(GeminiCredential.encrypted_key)])
            assert (named.user_id, named.label, named.active, named.encrypted_key) == (my_id, "Activa", True, ciphertext)
            assert (user.ai_provider, user.ai_model) == ("gemini", "gemini-example")
            keys = await db.scalars(select(UserAiKey).options(undefer(UserAiKey.encrypted_key)))
            assert {(key.user_id, key.provider): key.encrypted_key for key in keys} == stored_keys

    client.portal.call(verify)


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
