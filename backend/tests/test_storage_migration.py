"""Prueba aislada de migracion aditiva 0033 -> 0034 conservando filas previas."""
from __future__ import annotations

import uuid
from pathlib import Path

import sqlalchemy as sa

from alembic import command
from alembic.config import Config


def test_migration_0034_preserves_existing_documents_and_sessions(tmp_path: Path, monkeypatch):
    db_path = tmp_path / "migration_storage.sqlite"
    sync_url = f"sqlite:///{db_path.as_posix()}"
    monkeypatch.setenv("DATABASE_URL_SYNC", sync_url)
    monkeypatch.setenv("DATABASE_URL", f"sqlite+aiosqlite:///{db_path.as_posix()}")

    backend_dir = Path(__file__).resolve().parents[1]
    cfg = Config(str(backend_dir / "alembic.ini"))
    cfg.set_main_option("script_location", str(backend_dir / "alembic"))
    cfg.set_main_option("sqlalchemy.url", sync_url)

    # Crear esquema previo simulado hasta 0033 (usando engine sync compatible SQLite)
    # Nota: algunas migraciones antiguas usan tipos PostgreSQL, por lo que probamos
    # directamente la migracion 0034 sobre una tabla con columnas pre-0034.
    engine = sa.create_engine(sync_url)
    user_id = uuid.uuid4().hex
    doc_id = uuid.uuid4().hex
    sess_id = uuid.uuid4().hex
    with engine.begin() as conn:
        conn.execute(sa.text("CREATE TABLE alembic_version (version_num VARCHAR(32) NOT NULL)"))
        conn.execute(sa.text("INSERT INTO alembic_version (version_num) VALUES ('0033_gemini_timestamp_defaults')"))
        conn.execute(
            sa.text(
                "CREATE TABLE users (id CHAR(32) PRIMARY KEY, email VARCHAR(320) NOT NULL)"
            )
        )
        conn.execute(
            sa.text(
                """CREATE TABLE documents (
                    id CHAR(32) PRIMARY KEY,
                    user_id CHAR(32) NOT NULL,
                    course_id CHAR(32),
                    class_id CHAR(32),
                    filename VARCHAR(500) NOT NULL,
                    content_type VARCHAR(200) NOT NULL,
                    size_bytes BIGINT NOT NULL,
                    storage_path VARCHAR(1000) NOT NULL,
                    created_at DATETIME NOT NULL,
                    updated_at DATETIME NOT NULL
                )"""
            )
        )
        conn.execute(
            sa.text(
                """CREATE TABLE upload_sessions (
                    id CHAR(32) PRIMARY KEY,
                    user_id CHAR(32) NOT NULL,
                    course_id CHAR(32),
                    class_id CHAR(32),
                    document_id CHAR(32),
                    filename VARCHAR(500) NOT NULL,
                    content_type VARCHAR(200) NOT NULL,
                    size_bytes BIGINT NOT NULL,
                    received_bytes BIGINT NOT NULL,
                    chunk_size INTEGER NOT NULL,
                    status VARCHAR(16) NOT NULL,
                    storage_path VARCHAR(1000) NOT NULL,
                    created_at DATETIME NOT NULL,
                    updated_at DATETIME NOT NULL
                )"""
            )
        )
        conn.execute(
            sa.text("INSERT INTO users (id, email) VALUES (:uid, 'legacy@example.invalid')"),
            {"uid": user_id},
        )
        conn.execute(
            sa.text(
                """INSERT INTO documents
                (id, user_id, filename, content_type, size_bytes, storage_path, created_at, updated_at)
                VALUES (:did, :uid, 'apunte-antiguo.pdf', 'application/pdf', 1234, 'u/g/old.pdf', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)"""
            ),
            {"did": doc_id, "uid": user_id},
        )
        conn.execute(
            sa.text(
                """INSERT INTO upload_sessions
                (id, user_id, filename, content_type, size_bytes, received_bytes, chunk_size, status, storage_path, created_at, updated_at)
                VALUES (:sid, :uid, 'parcial.pdf', 'application/pdf', 2000, 1000, 1000, 'pending', 'u/g/parcial.pdf', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)"""
            ),
            {"sid": sess_id, "uid": user_id},
        )

    from app.core.config import settings

    monkeypatch.setattr(settings, "database_url_sync", sync_url)
    command.upgrade(cfg, "0034_storage_s3_infrastructure")

    with engine.begin() as conn:
        doc_row = conn.execute(
            sa.text(
                "SELECT filename, storage_path, storage_backend, storage_bucket, storage_key FROM documents WHERE id = :did"
            ),
            {"did": doc_id},
        ).fetchone()
        assert doc_row == ("apunte-antiguo.pdf", "u/g/old.pdf", "local", None, None)

        sess_row = conn.execute(
            sa.text(
                "SELECT filename, storage_backend, reserved_bytes, multipart_upload_id FROM upload_sessions WHERE id = :sid"
            ),
            {"sid": sess_id},
        ).fetchone()
        assert sess_row == ("parcial.pdf", "local", 0, None)

    command.downgrade(cfg, "0033_gemini_timestamp_defaults")
    with engine.begin() as conn:
        doc_row = conn.execute(
            sa.text("SELECT filename, storage_path FROM documents WHERE id = :did"),
            {"did": doc_id},
        ).fetchone()
        assert doc_row == ("apunte-antiguo.pdf", "u/g/old.pdf")

    engine.dispose()
