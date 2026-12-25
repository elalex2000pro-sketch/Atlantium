"""Contratos de 0036 sobre bases sintéticas desechables de PostgreSQL 16."""
import os
import shutil
import subprocess
import uuid
from hashlib import sha256
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile

import httpx
import pytest
import sqlalchemy as sa
from alembic import command
from alembic.config import Config
from reportlab.pdfgen.canvas import Canvas
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.core import crypto
from app.core.config import settings
from app.core.security import create_access_token
from app.db.base import utcnow
from app.db.session import get_db
from app.main import app
from app.models import Base

PREVIOUS = "0035_storage_consumers"
TARGET = "0036_remove_legacy_ai_data"
TABLES = {"user_ai_keys", "gemini_credentials", "reminder_settings"}
COLUMNS = {"ai_provider", "ai_api_key_encrypted", "ai_model", "ai_base_url"}


@pytest.fixture
def database(monkeypatch):
    raw = os.getenv("ATLANTIUM_LEGACY_TEST_POSTGRES")
    if not raw:
        pytest.skip("Requiere PostgreSQL 16 local y ATLANTIUM_LEGACY_TEST_POSTGRES")
    url = sa.make_url(raw)
    assert url.drivername == "postgresql+psycopg2"
    assert url.host in {"127.0.0.1", "::1"} and url.database == "atl108_test"
    admin = sa.create_engine(url, isolation_level="AUTOCOMMIT")
    engines = []

    def create():
        name = f"atl_legacy_{uuid.uuid4().hex}"
        with admin.connect() as conn:
            assert conn.dialect.server_version_info[0] == 16
            conn.exec_driver_sql(f"CREATE DATABASE {name} TEMPLATE template0")
        engine = sa.create_engine(url.set(database=name))
        engines.append(engine)
        return engine

    def alembic(engine, target, *, direction="upgrade"):
        monkeypatch.setattr(settings, "database_url_sync", engine.url.render_as_string(hide_password=False))
        config = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
        getattr(command, direction)(config, target)

    try:
        yield create, alembic
    finally:
        with admin.connect() as conn:
            for engine in engines:
                engine.dispose()
                conn.exec_driver_sql(f"DROP DATABASE {engine.url.database} WITH (FORCE)")
        admin.dispose()


def insert(conn, table, **values):
    return conn.execute(
        Base.metadata.tables[table].insert().values(**values).returning(Base.metadata.tables[table].c.id)
    ).scalar_one()


def account(conn):
    name = f"test_{uuid.uuid4().hex[:12]}"
    return conn.execute(
        sa.text("""
            INSERT INTO users (id, email, username, hashed_password, full_name, is_verified, timezone, token_version)
            VALUES (:id, :email, :username, :hashed_password, :full_name, false, 'UTC', 0)
            RETURNING id
        """),
        {
            "id": uuid.uuid4(),
            "email": f"{name}@example.invalid",
            "username": name,
            "hashed_password": "unused",
            "full_name": "Cuenta sintética",
        },
    ).scalar_one()


def seed_legacy(conn, user, *, start):
    ciphertext = crypto.encrypt("credencial sintética")
    conn.execute(sa.text("""
        UPDATE users SET ai_provider='gemini', ai_api_key_encrypted=:key,
            ai_model='fixture', ai_base_url='https://example.invalid' WHERE id=:uid
    """), {"uid": user, "key": ciphertext})
    conn.execute(sa.text("""
        INSERT INTO reminder_settings (id, user_id, telegram_chat_id, telegram_token_encrypted)
        VALUES (:id, :uid, 'fixture', :key)
    """), {"id": uuid.uuid4(), "uid": user, "key": ciphertext})
    if start in {"0030_assistant_operations", PREVIOUS}:
        conn.execute(sa.text("""
            INSERT INTO user_ai_keys (user_id, provider, encrypted_key)
            VALUES (:uid, 'gemini', :key)
        """), {"uid": user, "key": ciphertext})
    if start == PREVIOUS:
        conn.execute(sa.text("""
            INSERT INTO gemini_credentials (id, user_id, label, encrypted_key, active)
            VALUES (:id, :uid, 'Sintética', :key, true)
        """), {"id": uuid.uuid4(), "uid": user, "key": ciphertext})


def snapshot(engine, *, protected=False):
    """Catálogo y filas completas para comprobar recuentos, valores y relaciones."""
    with engine.connect() as conn:
        inspector = sa.inspect(conn)
        tables = set(inspector.get_table_names(schema="public")) - {"alembic_version"}
        if protected:
            tables -= TABLES
        columns, rows, constraints = {}, {}, {}
        quote = conn.dialect.identifier_preparer.quote_identifier
        for table in sorted(tables):
            fields = [
                column["name"] for column in inspector.get_columns(table, schema="public")
                if not (protected and table == "users" and column["name"] in COLUMNS)
            ]
            columns[table] = tuple(fields)
            select = ", ".join(map(quote, fields))
            rows[table] = tuple(conn.exec_driver_sql(
                f"SELECT to_jsonb(row)::text FROM (SELECT {select} FROM public.{quote(table)}) row ORDER BY 1"
            ).scalars())
            constraints[table] = tuple(conn.execute(sa.text("""
                SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint
                WHERE conrelid = to_regclass(:relation) ORDER BY conname
            """), {"relation": f"public.{quote(table)}"}))
        return columns, rows, constraints


@pytest.mark.parametrize("start", [None, "0028_grade_classification", "0030_assistant_operations"])
def test_upgrade_from_clean_or_legacy(database, start):
    create, migrate = database
    engine = create()
    if start:
        migrate(engine, start)
        with engine.begin() as conn:
            user = account(conn)
            seed_legacy(conn, user, start=start)
    migrate(engine, TARGET)
    with engine.connect() as conn:
        assert conn.exec_driver_sql("SELECT version_num FROM alembic_version").scalar_one() == TARGET
        assert conn.exec_driver_sql("SELECT count(*) FROM users").scalar_one() == int(start is not None)
    columns, _, _ = snapshot(engine)
    assert TABLES.isdisjoint(columns)
    assert COLUMNS.isdisjoint(columns["users"])


def seed_material(conn, files):
    files.mkdir()
    pdf = files / "historico.pdf"
    canvas = Canvas(str(pdf))
    canvas.drawString(40, 740, "Historia academica sintetica")
    canvas.save()

    owner, peer = account(conn), account(conn)
    seed_legacy(conn, owner, start=PREVIOUS)
    for provider in ("moodle", "google_classroom"):
        insert(conn, "integrations", user_id=owner, provider=provider,
               token_enc=crypto.encrypt(f"{provider}-fixture"))
    document = insert(conn, "documents", user_id=owner, filename=pdf.name,
                      content_type="application/pdf", size_bytes=pdf.stat().st_size, storage_path=pdf.name)
    book = insert(conn, "books", user_id=owner, title="Libro", document_id=document,
                  source_filename=pdf.name, status="ready", total_sections=1, progress_percent=25)
    section = insert(conn, "book_sections", book_id=book, section_index=0,
                     title="Sección", content="Historia academica sintetica", page_start=1, page_end=1)
    notebook = insert(conn, "notebooks", user_id=owner, title="Cuaderno", content="Apuntes sintéticos")
    source = insert(conn, "notebook_sources", notebook_id=notebook, book_id=book, added_by=owner)
    citation = {"number": 1, "source_id": str(source), "book_id": str(book), "title": "Libro",
                "section_id": str(section), "offset": 0, "page": 1, "fragment": "Historia academica sintetica"}
    insert(conn, "book_messages", user_id=owner, book_id=book, role="assistant",
           content="Historial del libro",
           citations=[{"section_id": str(section), "section_index": 0, "title": "Sección",
                       "quote": "Historia academica sintetica", "page_start": 1, "page_end": 1}])
    insert(conn, "notebook_messages", user_id=owner, notebook_id=notebook, role="assistant",
           content="Historial del cuaderno", citations=[citation])
    insert(conn, "notebook_actions", user_id=owner, notebook_id=notebook, tool="summary",
           arguments_summary={"source": str(source)}, result={"ok": True})
    insert(conn, "flashcards", user_id=owner, notebook_id=notebook, front="Pregunta", back="Respuesta", repetitions=3)
    insert(conn, "quizzes", user_id=owner, notebook_id=notebook, title="Examen", questions="[]", total=1, score=1)
    output = insert(conn, "ai_outputs", user_id=owner, output_document_id=document, kind="summary",
                    title="Resumen histórico", content="Material académico", source="ai")
    reply = insert(conn, "assistant_messages", user_id=owner, document_id=document,
                   role="assistant", content="Propuesta histórica", source="ai")
    confirmation = insert(conn, "assistant_messages", user_id=owner, role="assistant", content="Confirmada", source="ai")
    task = insert(conn, "tasks", user_id=owner, title="Tarea pendiente", source="manual", external_id="legacy-fixture")
    pending, decided = uuid.uuid4(), uuid.uuid4()
    operation = Base.metadata.tables["assistant_operations"].insert()
    conn.execute(operation, [
        dict(user_id=owner, request_id=uuid.uuid4(), fingerprint="a" * 64, started_at=utcnow(),
             state="completed", effects=[], reply_id=reply, proposal_id=pending, tool="delete_task", target_id=task,
             decision=None, confirmation_reply_id=None),
        dict(user_id=owner, request_id=uuid.uuid4(), fingerprint="b" * 64, started_at=utcnow(),
             state="completed", effects=["delete_task"], reply_id=reply, proposal_id=decided, tool=None, target_id=None,
             decision=True, confirmation_reply_id=confirmation),
    ])
    return owner, peer, document, book, notebook, source, section, output, pending, decided, task


def pg_tool(engine, command_name, *args, **kwargs):
    # Usar las herramientas de la misma imagen PostgreSQL 16 que aloja el ensayo.
    container = os.environ["ATLANTIUM_LEGACY_TEST_PG_CONTAINER"]
    return subprocess.run(
        ["docker", "exec", "-i", container, command_name, "-U", engine.url.username,
         "-d", engine.url.database, *args], check=True, **kwargs,
    )


def test_restrict_rolls_back_if_column_has_dependents(database):
    create, migrate = database
    engine = create()
    migrate(engine, PREVIOUS)
    with engine.begin() as conn:
        conn.exec_driver_sql("CREATE VIEW legacy_dependency AS SELECT ai_model FROM users")
    with pytest.raises(sa.exc.DBAPIError, match="legacy_dependency"):
        migrate(engine, TARGET)
    with engine.connect() as conn:
        assert conn.exec_driver_sql("SELECT version_num FROM alembic_version").scalar_one() == PREVIOUS
    assert TABLES <= snapshot(engine)[0].keys()


@pytest.mark.asyncio
async def test_protected_data_and_backup_restored(database, tmp_path, monkeypatch):
    create, migrate = database
    engine = create()
    migrate(engine, PREVIOUS)
    files = tmp_path / "files"
    with engine.begin() as conn:
        owner, peer, document, book, notebook, source, section, output, pending, decided, task = seed_material(conn, files)
    original_hash = sha256((files / "historico.pdf").read_bytes()).digest()
    before = snapshot(engine)
    protected = snapshot(engine, protected=True)
    backup = pg_tool(engine, "pg_dump", "--format=custom", stdout=subprocess.PIPE).stdout
    shutil.copytree(files, tmp_path / "backup_files")

    migrate(engine, TARGET)
    assert snapshot(engine) == protected
    assert set(before[0]) - set(protected[0]) == TABLES
    assert set(before[0]["users"]) - set(protected[0]["users"]) == COLUMNS
    assert sha256((files / "historico.pdf").read_bytes()).digest() == original_hash
    with pytest.raises(RuntimeError, match="irreversible"):
        migrate(engine, PREVIOUS, direction="downgrade")

    restored = create()
    pg_tool(restored, "pg_restore", "--exit-on-error", input=backup)
    with restored.connect() as conn:
        assert conn.exec_driver_sql("SELECT version_num FROM alembic_version").scalar_one() == PREVIOUS
    shutil.copytree(tmp_path / "backup_files", tmp_path / "restored_files")
    assert snapshot(restored) == before
    assert sha256((tmp_path / "restored_files" / "historico.pdf").read_bytes()).digest() == original_hash

    migrate(engine, "head")
    monkeypatch.setattr(settings, "files_dir", str(files))
    monkeypatch.setattr(settings, "storage_backend", "local")
    async_engine = create_async_engine(engine.url.set(drivername="postgresql+asyncpg"))
    sessions = async_sessionmaker(async_engine, expire_on_commit=False)

    async def session():
        async with sessions() as db:
            yield db

    app.dependency_overrides[get_db] = session
    try:
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://test/api/v1/",
        ) as client:
            auth = {"Authorization": f"Bearer {create_access_token(str(owner))}"}
            outsider = {"Authorization": f"Bearer {create_access_token(str(peer))}"}
            pdf = await client.get(f"files/{document}/download", headers=auth)
            assert pdf.status_code == 200 and sha256(pdf.content).digest() == original_hash
            word = await client.get(f"studio/outputs/{output}/word", headers=auth)
            assert word.status_code == 200
            with ZipFile(BytesIO(word.content)) as archive:
                assert "Material académico" in archive.read("word/document.xml").decode()
            history = await client.get("assistant/messages/export", headers=auth)
            assert {row["content"] for row in history.json()} == {"Propuesta histórica", "Confirmada"}
            messages = await client.get(f"notebooks/{notebook}/messages", headers=auth)
            assert messages.json()[0]["citations"][0]["section_id"] == str(section)
            fragment = await client.get(
                f"notebooks/{notebook}/sources/{source}/fragment?section_id={section}&offset=0&page=1", headers=auth,
            )
            assert fragment.status_code == 200 and fragment.json()["fragment"] == "Historia academica sintetica"
            assert (await client.get(f"books/{book}/messages", headers=auth)).json()[0]["content"] == "Historial del libro"

            assert (await client.get(f"assistant/proposals/{pending}", headers=outsider)).status_code == 404
            assert (await client.get(f"assistant/proposals/{pending}", headers=auth)).json()["status"] == "pending"
            status = (await client.get(f"assistant/proposals/{decided}", headers=auth)).json()
            assert status["decision"] is True and status["response"]["reply"] == "Confirmada"
            for proposal in (pending, decided):
                payload = {"proposal_id": str(proposal), "approve": True}
                first = await client.post("assistant/confirm", headers=auth, json=payload)
                replay = await client.post("assistant/confirm", headers=auth, json=payload)
                assert first.status_code == replay.status_code == 200 and first.json() == replay.json()
        with engine.connect() as conn:
            assert conn.execute(sa.text("SELECT count(*) FROM tasks WHERE id=:task"), {"task": task}).scalar_one() == 0
            assert conn.exec_driver_sql("SELECT count(*) FROM assistant_messages").scalar_one() == 3
    finally:
        app.dependency_overrides.pop(get_db)
        await async_engine.dispose()
