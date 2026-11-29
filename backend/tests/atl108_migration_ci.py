import os
import subprocess
import uuid

import psycopg2
from sqlalchemy.engine import make_url

url = make_url(os.environ['DATABASE_URL_SYNC'])
assert url.drivername == 'postgresql+psycopg2'
assert url.host in {'127.0.0.1', '::1'} and url.database == 'atl108_test'

def migrate(revision):
    subprocess.run(['alembic', 'upgrade', revision], check=True)

def connect():
    return psycopg2.connect(host=url.host, port=url.port, dbname=url.database, user=url.username, password=url.password)

migrate('0029_user_ai_keys')
user_id = str(uuid.uuid4())
with connect() as connection:
    with connection.cursor() as cursor:
        cursor.execute("INSERT INTO users (id, email, hashed_password, full_name, username, is_verified, timezone, token_version, ai_provider, created_at, updated_at) VALUES (%s, %s, %s, %s, %s, false, 'UTC', 0, 'local', now(), now())", (user_id, 'atl108-migration@example.invalid', 'unused', 'Cuenta ficticia', 'atl108_migration'))
migrate('0030_assistant_operations')
with connect() as connection:
    with connection.cursor() as cursor:
        cursor.execute('SELECT email, full_name FROM users WHERE id = %s', (user_id,))
        assert cursor.fetchone() == ('atl108-migration@example.invalid', 'Cuenta ficticia')
        cursor.execute("SELECT to_regclass('public.assistant_operations')")
        assert cursor.fetchone()[0] == 'assistant_operations'
        cursor.execute('DELETE FROM users WHERE id = %s', (user_id,))
print('Migracion 0029 a 0030 con cuenta ficticia preservada: OK')
