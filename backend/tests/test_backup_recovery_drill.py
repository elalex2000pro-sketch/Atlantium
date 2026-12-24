"""Pruebas automatizadas del respaldo cifrado AES-256-GCM y simulacro de recuperación."""
from __future__ import annotations

import hashlib
import importlib.util
import io
import json
import os
import sqlite3
import tarfile
import time
from pathlib import Path

import pytest
from cryptography.exceptions import InvalidTag

REPO_ROOT = Path(__file__).resolve().parents[2]
SCRIPT_PATH = REPO_ROOT / "scripts" / "backup" / "encrypted_backup.py"


def _load_backup_module():
    spec = importlib.util.spec_from_file_location("encrypted_backup", SCRIPT_PATH)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def database(tmp_path: Path) -> Path:
    db = tmp_path / "source.sqlite"
    with sqlite3.connect(db) as conn:
        conn.executescript(
            """CREATE TABLE documents (
                storage_path TEXT, size_bytes INTEGER, storage_key TEXT,
                storage_backend TEXT, storage_bucket TEXT
            );
            CREATE TABLE chat_messages (
                attachment_path TEXT, attachment_size INTEGER, storage_backend TEXT, storage_bucket TEXT
            );
            CREATE TABLE class_work_files (
                storage_path TEXT, size INTEGER, storage_backend TEXT, storage_bucket TEXT
            );
            CREATE TABLE upload_sessions (
                storage_path TEXT, received_bytes INTEGER, status TEXT, storage_backend TEXT
            );"""
        )
    return db


def document(db: Path, key: str, data: bytes, *, backend="local", bucket=None):
    with sqlite3.connect(db) as conn:
        conn.execute(
            "INSERT INTO documents VALUES (?, ?, ?, ?, ?)",
            (key, len(data), key, backend, bucket),
        )


def test_encrypted_backup_roundtrip_tamper_wrong_key_and_retention(tmp_path: Path):
    mod = _load_backup_module()

    # 1. Crear BD sintética con dos cuentas y archivos simulados.
    src_db = database(tmp_path)
    with sqlite3.connect(str(src_db)) as conn:
        conn.execute("CREATE TABLE items (id INTEGER PRIMARY KEY, owner TEXT, title TEXT)")
        conn.execute("INSERT INTO items (owner, title) VALUES ('cuenta_a', 'Apuntes A')")
        conn.execute("INSERT INTO items (owner, title) VALUES ('cuenta_b', 'Apuntes B')")
        conn.commit()

    src_files = tmp_path / "storage"
    (src_files / "cuenta_a").mkdir(parents=True)
    (src_files / "cuenta_b").mkdir(parents=True)
    (src_files / "cuenta_a" / "tema1.pdf").write_bytes(b"%PDF-1.4 contenido sintetico A\n")
    (src_files / "cuenta_b" / "tema2.pdf").write_bytes(b"%PDF-1.4 contenido sintetico B\n")

    for file in src_files.glob("*/*.pdf"):
        document(src_db, file.relative_to(src_files).as_posix(), file.read_bytes())

    backups_dir = tmp_path / "backups"
    backups_dir.mkdir()
    old_backup = backups_dir / "2020-01-01.miiboo-backup.enc"
    old_backup.write_bytes(b"old")
    old_mtime = time.time() - (45 * 86400)
    os.utime(old_backup, (old_mtime, old_mtime))

    out_file = backups_dir / "2026-12-15.atlantium-backup.enc"
    passphrase = "clave-sintetica-prueba-fase4"

    # 2. Crear copia cifrada con poda de retención (30 días).
    create_report = mod.create_backup(
        output_file=out_file,
        passphrase=passphrase,
        files_dir=src_files,
        sqlite_path=src_db,
        keep_days=30,
    )
    assert create_report["ok"] is True
    assert create_report["database_engine"] == "sqlite"
    assert create_report["file_count"] == 2
    assert old_backup.name in create_report["pruned"]
    assert not old_backup.exists()

    # 3. Verificar rechazo con clave incorrecta.
    with pytest.raises(InvalidTag):
        mod.restore_and_verify(backup_file=out_file, passphrase="otra-clave-incorrecta-123")

    # 4. Verificar rechazo si se altera 1 byte del archivo cifrado.
    tampered = tmp_path / "tampered.atlantium-backup.enc"
    raw = bytearray(out_file.read_bytes())
    raw[-1] ^= 0xFF
    tampered.write_bytes(bytes(raw))
    with pytest.raises(InvalidTag):
        mod.restore_and_verify(backup_file=tampered, passphrase=passphrase)

    # 5. Simulacro completo de restauración en directorio aislado.
    restore_dir = tmp_path / "restored"
    drill_report = mod.restore_and_verify(
        backup_file=out_file,
        passphrase=passphrase,
        target_dir=restore_dir,
    )
    assert drill_report["ok"] is True
    assert drill_report["database_verified"] is True
    assert drill_report["verified_files"] == 2
    assert drill_report["document_coverage"] == "verified"
    assert drill_report["source_unverified_files"] == 2
    assert (restore_dir / "files" / "cuenta_a" / "tema1.pdf").read_bytes() == b"%PDF-1.4 contenido sintetico A\n"
    assert (restore_dir / "files" / "cuenta_b" / "tema2.pdf").read_bytes() == b"%PDF-1.4 contenido sintetico B\n"

    restored_db = restore_dir / "database.sqlite"
    with sqlite3.connect(str(restored_db)) as conn:
        rows_a = conn.execute("SELECT title FROM items WHERE owner = 'cuenta_a'").fetchall()
        rows_b = conn.execute("SELECT title FROM items WHERE owner = 'cuenta_b'").fetchall()
    assert rows_a == [("Apuntes A",)]
    assert rows_b == [("Apuntes B",)]


PASSWORD = "clave-sintetica-solo-pruebas"


def test_initialized_empty_database_needs_no_directories(tmp_path):
    mod = _load_backup_module()
    out = tmp_path / "empty.atlantium-backup.enc"
    created = mod.create_backup(output_file=out, passphrase=PASSWORD, sqlite_path=database(tmp_path))
    assert created["file_count"] == 0
    verified = mod.restore_and_verify(backup_file=out, passphrase=PASSWORD)
    assert verified["document_coverage"] == "verified"
    assert verified["verified_files"] == 0
    assert not verified["warnings"]


@pytest.mark.parametrize(
    ("case", "message"),
    [
        ("omitted", "Indica el directorio"),
        ("missing-root", "no existe o no se puede leer"),
        ("inaccessible-root", "no existe o no se puede leer"),
        ("missing-file", "Falta un archivo"),
        ("truncated", "tamaño distinto"),
        ("corrupt", "huella SHA-256 de origen"),
        ("changed-during-copy", "huella SHA-256 de un elemento"),
    ],
)
def test_incomplete_copy_preserves_previous_backup_and_retention(tmp_path, monkeypatch, case, message):
    mod = _load_backup_module()
    db = database(tmp_path)
    root = tmp_path / "files"
    root.mkdir()
    content = b"synthetic data"
    source = root / "sensitive-synthetic-name.pdf"
    source.write_bytes(content)
    document(db, source.name, content)
    checksums = tmp_path / "checksums.json"
    checksums.write_text(json.dumps({"files/" + source.name: hashlib.sha256(content).hexdigest()}))
    out = tmp_path / "previous.atlantium-backup.enc"
    args = {"output_file": out, "passphrase": PASSWORD, "sqlite_path": db, "files_dir": root}
    mod.create_backup(**args)
    previous = out.read_bytes()
    older = tmp_path / "older.atlantium-backup.enc"
    older.write_bytes(previous)
    old = time.time() - 10 * 86400
    os.utime(older, (old, old))

    if case == "omitted":
        args["files_dir"] = None
    elif case == "missing-root":
        args["files_dir"] = tmp_path / "private-missing-path"
    elif case == "inaccessible-root":
        scandir = os.scandir

        def denied(path):
            if path == root:
                raise PermissionError("private-denied-path")
            return scandir(path)

        monkeypatch.setattr(mod.os, "scandir", denied)
    elif case == "missing-file":
        source.unlink()
    elif case == "truncated":
        source.write_bytes(content[:-1])
    elif case == "corrupt":
        source.write_bytes(b"X" + content[1:])
        args["source_checksums"] = checksums
    elif case == "changed-during-copy":
        original = mod._sha256_file

        def change_after_hash(path):
            digest = original(path)
            if path == source:
                source.write_bytes(b"X" + content[1:])
            return digest

        monkeypatch.setattr(mod, "_sha256_file", change_after_hash)

    with pytest.raises(mod.BackupError, match=message) as error:
        mod.create_backup(**args, keep_days=1)
    assert "private-" not in str(error.value)
    assert source.name not in str(error.value)
    assert out.read_bytes() == older.read_bytes() == previous
    assert not list(tmp_path.glob(".atlantium-*"))


def test_local_and_s3_inventory_and_pending_local_upload(tmp_path):
    mod = _load_backup_module()
    db = database(tmp_path)
    root = tmp_path / "local"
    mirror = tmp_path / "mirror"
    files = {
        "files/shared.pdf": b"local",
        "files/partial.pdf.part": b"chunk",
        "s3/one/shared.pdf": b"remote first",
        "s3/two/shared.pdf": b"remote second",
        "s3/one/chat.txt": b"chat attachment",
        "files/class.pdf": b"class work",
    }
    for name, data in files.items():
        prefix, _, key = name.partition("/")
        destination = (root if prefix == "files" else mirror) / key
        destination.parent.mkdir(exist_ok=True, parents=True)
        destination.write_bytes(data)
    (root / "orphan.pdf").write_bytes(b"not referenced")
    document(db, "shared.pdf", files["files/shared.pdf"])
    for bucket in ("one", "two"):
        document(db, "shared.pdf", files[f"s3/{bucket}/shared.pdf"], backend="s3", bucket=bucket)
    with sqlite3.connect(db) as conn:
        conn.execute("INSERT INTO upload_sessions VALUES ('partial.pdf', 5, 'pending', 'local')")
        conn.execute("INSERT INTO upload_sessions VALUES ('completed.pdf', 5, 'completed', 'local')")
        conn.execute("INSERT INTO chat_messages VALUES ('chat.txt', 15, 's3', 'one')")
        conn.execute("INSERT INTO class_work_files VALUES ('class.pdf', 10, 'local', NULL)")
    out = tmp_path / "both.enc"
    checksums = tmp_path / "source-checksums.json"
    checksums.write_text(json.dumps({name: hashlib.sha256(data).hexdigest() for name, data in files.items()}))
    args = {"output_file": out, "passphrase": PASSWORD, "sqlite_path": db, "files_dir": root}
    with pytest.raises(mod.BackupError, match="espejo S3"):
        mod.create_backup(**args)
    result = mod.create_backup(**args, s3_mirror_dir=mirror, source_checksums=checksums)
    assert result["source_unverified_files"] == 0
    assert result["file_count"] == len(files)
    restored = tmp_path / "restored"
    mod.restore_and_verify(backup_file=out, passphrase=PASSWORD, target_dir=restored)
    assert {name: (restored / name).read_bytes() for name in files} == files
    assert not (restored / "files" / "orphan.pdf").exists()

    with sqlite3.connect(db) as conn:
        conn.execute("INSERT INTO upload_sessions VALUES ('remote.pdf', 10, 'pending', 's3')")
    with pytest.raises(mod.BackupError, match="subidas S3 sin finalizar"):
        mod.create_backup(**args, s3_mirror_dir=mirror)


def package(mod, target, manifest, entries):
    data = io.BytesIO()
    with tarfile.open(fileobj=data, mode="w:gz") as archive:
        for name, payload in entries + [("manifest.json", json.dumps(manifest).encode())]:
            member = tarfile.TarInfo(name)
            member.size = len(payload)
            archive.addfile(member, io.BytesIO(payload))
    target.write_bytes(mod._encrypt_bytes(data.getvalue(), PASSWORD))


def test_v1_is_readable_with_explicit_coverage_limitation(tmp_path):
    mod = _load_backup_module()
    legacy_db = database(tmp_path)
    document(legacy_db, "omitted.pdf", b"legacy contents")
    payload = legacy_db.read_bytes()
    out = tmp_path / "legacy.enc"
    package(mod, out, {
        "schema_version": 1, "created_at": "2026-01-01T00:00:00Z",
        "database": {
            "engine": "sqlite", "archive_name": "database.sqlite",
            "size_bytes": len(payload), "sha256": hashlib.sha256(payload).hexdigest(),
        },
        "file_count": 0, "total_file_bytes": 0, "files": [],
    }, [("database.sqlite", payload)])
    result = mod.restore_and_verify(backup_file=out, passphrase=PASSWORD, target_dir=tmp_path / "restored")
    assert result["database_verified"]
    assert result["document_coverage"] == "legacy_unverified"
    assert "no se puede garantizar" in result["warnings"][0]


@pytest.mark.parametrize("case", ["missing", "corrupted", "changed-inventory", "duplicate"])
def test_restore_rejects_bad_contents_without_touching_destination(tmp_path, case):
    mod = _load_backup_module()
    db = database(tmp_path)
    content = b"synthetic"
    document(db, "test.pdf", content)
    payload = db.read_bytes()
    name = "files/test.pdf"
    manifest = {
        "schema_version": 2, "created_at": "2026-01-01T00:00:00Z",
        "database": {
            "engine": "sqlite", "archive_name": "database.sqlite",
            "size_bytes": len(payload), "sha256": hashlib.sha256(payload).hexdigest(),
        },
        "file_count": 1, "total_file_bytes": len(content), "inventory": {name: len(content)},
        "source_checksums": {},
        "files": [{"path": name, "size_bytes": len(content), "sha256": hashlib.sha256(content).hexdigest()}],
    }
    entries = [("database.sqlite", payload), (name, content)]
    if case == "missing":
        entries.pop()
    elif case == "corrupted":
        entries[1] = (name, b"X" + content[1:])
    elif case == "changed-inventory":
        manifest.update(inventory={}, files=[], file_count=0, total_file_bytes=0)
        entries.pop()
    elif case == "duplicate":
        entries.append(entries[1])
    archive = tmp_path / "broken.enc"
    package(mod, archive, manifest, entries)
    target = tmp_path / "restored"
    target.mkdir()
    with pytest.raises(mod.BackupError):
        mod.restore_and_verify(backup_file=archive, passphrase=PASSWORD, target_dir=target)
    assert not list(target.iterdir())
    (target / "existing").write_bytes(b"keep")
    with pytest.raises(mod.BackupError, match="destino de recuperación debe estar vacío"):
        mod.restore_and_verify(backup_file=archive, passphrase=PASSWORD, target_dir=target)
    assert (target / "existing").read_bytes() == b"keep"


def test_cli_error_hides_private_paths(tmp_path, capsys, monkeypatch):
    mod = _load_backup_module()
    monkeypatch.setenv("BACKUP_ENCRYPTION_PASSPHRASE", PASSWORD)
    db = database(tmp_path)
    document(db, "private-file-name.pdf", b"synthetic")
    out = tmp_path / "error.enc"
    assert mod.main([
        "create", "--sqlite-path", str(db), "--output", str(out),
        "--files-dir", str(tmp_path / "private-root-name"),
    ]) == 1
    streams = capsys.readouterr()
    assert not streams.out
    assert "directorio de archivos locales" in streams.err
    assert "private-" not in streams.err
    assert "Traceback" not in streams.err
