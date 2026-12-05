"""Check that the isolated 0030 database can reach 0035 with a saved key."""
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

subprocess.run([sys.executable, "-m", "alembic", "upgrade", "0032_focus_session_receipts"], check=True)

existing_id = str(uuid.uuid4())
existing_encrypted = crypto.encrypt("gemini-existing-fixture")
with connect() as connection, connection.cursor() as cursor:
    cursor.execute(
        """INSERT INTO gemini_credentials
        (id, user_id, label, encrypted_key, active, created_at, updated_at)
        VALUES (%s, %s, 'Anterior', %s, true, now(), now())
        RETURNING created_at, updated_at""",
        (existing_id, user_id, existing_encrypted),
    )
    existing_timestamps = cursor.fetchone()

subprocess.run([sys.executable, "-m", "alembic", "upgrade", "0035_storage_consumers"], check=True)

with connect() as connection, connection.cursor() as cursor:
    cursor.execute("SELECT encrypted_key FROM user_ai_keys WHERE user_id = %s AND provider = 'gemini'", (user_id,))
    assert cursor.fetchone() == (encrypted,)
    cursor.execute(
        "SELECT label, encrypted_key, active, created_at, updated_at FROM gemini_credentials WHERE id = %s",
        (existing_id,),
    )
    assert cursor.fetchone() == ("Anterior", existing_encrypted, True, *existing_timestamps)


# El contrato que valida esta migración continúa siendo el de la base de datos.
new_id = str(uuid.uuid4())
with connect() as connection, connection.cursor() as cursor:
    cursor.execute("UPDATE gemini_credentials SET active = false WHERE id = %s", (existing_id,))
    cursor.execute(
        """INSERT INTO gemini_credentials (id, user_id, label, encrypted_key, active)
        VALUES (%s, %s, 'Nueva', %s, true)""",
        (new_id, user_id, crypto.encrypt("gemini-new-fixture")),
    )
    cursor.execute(
        "SELECT id, label, encrypted_key, active, created_at, updated_at FROM gemini_credentials WHERE user_id = %s",
        (user_id,),
    )
    rows = {str(row[0]): row[1:] for row in cursor.fetchall()}
    assert rows[existing_id][0:3] == ("Anterior", existing_encrypted, False)
    assert rows[existing_id][3] == existing_timestamps[0]
    assert rows[new_id][0] == "Nueva" and rows[new_id][2] is True
    assert crypto.decrypt(rows[new_id][1]) == "gemini-new-fixture"
    assert rows[new_id][3] is not None and rows[new_id][4] is not None
    cursor.execute("SELECT encrypted_key FROM user_ai_keys WHERE user_id = %s AND provider = 'gemini'", (user_id,))
    assert cursor.fetchone() == (encrypted,)
    cursor.execute("DELETE FROM users WHERE id = %s", (user_id,))

print("Migración, conservación, valores por defecto de credenciales Gemini: OK")
