"""Ensayo explícito de recuperación en dos PostgreSQL locales y desechables.

Desde backend, indicar ATLANTIUM_PILOT_TEST_POSTGRES (atlantium_pilot_test,
migrada y vacía). En el mismo servidor debe existir atlantium_restore_test sin
tablas. Se requieren pg_dump y pg_restore compatibles. No borra bases de datos.
"""

import asyncio
import hashlib
import json
import os
import secrets
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import create_async_engine

from pilot_capacity import validate_database

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from scripts.backup.encrypted_backup import create_backup, restore_and_verify


async def validate_target(source):
    await validate_database(source)
    target = make_url(source).set(database="atlantium_restore_test")
    engine = create_async_engine(target)
    try:
        async with engine.connect() as conn:
            tables = await conn.scalar(text(
                "SELECT COUNT(*) FROM pg_catalog.pg_tables WHERE schemaname NOT IN ('pg_catalog', 'information_schema')"
            ))
            if tables:
                raise ValueError("El destino local de pruebas ya contiene tablas")
    finally:
        await engine.dispose()
    return target


def authenticate(client, path, credentials):
    response = client.post("/api/v1/auth/" + path, json=credentials)
    token = response.raise_for_status().json()["access_token"]
    return {"Authorization": "Bearer " + token}


def drill(root: Path, source, target):
    os.environ.update({
        "SECRET_KEY": secrets.token_hex(32), "STORAGE_BACKEND": "local",
        "DATABASE_URL": source, "DATABASE_URL_SYNC": source.replace("+asyncpg", "+psycopg2"),
        "ENABLE_SCHEDULER": "false", "AUTOPILOT_TEST_DIR": str(root / "unused"),
    })
    from chat_test_server import create_test_app

    accounts = []
    with TestClient(create_test_app(root / "source", database_url=source)) as client:
        for i in range(2):
            credentials = {"email": f"restauracion{i}@example.com", "password": secrets.token_hex(15)}
            headers = authenticate(client, "register", {**credentials, "full_name": f"Alumno {i}"})
            body = f"Ejercicio privado {i}\n".encode()
            doc = client.post("/api/v1/files", headers=headers, files={
                "file": ("ejercicio.txt", body, "text/plain"),
            }).raise_for_status().json()
            task = client.post("/api/v1/tasks", headers=headers, json={
                "title": f"Recuperar tarea {i}", "estimated_minutes": 30,
            }).raise_for_status().json()
            accounts.append((credentials, doc["id"], task["id"], hashlib.sha256(body).digest()))

    files = root / "source" / "files"
    checksums = root / "hashes.json"
    hashes = {
        "files/" + f.relative_to(files).as_posix(): hashlib.sha256(f.read_bytes()).hexdigest()
        for f in files.rglob("*") if f.is_file()
    }
    assert len(hashes) == 2
    checksums.write_text(json.dumps(hashes), encoding="utf-8")
    backup = root / "pilot.atlantium-backup.enc"
    password = secrets.token_hex(32)
    create_backup(database_url=source, output_file=backup, passphrase=password,
                  files_dir=files, source_checksums=checksums)
    restored = root / "restored"
    verification = restore_and_verify(backup_file=backup, passphrase=password, target_dir=restored)
    assert verification["document_coverage"] == "verified"
    assert verification["verified_files"] == 2 and verification["source_unverified_files"] == 0

    # No facilitar credenciales en argumentos ni restaurar sobre tablas existentes.
    connect = target.set(drivername="postgresql")._replace(password=None)
    subprocess.run([
        "pg_restore", "--no-owner", "--no-acl", "--single-transaction", "--exit-on-error",
        "--dbname", connect.render_as_string(), str(restored / "database.dump"),
    ], check=True, env={**os.environ, "PGPASSWORD": target.password or ""}, timeout=120)
    restored_url = target.render_as_string(hide_password=False)
    with TestClient(create_test_app(restored, database_url=restored_url)) as client:
        for i, (credentials, own_id, task_id, digest) in enumerate(accounts):
            headers = authenticate(client, "login", credentials)
            tasks = client.get("/api/v1/tasks", headers=headers).raise_for_status().json()
            assert [task["id"] for task in tasks] == [task_id]
            download = client.get(f"/api/v1/files/{own_id}/download", headers=headers).raise_for_status()
            assert hashlib.sha256(download.content).digest() == digest
            other_id = accounts[1 - i][1]
            assert client.get(f"/api/v1/files/{other_id}/download", headers=headers).status_code in (403, 404)
    return {
        "database": "postgresql", "restored_logins": 2, "isolated_tasks": 2,
        "verified_downloads": 2, "denied_cross_account": 2, "document_coverage": "verified",
    }


if __name__ == "__main__":
    if not (shutil.which("pg_dump") and shutil.which("pg_restore")):
        raise SystemExit("Instala los clientes pg_dump y pg_restore compatibles con PostgreSQL.")
    db = os.environ.get("ATLANTIUM_PILOT_TEST_POSTGRES")
    if not db:
        raise SystemExit("Falta ATLANTIUM_PILOT_TEST_POSTGRES. Se requieren dos bases locales de prueba.")
    destination = asyncio.run(validate_target(db))
    with tempfile.TemporaryDirectory() as work:
        print(json.dumps(drill(Path(work), db, destination), indent=2))
