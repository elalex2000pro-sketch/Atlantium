"""Check that the isolated 0030 database can reach head with a saved key."""
import os
import subprocess
import sys
from pathlib import Path
import uuid

import psycopg2
from sqlalchemy.engine import make_url

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.core import crypto

url = make_url(os.environ["DATABASE_URL_SYNC"])
assert url.drivername == "postgresql+psycopg2"
assert url.host in {"127.0.0.1", "::1"} and url.database == "atl108_test"


def connect():
    return psycopg2.connect(
        host=url.host, port=url.port, dbname=url.database, user=url.username, password=url.password,
    )


user_id = str(uuid.uuid4())
encrypted = crypto.encrypt("gemini-fixture-for-migration")
with connect() as connection, connection.cursor() as cursor:
    cursor.execute(
        """INSERT INTO users
        (id, email, hashed_password, full_name, username, is_verified, timezone,
         token_version, ai_provider, created_at, updated_at)
        VALUES (%s, %s, 'unused', 'Cuenta ficticia', %s, false, 'UTC', 0, 'gemini', now(), now())""",
        (user_id, "gemini-migration@example.invalid", "gemini_migration"),
    )
    cursor.execute(
        """INSERT INTO user_ai_keys (user_id, provider, encrypted_key, created_at, updated_at)
        VALUES (%s, 'gemini', %s, now(), now())""",
        (user_id, encrypted),
    )

subprocess.run(["alembic", "upgrade", "head"], check=True)

with connect() as connection, connection.cursor() as cursor:
    cursor.execute("SELECT encrypted_key FROM user_ai_keys WHERE user_id = %s AND provider = 'gemini'", (user_id,))
    assert cursor.fetchone() == (encrypted,)
    cursor.execute("SELECT count(*) FROM gemini_credentials WHERE user_id = %s", (user_id,))
    assert cursor.fetchone() == (0,)
    cursor.execute("DELETE FROM users WHERE id = %s", (user_id,))

print("Migración a head con clave Gemini cifrada preservada: OK")
