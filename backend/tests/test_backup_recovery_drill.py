"""Pruebas automatizadas del respaldo cifrado AES-256-GCM y simulacro de recuperación."""
from __future__ import annotations

import importlib.util
import os
import sqlite3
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


def test_encrypted_backup_roundtrip_tamper_wrong_key_and_retention(tmp_path: Path):
    mod = _load_backup_module()

    # 1. Crear BD sintética con dos cuentas y archivos simulados.
    src_db = tmp_path / "source.sqlite"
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

    backups_dir = tmp_path / "backups"
    backups_dir.mkdir()
    old_backup = backups_dir / "2020-01-01.miiboo-backup.enc"
    old_backup.write_bytes(b"old")
    old_mtime = time.time() - (45 * 86400)
    os.utime(old_backup, (old_mtime, old_mtime))

    out_file = backups_dir / "2026-12-15.miiboo-backup.enc"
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
    tampered = tmp_path / "tampered.miiboo-backup.enc"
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
    assert (restore_dir / "files" / "cuenta_a" / "tema1.pdf").read_bytes() == b"%PDF-1.4 contenido sintetico A\n"
    assert (restore_dir / "files" / "cuenta_b" / "tema2.pdf").read_bytes() == b"%PDF-1.4 contenido sintetico B\n"

    restored_db = restore_dir / "database.sqlite"
    with sqlite3.connect(str(restored_db)) as conn:
        rows_a = conn.execute("SELECT title FROM items WHERE owner = 'cuenta_a'").fetchall()
        rows_b = conn.execute("SELECT title FROM items WHERE owner = 'cuenta_b'").fetchall()
    assert rows_a == [("Apuntes A",)]
    assert rows_b == [("Apuntes B",)]
