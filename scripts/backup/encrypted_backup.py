#!/usr/bin/env python3
"""Copias de seguridad cifradas (AES-256-GCM) y simulacro de recuperación para Atlantium.

Subcomandos:
  create         Crea un archivo cifrado `.atlantium-backup.enc` con copia de BD + ficheros + SHA-256.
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
import re
import sqlite3
import subprocess
import sys
import tarfile
import tempfile
import time
import zlib
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from cryptography.exceptions import InvalidTag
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


class BackupError(ValueError):
    """Diagnóstico seguro para el operador. Los mensajes no incluyen rutas ni credenciales."""


def _storage_key(value: str) -> str:
    pieces = value.replace("\\", "/").strip().split("/")
    if not pieces[0] or ".." in pieces or ":" in value or "\x00" in value:
        raise BackupError("El inventario contiene una ruta de almacenamiento no válida.")
    key = "/".join(part for part in pieces if part not in ("", "."))
    if not key:
        raise BackupError("El inventario contiene una ruta de almacenamiento vacía.")
    return key


def _database_inventory(cursor: Any) -> dict[str, int]:
    inventory: dict[str, int] = {}
    locations = (
        ("documents", "storage_path", "size_bytes"),
        ("chat_messages", "attachment_path", "attachment_size"),
        ("class_work_files", "storage_path", "size"),
        ("upload_sessions", "storage_path", "received_bytes"),
    )
    for table, path_column, size_column in locations:
        # Los nombres son constantes de esquema. Solo se leen metadatos de archivos.
        cursor.execute(f"SELECT * FROM {table} WHERE 1 = 0")
        columns = {column[0] for column in cursor.description}
        required = {path_column, size_column}
        if table == "upload_sessions":
            required.add("status")
        if not required <= columns:
            raise BackupError("El esquema de la base no permite verificar el inventario de archivos.")

        def column(name: str) -> str:
            return name if name in columns else "NULL"

        key = f"COALESCE(NULLIF(storage_key, ''), {path_column})" if "storage_key" in columns else path_column
        condition = ""
        if table == "chat_messages":
            condition = f"WHERE {path_column} IS NOT NULL OR {size_column} IS NOT NULL"
        if table == "upload_sessions":
            condition = "WHERE status IN ('pending', 'completing') AND received_bytes > 0"
        cursor.execute(
            f"SELECT {key}, {size_column}, {column('storage_backend')}, "
            f"{column('storage_bucket')} FROM {table} {condition}"
        )
        for raw_key, size, raw_backend, bucket in cursor:
            if not isinstance(raw_key, str) or type(size) is not int or size < 0:
                raise BackupError("Hay archivos con ruta o tamaño sin confirmar en la base de datos.")
            backend = (raw_backend or "local").strip().lower()
            key = _storage_key(raw_key)
            if backend == "local":
                suffix = ".part" if table == "upload_sessions" else ""
                name = f"files/{key}{suffix}"
            elif backend == "s3":
                if table == "upload_sessions":
                    raise BackupError("Hay subidas S3 sin finalizar. Finalízalas o cancélalas antes de copiar.")
                if not bucket or not re.fullmatch(r"[a-z0-9][a-z0-9.-]*", bucket):
                    raise BackupError("Hay objetos S3 sin un bucket válido en la base de datos.")
                name = f"s3/{bucket}/{key}"
            else:
                raise BackupError("La base contiene un tipo de almacenamiento no admitido.")
            if inventory.setdefault(name, size) != size:
                raise BackupError("El inventario contiene tamaños incompatibles para un mismo archivo.")
    return inventory


def _sqlite_inventory(database: Path) -> dict[str, int]:
    try:
        with closing(sqlite3.connect(database.resolve().as_uri() + "?mode=ro", uri=True)) as conn:
            if conn.execute("PRAGMA quick_check").fetchall() != [("ok",)]:
                raise BackupError("La base SQLite no supera la comprobación de integridad.")
            return _database_inventory(conn.cursor())
    except sqlite3.Error:
        raise BackupError("No se pudo leer el inventario SQLite. Comprueba el esquema y el acceso.") from None


def _file_metadata(path: Path) -> dict[str, Any]:
    return {"size_bytes": path.stat().st_size, "sha256": _sha256_file(path)}


def _dump_database(
    db_url: str | None, sqlite_path: Path | None, target_dir: Path,
) -> tuple[dict[str, Any], dict[str, int]]:
    if (sqlite_path is None) == (not db_url):
        raise BackupError("Indica exactamente una base de datos PostgreSQL o SQLite.")
    if sqlite_path is not None:
        dest = target_dir / "database.sqlite"
        try:
            with closing(sqlite3.connect(sqlite_path.resolve().as_uri() + "?mode=ro", uri=True)) as src:
                with closing(sqlite3.connect(dest)) as dst:
                    src.backup(dst)
        except sqlite3.Error:
            raise BackupError("No se pudo copiar la base SQLite. Comprueba el archivo y sus permisos.") from None
        inventory = _sqlite_inventory(dest)
        engine = "sqlite"
    else:
        try:
            import psycopg2
            from psycopg2.extensions import make_dsn, parse_dsn
        except ImportError:
            raise BackupError("Ejecuta la utilidad con el entorno Python del backend para usar PostgreSQL.") from None

        dest = target_dir / "database.dump"
        try:
            dsn = re.sub(r"^postgresql\+(?:asyncpg|psycopg2)://", "postgresql://", db_url)
            params = parse_dsn(dsn)
            env = dict(os.environ)
            if "password" in params:
                env["PGPASSWORD"] = params.pop("password")
            if "sslpassword" in params:
                raise BackupError("Usa un servicio libpq para la contraseña de la clave SSL.")
            with closing(psycopg2.connect(dsn)) as conn:
                conn.set_session(isolation_level="REPEATABLE READ", readonly=True)
                with conn.cursor() as cursor:
                    cursor.execute("SELECT pg_export_snapshot()")
                    snapshot = cursor.fetchone()[0]
                    inventory = _database_inventory(cursor)
                    subprocess.run(
                        ["pg_dump", "--format=custom", "--no-owner", "--snapshot", snapshot,
                         "--file", str(dest), "--dbname", make_dsn(**params)],
                        check=True, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE,
                    )
        except (psycopg2.Error, subprocess.SubprocessError, OSError):
            raise BackupError(
                "No se pudo inventariar o volcar PostgreSQL. Comprueba el esquema, el acceso y pg_dump."
            ) from None
        engine = "postgresql"
    return {"engine": engine, "archive_name": dest.name, **_file_metadata(dest)}, inventory


def _source_root(path: Path | None, required: bool, label: str) -> Path | None:
    if path is None:
        if required:
            raise BackupError(f"Indica el directorio {label}. Hay archivos esperados en la base de datos.")
        return None
    try:
        root = path.resolve(strict=True)
        with os.scandir(root) as entries:
            next(entries, None)
        return root
    except (OSError, RuntimeError):
        raise BackupError(f"El directorio {label} no existe o no se puede leer.") from None


def _source_checksums(path: Path | None, inventory: dict[str, int]) -> dict[str, str]:
    if path is None:
        return {}
    try:
        hashes = json.loads(path.read_text(encoding="utf-8"))
        if set(hashes) != set(inventory) or not all(_is_sha256(value) for value in hashes.values()):
            raise ValueError
        return hashes
    except (OSError, ValueError, TypeError, AttributeError):
        raise BackupError("El manifiesto de huellas de origen no es legible o no cubre el inventario.") from None


def _is_sha256(value: Any) -> bool:
    return isinstance(value, str) and re.fullmatch("[a-f0-9]{64}", value) is not None


def _archive_source(tar: tarfile.TarFile, root: Path, name: str, size: int, checksum: str | None) -> dict[str, Any]:
    source = root / name.split("/", 1)[1]
    try:
        if source.resolve(strict=True) != source or not source.is_file():
            raise BackupError("Un archivo esperado no es un archivo regular dentro del directorio de origen.")
        info = _file_metadata(source)
        if info["size_bytes"] != size:
            raise BackupError("Un archivo esperado está incompleto o tiene un tamaño distinto al de la base.")
        if checksum is not None and info["sha256"] != checksum:
            raise BackupError("Un archivo esperado difiere de su huella SHA-256 de origen.")
        tar.add(source, arcname=name, recursive=False)
    except FileNotFoundError:
        raise BackupError("Falta un archivo esperado según la base de datos.") from None
    except (OSError, RuntimeError):
        raise BackupError("No se pudo leer un archivo esperado del directorio de origen.") from None
    return {"path": name, **info}


def prune_old_backups(output_dir: Path, keep_days: int, *, keep: Path) -> tuple[list[str], bool]:
    cutoff = time.time() - (keep_days * 86400)
    removed: list[str] = []
    failed = False
    candidates = sorted(
        {
            *output_dir.glob("*.atlantium-backup.enc"),
            *output_dir.glob("*.miiboo-backup.enc"),
        }
    )
    for entry in candidates:
        try:
            if entry != keep and entry.is_file() and entry.stat().st_mtime < cutoff:
                entry.unlink()
                removed.append(entry.name)
        except OSError:
            failed = True
    return removed, failed


def create_backup(
    *,
    output_file: Path,
    passphrase: str,
    files_dir: Path | None = None,
    s3_mirror_dir: Path | None = None,
    source_checksums: Path | None = None,
    sqlite_path: Path | None = None,
    database_url: str | None = None,
    keep_days: int = 0,
) -> dict[str, Any]:
    candidate = None
    try:
        with tempfile.TemporaryDirectory(prefix="atlantium-backup-") as tmp:
            stage = Path(tmp)
            db_info, inventory = _dump_database(database_url, sqlite_path, stage)
            roots = {
                "files": _source_root(files_dir, any(n.startswith("files/") for n in inventory), "de archivos locales"),
                "s3": _source_root(s3_mirror_dir, any(n.startswith("s3/") for n in inventory), "del espejo S3"),
            }
            output = output_file.resolve()
            if (sqlite_path and output == sqlite_path.resolve()) or any(
                root is not None and output.is_relative_to(root) for root in roots.values()
            ):
                raise BackupError("Guarda el respaldo fuera de la base de datos y de los directorios de origen.")
            checksums = _source_checksums(source_checksums, inventory)
            entries = []
            tar_buf = io.BytesIO()
            with tarfile.open(fileobj=tar_buf, mode="w:gz", dereference=True) as tar:
                tar.add(stage / db_info["archive_name"], arcname=db_info["archive_name"])
                for name, size in sorted(inventory.items()):
                    root = roots[name.split("/", 1)[0]]
                    entries.append(_archive_source(tar, root, name, size, checksums.get(name)))
                manifest = {
                    "schema_version": 2,
                    "created_at": datetime.now(timezone.utc).isoformat(),
                    "database": db_info,
                    "inventory": inventory,
                    "source_checksums": checksums,
                    "file_count": len(entries),
                    "total_file_bytes": sum(inventory.values()),
                    "files": entries,
                }
                data = json.dumps(manifest, ensure_ascii=False).encode("utf-8")
                member = tarfile.TarInfo("manifest.json")
                member.size = len(data)
                tar.addfile(member, io.BytesIO(data))

            output_file.parent.mkdir(parents=True, exist_ok=True)
            with tempfile.NamedTemporaryFile(dir=output_file.parent, prefix=".atlantium-", delete=False) as handle:
                candidate = Path(handle.name)
                handle.write(_encrypt_bytes(tar_buf.getvalue(), passphrase))
                handle.flush()
                os.fsync(handle.fileno())
            tar_buf.close()
            report = restore_and_verify(backup_file=candidate, passphrase=passphrase)
            encrypted_bytes = candidate.stat().st_size
        os.replace(candidate, output_file)
        candidate = None
    finally:
        if candidate is not None:
            candidate.unlink(missing_ok=True)

    pruned, prune_failed = ([], False)
    if keep_days > 0:
        pruned, prune_failed = prune_old_backups(output_file.parent, keep_days, keep=output_file)
    return {
        "ok": True,
        "output": str(output_file),
        "encrypted_bytes": encrypted_bytes,
        "database_engine": db_info["engine"],
        "file_count": report["verified_files"],
        "document_coverage": report["document_coverage"],
        "source_unverified_files": report["source_unverified_files"],
        "warnings": report["warnings"] + (["No se pudo completar la retención de copias antiguas."] if prune_failed else []),
        "pruned": pruned,
    }


def _verified_member(
    tar: tarfile.TarFile, member: tarfile.TarInfo, info: dict[str, Any], target: Path | None,
) -> None:
    if type(info["size_bytes"]) is not int or member.size != info["size_bytes"] or not _is_sha256(info["sha256"]):
        raise BackupError("Un elemento del respaldo tiene tamaño o huella inválidos.")
    data = tar.extractfile(member)
    if data is None:
        raise BackupError("No se pudo leer un elemento del respaldo.")
    digest = hashlib.sha256()
    with data:
        if target is None:
            for chunk in iter(lambda: data.read(65536), b""):
                digest.update(chunk)
        else:
            target.parent.mkdir(parents=True, exist_ok=True)
            with target.open("xb") as out:
                for chunk in iter(lambda: data.read(65536), b""):
                    digest.update(chunk)
                    out.write(chunk)
    if digest.hexdigest() != info["sha256"]:
        raise BackupError("La huella SHA-256 de un elemento del respaldo no coincide.")


def _verify_archive(
    backup_file: Path, passphrase: str, stage: Path, *, extract_files: bool,
) -> dict[str, Any]:
    plaintext = _decrypt_bytes(backup_file.read_bytes(), passphrase)
    with tarfile.open(fileobj=io.BytesIO(plaintext), mode="r:gz") as tar:
        members = {}
        for member in tar:
            if not member.isfile() or _storage_key(member.name) != member.name or member.name in members:
                raise BackupError("El respaldo contiene entradas duplicadas o no válidas.")
            members[member.name] = member

        with tar.extractfile(members.pop("manifest.json")) as source:
            manifest = json.load(source)
        version = manifest["schema_version"]
        if type(version) is not int or version not in (1, 2):
            raise BackupError("La versión del manifiesto del respaldo no es compatible.")
        db = manifest["database"]
        names = {"sqlite": "database.sqlite", "postgresql": "database.dump"}
        db_name = names.get(db["engine"])
        if db["archive_name"] != db_name or (db_name is None and (version != 1 or db["engine"] != "none")):
            raise BackupError("El respaldo no identifica un volcado de base de datos válido.")
        if db_name:
            target = stage / db_name if extract_files or (version == 2 and db["engine"] == "sqlite") else None
            _verified_member(tar, members.pop(db_name), db, target)

        entries = {}
        for item in manifest["files"]:
            name = "files/" + item["path"] if version == 1 else item["path"]
            if name in entries or not name.startswith(("files/", "s3/")):
                raise BackupError("El manifiesto contiene rutas de archivos duplicadas o no válidas.")
            entries[name] = item
        if entries.keys() != members.keys() or manifest["file_count"] != len(entries):
            raise BackupError("Los archivos del respaldo no coinciden con el manifiesto.")

        sizes = {name: info["size_bytes"] for name, info in entries.items()}
        if manifest["total_file_bytes"] != sum(sizes.values()):
            raise BackupError("El tamaño total de los archivos no coincide con el manifiesto.")
        checksums = {}
        warnings = []
        if version == 2:
            if manifest["inventory"] != sizes:
                raise BackupError("Los archivos incluidos no coinciden con el inventario de la base de datos.")
            if db["engine"] == "sqlite" and _sqlite_inventory(stage / db_name) != sizes:
                raise BackupError("La base recuperada y el inventario de archivos no coinciden.")
            checksums = manifest["source_checksums"]
            if checksums and (checksums.keys() != entries.keys() or any(
                checksums[name] != info["sha256"] for name, info in entries.items()
            )):
                raise BackupError("El respaldo no coincide con las huellas SHA-256 de origen.")
            if len(checksums) < len(entries):
                warnings.append("Sin huellas previas de origen, solo se puede comprobar el tamaño previo a la copia.")
        else:
            warnings.append("Copia antigua sin inventario de la base: no se puede garantizar que incluya todos los archivos.")
        for name, info in entries.items():
            _verified_member(tar, members[name], info, stage / name if extract_files else None)
        if extract_files:
            (stage / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")

    return {
        "ok": True,
        "schema_version": version,
        "created_at": manifest["created_at"],
        "database_engine": db["engine"],
        "database_verified": db_name is not None,
        "verified_files": len(entries),
        "document_coverage": "verified" if version == 2 else "legacy_unverified",
        "source_unverified_files": len(entries) - len(checksums),
        "warnings": warnings,
    }


def restore_and_verify(
    *,
    backup_file: Path,
    passphrase: str,
    target_dir: Path | None = None,
) -> dict[str, Any]:
    if target_dir is not None:
        if target_dir.is_symlink() or (
            target_dir.exists() and (not target_dir.is_dir() or any(target_dir.iterdir()))
        ):
            raise BackupError("El destino de recuperación debe estar vacío o no existir.")
        target_dir.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(
        dir=None if target_dir is None else target_dir.parent, prefix=".atlantium-verify-",
    ) as tmp:
        stage = Path(tmp) / "restored"
        stage.mkdir()
        try:
            report = _verify_archive(backup_file, passphrase, stage, extract_files=target_dir is not None)
        except (KeyError, TypeError, AttributeError, EOFError, tarfile.TarError, zlib.error, UnicodeError, json.JSONDecodeError):
            raise BackupError("El respaldo o su manifiesto está incompleto o dañado.") from None
        if target_dir is not None:
            os.replace(stage, target_dir)
        return {**report, "restored_to": str(target_dir) if target_dir is not None else None}


def _passphrase_from_env() -> str:
    value = os.environ.get("BACKUP_ENCRYPTION_PASSPHRASE", "")
    if not value:
        raise SystemExit("Define BACKUP_ENCRYPTION_PASSPHRASE (>= 12 caracteres) en el entorno.")
    return value


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Respaldo cifrado y simulacro de recuperación de Atlantium")
    sub = parser.add_subparsers(dest="command", required=True)

    p_create = sub.add_parser("create", help="Crear copia cifrada AES-256-GCM")
    p_create.add_argument("--output", required=True, type=Path)
    p_create.add_argument("--files-dir", type=Path, help="raíz de los archivos locales")
    p_create.add_argument("--s3-mirror-dir", type=Path, help="raíz del espejo S3: bucket/clave")
    p_create.add_argument("--source-checksums", type=Path, help="JSON de huellas SHA-256 de origen")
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

    try:
        if args.command == "create":
            report = create_backup(
                output_file=args.output,
                passphrase=passphrase,
                files_dir=args.files_dir,
                s3_mirror_dir=args.s3_mirror_dir,
                source_checksums=args.source_checksums,
                sqlite_path=args.sqlite_path,
                database_url=args.database_url,
                keep_days=args.keep_days,
            )
        elif args.command == "verify":
            report = restore_and_verify(backup_file=args.backup, passphrase=passphrase)
        else:
            report = restore_and_verify(
                backup_file=args.backup, passphrase=passphrase, target_dir=args.target_dir,
            )
    except InvalidTag:
        print("Error de copia: clave incorrecta o respaldo cifrado dañado.", file=sys.stderr)
        return 1
    except BackupError as error:
        print(f"Error de copia: {error}", file=sys.stderr)
        return 1
    except (OSError, OverflowError, ValueError):
        print("Error de copia: no se pudo leer, escribir o procesar el respaldo.", file=sys.stderr)
        return 1

    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
