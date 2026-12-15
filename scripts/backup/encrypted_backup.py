#!/usr/bin/env python3
"""Copias de seguridad cifradas (AES-256-GCM) y simulacro de recuperación para MiiBoo.

Subcomandos:
  create         Crea un archivo cifrado `.miiboo-backup.enc` con copia de BD + ficheros + SHA-256.
  verify         Descifra en memoria/temporal y valida autenticidad GCM y SHA-256 de cada fichero.
  restore-drill  Restaura en un destino aislado vacío, comprueba integridad y emite informe JSON.

La clave se lee exclusivamente de `BACKUP_ENCRYPTION_PASSPHRASE` (nunca se imprime ni se registra).
"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import os
import shutil
import sqlite3
import subprocess
import sys
import tarfile
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC

MAGIC = b"MIIBKB01"
SALT_LEN = 16
NONCE_LEN = 12
KDF_ITERATIONS = 310_000


def _derive_key(passphrase: str, salt: bytes) -> bytes:
    if not passphrase or len(passphrase) < 12:
        raise ValueError("BACKUP_ENCRYPTION_PASSPHRASE debe tener al menos 12 caracteres.")
    kdf = PBKDF2HMAC(
        algorithm=hashes.SHA256(),
        length=32,
        salt=salt,
        iterations=KDF_ITERATIONS,
    )
    return kdf.derive(passphrase.encode("utf-8"))


def _sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _encrypt_bytes(plaintext: bytes, passphrase: str) -> bytes:
    salt = os.urandom(SALT_LEN)
    nonce = os.urandom(NONCE_LEN)
    key = _derive_key(passphrase, salt)
    ciphertext = AESGCM(key).encrypt(nonce, plaintext, MAGIC)
    return MAGIC + salt + nonce + ciphertext


def _decrypt_bytes(blob: bytes, passphrase: str) -> bytes:
    header_len = len(MAGIC) + SALT_LEN + NONCE_LEN
    if len(blob) <= header_len or blob[: len(MAGIC)] != MAGIC:
        raise ValueError("Formato de copia cifrada no válido.")
    salt = blob[len(MAGIC) : len(MAGIC) + SALT_LEN]
    nonce = blob[len(MAGIC) + SALT_LEN : header_len]
    ciphertext = blob[header_len:]
    key = _derive_key(passphrase, salt)
    return AESGCM(key).decrypt(nonce, ciphertext, MAGIC)


def _safe_relpath(root: Path, candidate: Path) -> str:
    resolved_root = root.resolve()
    resolved = candidate.resolve()
    if candidate.is_symlink() or not str(resolved).startswith(str(resolved_root) + os.sep):
        raise ValueError(f"Ruta fuera de la raíz permitida o enlace simbólico: {candidate}")
    rel = resolved.relative_to(resolved_root).as_posix()
    if rel.startswith("/") or ".." in rel.split("/"):
        raise ValueError(f"Ruta relativa insegura: {rel}")
    return rel


def _dump_database(db_url: str | None, sqlite_path: Path | None, target_dir: Path) -> dict[str, Any]:
    if sqlite_path is not None:
        if not sqlite_path.is_file():
            raise FileNotFoundError(f"No existe la base SQLite: {sqlite_path}")
        dest = target_dir / "database.sqlite"
        with sqlite3.connect(str(sqlite_path)) as src, sqlite3.connect(str(dest)) as dst:
            src.backup(dst)
        return {
            "engine": "sqlite",
            "archive_name": "database.sqlite",
            "size_bytes": dest.stat().st_size,
            "sha256": _sha256_file(dest),
        }
    if db_url:
        dest = target_dir / "database.dump"
        subprocess.run(
            ["pg_dump", "--format=custom", "--no-owner", "--file", str(dest), db_url],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
        )
        return {
            "engine": "postgresql",
            "archive_name": "database.dump",
            "size_bytes": dest.stat().st_size,
            "sha256": _sha256_file(dest),
        }
    return {"engine": "none", "archive_name": None, "size_bytes": 0, "sha256": None}


def prune_old_backups(output_dir: Path, keep_days: int) -> list[str]:
    if keep_days <= 0 or not output_dir.is_dir():
        return []
    cutoff = time.time() - (keep_days * 86400)
    removed: list[str] = []
    for entry in sorted(output_dir.glob("*.miiboo-backup.enc")):
        if entry.is_file() and entry.stat().st_mtime < cutoff:
            entry.unlink()
            removed.append(entry.name)
    return removed


def create_backup(
    *,
    output_file: Path,
    passphrase: str,
    files_dir: Path | None = None,
    sqlite_path: Path | None = None,
    database_url: str | None = None,
    keep_days: int = 0,
) -> dict[str, Any]:
    output_file.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="miiboo-backup-") as tmp:
        stage = Path(tmp)
        db_info = _dump_database(database_url, sqlite_path, stage)
        file_entries: list[dict[str, Any]] = []

        tar_buf = io.BytesIO()
        with tarfile.open(fileobj=tar_buf, mode="w:gz") as tar:
            if db_info["archive_name"]:
                tar.add(stage / db_info["archive_name"], arcname=db_info["archive_name"])

            if files_dir is not None and files_dir.is_dir():
                for item in sorted(files_dir.rglob("*")):
                    if not item.is_file():
                        continue
                    rel = _safe_relpath(files_dir, item)
                    digest = _sha256_file(item)
                    size = item.stat().st_size
                    file_entries.append({"path": rel, "size_bytes": size, "sha256": digest})
                    tar.add(item, arcname=f"files/{rel}")

            manifest = {
                "schema_version": 1,
                "created_at": datetime.now(timezone.utc).isoformat(),
                "database": db_info,
                "file_count": len(file_entries),
                "total_file_bytes": sum(e["size_bytes"] for e in file_entries),
                "files": file_entries,
            }
            manifest_bytes = json.dumps(manifest, ensure_ascii=False, indent=2).encode("utf-8")
            info = tarfile.TarInfo(name="manifest.json")
            info.size = len(manifest_bytes)
            tar.addfile(info, io.BytesIO(manifest_bytes))

        encrypted = _encrypt_bytes(tar_buf.getvalue(), passphrase)
        output_file.write_bytes(encrypted)

    pruned = prune_old_backups(output_file.parent, keep_days) if keep_days > 0 else []
    return {
        "ok": True,
        "output": str(output_file),
        "encrypted_bytes": output_file.stat().st_size,
        "database_engine": db_info["engine"],
        "file_count": len(file_entries),
        "pruned": pruned,
    }


def _safe_extract_member(tar: tarfile.TarFile, member: tarfile.TarInfo, target_dir: Path) -> Path:
    if member.issym() or member.islnk() or member.name.startswith("/") or ".." in Path(member.name).parts:
        raise ValueError(f"Entrada insegura en el archivo de respaldo: {member.name}")
    dest = (target_dir / member.name).resolve()
    if not str(dest).startswith(str(target_dir.resolve()) + os.sep):
        raise ValueError(f"Escape de directorio detectado: {member.name}")
    dest.parent.mkdir(parents=True, exist_ok=True)
    extracted = tar.extractfile(member)
    if extracted is None:
        raise ValueError(f"No se pudo leer miembro: {member.name}")
    with dest.open("wb") as out:
        shutil.copyfileobj(extracted, out)
    return dest


def restore_and_verify(
    *,
    backup_file: Path,
    passphrase: str,
    target_dir: Path | None = None,
) -> dict[str, Any]:
    raw = backup_file.read_bytes()
    plaintext = _decrypt_bytes(raw, passphrase)

    cleanup_tmp: tempfile.TemporaryDirectory[str] | None = None
    if target_dir is None:
        cleanup_tmp = tempfile.TemporaryDirectory(prefix="miiboo-verify-")
        work_dir = Path(cleanup_tmp.name)
    else:
        work_dir = target_dir
        work_dir.mkdir(parents=True, exist_ok=True)

    try:
        with tarfile.open(fileobj=io.BytesIO(plaintext), mode="r:gz") as tar:
            members = {m.name: m for m in tar.getmembers() if m.isfile()}
            if "manifest.json" not in members:
                raise ValueError("El respaldo no contiene manifest.json")
            manifest_path = _safe_extract_member(tar, members["manifest.json"], work_dir)
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))

            db_meta = manifest.get("database", {})
            db_verified = False
            if db_meta.get("archive_name"):
                name = db_meta["archive_name"]
                if name not in members:
                    raise ValueError(f"Falta el volcado de BD declarado: {name}")
                db_file = _safe_extract_member(tar, members[name], work_dir)
                if _sha256_file(db_file) != db_meta["sha256"]:
                    raise ValueError("SHA-256 del volcado de BD no coincide con el manifiesto.")
                db_verified = True

            verified_files = 0
            for entry in manifest.get("files", []):
                arcname = f"files/{entry['path']}"
                if arcname not in members:
                    raise ValueError(f"Falta archivo declarado en manifiesto: {entry['path']}")
                out_path = _safe_extract_member(tar, members[arcname], work_dir)
                if _sha256_file(out_path) != entry["sha256"]:
                    raise ValueError(f"SHA-256 corrupto en {entry['path']}")
                verified_files += 1

        return {
            "ok": True,
            "schema_version": manifest.get("schema_version"),
            "created_at": manifest.get("created_at"),
            "database_engine": db_meta.get("engine"),
            "database_verified": db_verified,
            "verified_files": verified_files,
            "restored_to": None if cleanup_tmp else str(work_dir),
        }
    finally:
        if cleanup_tmp is not None:
            cleanup_tmp.cleanup()


def _passphrase_from_env() -> str:
    value = os.environ.get("BACKUP_ENCRYPTION_PASSPHRASE", "")
    if not value:
        raise SystemExit("Define BACKUP_ENCRYPTION_PASSPHRASE (>= 12 caracteres) en el entorno.")
    return value


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Respaldo cifrado y simulacro de recuperación de MiiBoo")
    sub = parser.add_subparsers(dest="command", required=True)

    p_create = sub.add_parser("create", help="Crear copia cifrada AES-256-GCM")
    p_create.add_argument("--output", required=True, type=Path)
    p_create.add_argument("--files-dir", type=Path, default=None)
    p_create.add_argument("--sqlite-path", type=Path, default=None)
    p_create.add_argument("--database-url", type=str, default=None)
    p_create.add_argument("--keep-days", type=int, default=0)

    p_verify = sub.add_parser("verify", help="Verificar copia cifrada sin escribir en destino permanente")
    p_verify.add_argument("--backup", required=True, type=Path)

    p_drill = sub.add_parser("restore-drill", help="Restaurar en directorio aislado y comprobar SHA-256")
    p_drill.add_argument("--backup", required=True, type=Path)
    p_drill.add_argument("--target-dir", required=True, type=Path)

    args = parser.parse_args(argv)
    passphrase = _passphrase_from_env()

    if args.command == "create":
        report = create_backup(
            output_file=args.output,
            passphrase=passphrase,
            files_dir=args.files_dir,
            sqlite_path=args.sqlite_path,
            database_url=args.database_url,
            keep_days=args.keep_days,
        )
    elif args.command == "verify":
        report = restore_and_verify(backup_file=args.backup, passphrase=passphrase, target_dir=None)
    else:
        report = restore_and_verify(backup_file=args.backup, passphrase=passphrase, target_dir=args.target_dir)

    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
