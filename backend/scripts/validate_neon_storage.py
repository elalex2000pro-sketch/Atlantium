"""Run bounded storage acceptance tests against the isolated Atlantium test bucket."""

from __future__ import annotations

import argparse
import ctypes
import hashlib
import json
import logging
import math
import os
import re
import secrets
import socket
import statistics
import subprocess
import sys
import tempfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing, contextmanager
from contextvars import ContextVar
from functools import lru_cache, wraps
from pathlib import Path
from urllib.parse import urlsplit
from uuid import uuid4

import httpx
import psycopg2
from botocore.exceptions import ClientError
from sqlalchemy import event

BACKEND = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND))
BUCKET = "atlantium-testing-files"
REGION = "eu-central-1"
MIB = 1024**2
PART_SIZE = 5 * MIB
LARGE_SIZE = 6 * MIB
SAMPLE_SIZE = MIB // 2
DATABASE = "atlantium_neon_validation"
PG_USER = "atlantium_validation"
PG_PASSWORD = "validation-only-local"  # Disposable local Docker database.
NEON_HOST = re.compile(r"br-[a-z0-9-]+\.storage\.c-\d+\.eu-central-1\.aws\.neon\.tech")
RUN_PREFIX = re.compile(r"atlantium-validation/[0-9a-f]{32}/")


class ValidationError(Exception):
    """Short diagnostic that is safe to put into the report."""


def require(condition, message):
    if not condition:
        raise ValidationError(message)


def config(args):
    if args.emulator_port:
        return (
            f"http://127.0.0.1:{args.emulator_port}",
            "atlantium-emulator",
            "validation-only-local",
        )
    names = (
        "NEON_TEST_S3_ENDPOINT",
        "NEON_TEST_S3_ACCESS_KEY_ID",
        "NEON_TEST_S3_SECRET_ACCESS_KEY",
    )
    values = tuple(os.environ.get(name, "").strip() for name in names)
    missing = [name for name, value in zip(names, values, strict=True) if not value]
    require(not missing, "Faltan variables: " + ", ".join(missing))
    parsed = urlsplit(values[0])
    require(
        parsed.scheme == "https"
        and bool(NEON_HOST.fullmatch(parsed.netloc))
        and parsed.path in ("", "/")
        and not parsed.query
        and not parsed.fragment,
        "El endpoint debe ser el HTTPS de la rama Neon de pruebas en eu-central-1",
    )
    return values[0].rstrip("/"), values[1], values[2]


def guarded_s3(prefix, **settings):
    from app.services.storage_service import build_neon_s3_client

    require(RUN_PREFIX.fullmatch(prefix), "Prefijo de ejecución no válido")
    client = build_neon_s3_client(**settings)

    def verify_scope(params, **_):
        require(params.get("Bucket") == BUCKET, "Operación fuera del bucket de pruebas")
        if "Key" in params:
            require(params["Key"].startswith(prefix), "Operación fuera del prefijo de pruebas")
        else:
            require(params.get("Prefix") == prefix, "Listado fuera del prefijo de pruebas")

    client.meta.events.register("before-parameter-build.s3", verify_scope)
    return client


def s3_options(endpoint, access, secret):
    return dict(
        endpoint_url=endpoint,
        region=REGION,
        access_key_id=access,
        secret_access_key=secret,
        connect_timeout=5,
        read_timeout=20,
    )


def worker(action, port=None):
    prefix = os.environ.get("ATLANTIUM_NEON_VALIDATION_PREFIX", "")
    require(RUN_PREFIX.fullmatch(prefix), "Prefijo de ejecución no válido")
    for name in ("DATABASE_URL", "DATABASE_URL_SYNC"):
        database = urlsplit(os.environ.get(name, ""))
        require(
            database.hostname == "127.0.0.1"
            and database.username == PG_USER
            and database.password == PG_PASSWORD
            and database.path == f"/{DATABASE}"
            and not database.query
            and not database.fragment,
            "Se requiere la base local de validación",
        )

    if action == "migrate":
        from alembic import command
        from alembic.config import Config

        cfg = Config(str(BACKEND / "alembic.ini"))
        cfg.set_main_option("script_location", str(BACKEND / "alembic"))
        command.upgrade(cfg, "head")
        return

    import uvicorn

    from app.core.config import settings
    from app.db.session import engine
    from app.main import app
    from app.services import object_lifecycle, storage_service, upload_service

    @lru_cache(maxsize=1)
    def client_factory(**options):
        return guarded_s3(prefix, **options)

    storage_service._s3_client_factory = client_factory
    build_path = upload_service.build_storage_path
    upload_service.build_storage_path = lambda *a, **kw: prefix + build_path(*a, **kw)
    store = object_lifecycle.store_new_file

    @wraps(store)
    def namespaced_store(db, user_id, key, *args, **kwargs):
        return store(db, user_id, key if key.startswith(prefix) else prefix + key, *args, **kwargs)

    object_lifecycle.store_new_file = namespaced_store

    waits = ContextVar("quota_sql_wait_ms", default=None)

    @event.listens_for(engine.sync_engine, "before_cursor_execute")
    def start(_conn, _cursor, statement, _params, context, _executemany):
        if waits.get() is not None and "pg_advisory_xact_lock(" in statement:
            context.validation_lock_start = time.perf_counter()

    @event.listens_for(engine.sync_engine, "after_cursor_execute")
    def finish(_conn, _cursor, _statement, _params, context, _executemany):
        if hasattr(context, "validation_lock_start"):
            waits.get().append((time.perf_counter() - context.validation_lock_start) * 1000)

    @app.middleware("http")
    async def report_quota_wait(_request, call_next):
        samples = []
        token = waits.set(samples)
        try:
            response = await call_next(_request)
            response.headers["X-Validation-Run"] = prefix
            response.headers["X-Validation-Backend"] = settings.storage_backend
            response.headers["X-Validation-Quota-Ms"] = f"{sum(samples):.3f}"
            response.headers["X-Validation-Quota-Queries"] = str(len(samples))
            return response
        finally:
            waits.reset(token)

    uvicorn.run(app, host="127.0.0.1", port=port, log_level="critical", access_log=False)


def database_urls(port):
    with (
        closing(
            psycopg2.connect(
                host="127.0.0.1",
                port=port,
                dbname=DATABASE,
                user=PG_USER,
                password=PG_PASSWORD,
                connect_timeout=5,
            )
        ) as connection,
        connection,
        connection.cursor() as cursor,
    ):
        require(connection.server_version // 10000 == 16, "Se requiere PostgreSQL 16")
        cursor.execute("""
            SELECT count(*) FROM pg_catalog.pg_class c
            JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'public'
        """)
        require(cursor.fetchone()[0] == 0, "La base local de validación debe estar vacía")
    host = f"{PG_USER}:{PG_PASSWORD}@127.0.0.1:{port}/{DATABASE}"
    return f"postgresql+asyncpg://{host}", f"postgresql+psycopg2://{host}"


def child_env(directory, prefix, urls, options):
    return {
        **{
            name: value
            for name, value in os.environ.items()
            if not name.startswith("NEON_TEST_S3_")
        },
        "PYTHONNOUSERSITE": "1",
        "SECRET_KEY": secrets.token_hex(32),
        "DATABASE_URL": urls[0],
        "DATABASE_URL_SYNC": urls[1],
        "ENVIRONMENT": "test",
        "ATLANTIUM_NEON_VALIDATION_PREFIX": prefix,
        "FILES_DIR": str(Path(directory) / "files"),
        "ENABLE_SCHEDULER": "false",
        "AI_ENABLED": "false",
        "DEBUG": "false",
        "AWS_ENDPOINT_URL_S3": options["endpoint_url"],
        "AWS_REGION": REGION,
        "AWS_ACCESS_KEY_ID": options["access_key_id"],
        "AWS_SECRET_ACCESS_KEY": options["secret_access_key"],
        "S3_BUCKET": BUCKET,
        "S3_CONNECT_TIMEOUT_SECONDS": str(options["connect_timeout"]),
        "S3_READ_TIMEOUT_SECONDS": str(options["read_timeout"]),
        "UPLOAD_CHUNK_MB": "5",
        "MAX_UPLOAD_MB": "6",
        "S3_MAX_UPLOAD_MB": "6",
        "STORAGE_MAX_USER_MB": "24",
        "STORAGE_MAX_PROJECT_MB": "32",
    }


@contextmanager
def serve(directory, env, mode):
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    command = [sys.executable, str(Path(__file__).resolve()), "--_worker", "serve", str(port)]
    with subprocess.Popen(
        command,
        cwd=directory,
        env={**env, "STORAGE_BACKEND": mode},
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    ) as process:
        try:
            with httpx.Client(
                base_url=f"http://127.0.0.1:{port}",
                trust_env=False,
                timeout=150,
            ) as http:
                deadline = time.monotonic() + 25
                while process.poll() is None and time.monotonic() < deadline:
                    try:
                        response = http.get("/health", timeout=1)
                        if (
                            response.status_code == 200
                            and response.headers.get("X-Validation-Run")
                            == env["ATLANTIUM_NEON_VALIDATION_PREFIX"]
                            and response.headers.get("X-Validation-Backend") == mode
                        ):
                            break
                    except (httpx.RequestError, ValueError, KeyError):
                        pass
                    time.sleep(0.1)
                else:
                    raise ValidationError("El backend de validación no arrancó")
                yield http, process.pid
        finally:
            if process.poll() is None:
                process.terminate()
                try:
                    process.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait()


def call(http, step, method, url, expected, headers=None, **options):
    response = http.request(method, "/api/v1" + url, headers=headers, **options)
    require(
        response.status_code == expected,
        f"{step}: HTTP {response.status_code}, esperado {expected}",
    )
    return response


def account(http, run_id, index):
    signed = call(
        http,
        "Registro ficticio",
        "POST",
        "/auth/register",
        201,
        json={
            "email": f"validation-{run_id[:12]}-{index}@example.com",
            "password": "Validation1-" + secrets.token_hex(12),
            "full_name": f"Validación {index}",
        },
    )
    return {"Authorization": "Bearer " + signed.json()["access_token"]}


def upload(http, headers, payload):
    return call(
        http,
        "Subida directa",
        "POST",
        "/files",
        201,
        headers,
        files={
            "file": ("fixture.txt", payload, "text/plain"),
        },
    )


def download(http, headers, document, payload):
    start = time.perf_counter()
    checksum = hashlib.sha256()
    size = 0
    with http.stream("GET", f"/api/v1/files/{document}/download", headers=headers) as response:
        require(response.status_code == 200, f"Descarga: HTTP {response.status_code}")
        first_ms = None
        for chunk in response.iter_bytes(chunk_size=64 * 1024):
            if first_ms is None:
                first_ms = (time.perf_counter() - start) * 1000
            size += len(chunk)
            require(size <= len(payload), "Descarga mayor de lo previsto")
            checksum.update(chunk)
    require(
        size == len(payload) and checksum.digest() == hashlib.sha256(payload).digest(),
        "SHA-256 o tamaño incorrecto en descarga",
    )
    return (time.perf_counter() - start) * 1000, first_ms


def create_upload(http, headers, class_id=None):
    body = {"filename": "multipart.txt", "size_bytes": LARGE_SIZE, "content_type": "text/plain"}
    if class_id is not None:
        body["class_id"] = class_id
    response = call(http, "Abrir multipart", "POST", "/files/uploads", 201, headers, json=body)
    session = response.json()
    require(session["chunk_size"] == PART_SIZE, "Tamaño de parte inesperado")
    return "/files/uploads/" + session["id"]


def send_part(http, headers, route, index, payload):
    # A generator forces HTTP streaming on the chunk endpoint.
    blocks = (payload[i : i + 65536] for i in range(0, len(payload), 65536))
    return call(
        http, "Enviar parte", "PUT", route + f"/chunk?index={index}", 200, headers, content=blocks
    )


def inventory(s3, prefix):
    objects = s3.list_objects_v2(Bucket=BUCKET, Prefix=prefix, MaxKeys=32)
    uploads = s3.list_multipart_uploads(Bucket=BUCKET, Prefix=prefix, MaxUploads=32)
    require(
        not objects.get("IsTruncated") and not uploads.get("IsTruncated"),
        "El prefijo contiene más objetos o subidas de lo previsto",
    )
    keys = [item["Key"] for item in objects.get("Contents", [])]
    parts = [(item["Key"], item["UploadId"]) for item in uploads.get("Uploads", [])]
    require(
        all(key.startswith(prefix) for key in keys + [key for key, _ in parts]),
        "El servidor devolvió una clave ajena al prefijo",
    )
    return set(keys), set(parts)


def cleanup(s3, prefix):
    keys, parts = inventory(s3, prefix)
    for key, upload_id in parts:
        try:
            s3.abort_multipart_upload(Bucket=BUCKET, Key=key, UploadId=upload_id)
        except ClientError as error:
            if error.response["Error"]["Code"] != "NoSuchUpload":
                raise
    for key in keys:
        s3.delete_object(Bucket=BUCKET, Key=key)
    require(inventory(s3, prefix) == (set(), set()), "Quedan objetos o subidas en el prefijo")


def rss_bytes(pid):
    if sys.platform.startswith("linux"):
        status = Path(f"/proc/{pid}/status").read_text()
        return (
            int(next(line.split()[1] for line in status.splitlines() if line.startswith("VmRSS:")))
            * 1024
        )

    from ctypes import wintypes

    class ProcessMemory(ctypes.Structure):
        _fields_ = [
            ("cb", wintypes.DWORD),
            ("faults", wintypes.DWORD),
            ("peak", ctypes.c_size_t),
            ("working_set", ctypes.c_size_t),
            ("rest", ctypes.c_size_t * 6),
        ]

    open_process = ctypes.windll.kernel32.OpenProcess
    open_process.argtypes = (wintypes.DWORD, wintypes.BOOL, wintypes.DWORD)
    open_process.restype = wintypes.HANDLE
    close_handle = ctypes.windll.kernel32.CloseHandle
    close_handle.argtypes = (wintypes.HANDLE,)
    read_memory = ctypes.windll.psapi.GetProcessMemoryInfo
    read_memory.argtypes = (wintypes.HANDLE, ctypes.POINTER(ProcessMemory), wintypes.DWORD)
    handle = open_process(0x0410, False, pid)
    require(handle, "No se pudo abrir el proceso para medir memoria")
    try:
        memory = ProcessMemory()
        memory.cb = ctypes.sizeof(memory)
        require(read_memory(handle, ctypes.byref(memory), memory.cb), "No se pudo medir memoria")
        return memory.working_set
    finally:
        close_handle(handle)


def distribution(samples):
    ordered = sorted(samples)
    return {
        "p50": round(statistics.median(ordered), 3),
        "p95": round(ordered[math.ceil(0.95 * len(ordered)) - 1], 3),
        "max": round(ordered[-1], 3),
    }


def concurrent_uploads(http, pid, accounts, payload):
    start_together = threading.Barrier(len(accounts))

    def measure(headers):
        start_together.wait(timeout=15)
        start = time.perf_counter()
        response = upload(http, headers, payload)
        elapsed = (time.perf_counter() - start) * 1000
        require(
            int(response.headers.get("X-Validation-Quota-Queries", 0)) > 0,
            "Faltan muestras SQL del bloqueo global",
        )
        return response.json()["id"], elapsed, float(response.headers["X-Validation-Quota-Ms"])

    baseline = peak = rss_bytes(pid)

    def parallel(executor, fn, cases):
        nonlocal peak
        futures = [executor.submit(fn, *case) for case in cases]
        while not all(job.done() for job in futures):
            time.sleep(0.05)
            peak = max(peak, rss_bytes(pid))
        return [job.result() for job in futures]

    with ThreadPoolExecutor(max_workers=len(accounts)) as executor:
        start = time.perf_counter()
        records = parallel(executor, measure, [(headers,) for headers in accounts])
        upload_wall_ms = (time.perf_counter() - start) * 1000
        pairs = [
            (headers, document) for headers, (document, _, _) in zip(accounts, records, strict=True)
        ]
        reads = parallel(
            executor, download, [(http, headers, document, payload) for headers, document in pairs]
        )

    for headers, document in pairs:
        call(http, "Borrado tras carga", "DELETE", f"/files/{document}", 204, headers)
    return {
        "users": len(accounts),
        "upload_ms": distribution([elapsed for _, elapsed, _ in records]),
        "download_ms": distribution([elapsed for elapsed, _ in reads]),
        "first_bytes_ms": distribution([first for _, first in reads]),
        "quota_lock_sql_ms_per_request": distribution([wait for _, _, wait in records]),
        "upload_wall_ms": round(upload_wall_ms, 3),
        "backend_rss_baseline_mib": round(baseline / MIB, 2),
        "backend_rss_peak_mib": round(peak / MIB, 2),
    }


def exercise(directory, env, s3, prefix, run_id, report):
    direct_payload = b"v" * (2 * MIB)
    multipart_payload = b"m" * PART_SIZE + b"n" * (LARGE_SIZE - PART_SIZE)
    with serve(directory, env, "s3") as (http, _):
        accounts = [account(http, run_id, i) for i in range(10)]
        owner, peer, outsider, member = accounts[:4]
        direct = upload(http, owner, direct_payload).json()["id"]
        download(http, owner, direct, direct_payload)
        route = f"/files/{direct}"
        call(http, "Lectura privada ajena", "GET", route + "/download", 404, outsider)
        call(http, "Borrado privado ajeno", "DELETE", route, 404, outsider)

        keys, parts = inventory(s3, prefix)
        require(len(keys) == 1 and not parts, "Inventario S3 inesperado tras subida")
        with httpx.stream(
            "GET",
            f"{env['AWS_ENDPOINT_URL_S3']}/{BUCKET}/{next(iter(keys))}",
            timeout=20,
            follow_redirects=False,
        ) as unsigned:
            require(unsigned.status_code in (401, 403, 404), "El objeto permite lectura anónima")
            report["anonymous_get_status"] = unsigned.status_code
        report["checks"].append("subida directa, lectura privada y SHA-256 por streaming")

        group = call(
            http, "Crear aula", "POST", "/classes", 201, owner, json={"name": "Validación S3"}
        ).json()
        for headers in (peer, member):
            call(
                http,
                "Unirse al aula",
                "POST",
                "/classes/join",
                200,
                headers,
                json={"code": group["code"]},
            )
        call(
            http,
            "Subida a un aula ajena",
            "POST",
            "/files/uploads",
            403,
            outsider,
            json={
                "filename": "blocked.txt",
                "size_bytes": 1,
                "class_id": group["id"],
            },
        )
        session = create_upload(http, peer, group["id"])
        call(http, "Sesión ajena", "GET", session, 404, owner)
        part = send_part(http, peer, session, 0, multipart_payload[:PART_SIZE]).json()
        require(part["received_bytes"] == PART_SIZE, "No se confirmó la primera parte")
        _, pending = inventory(s3, prefix)
        require(len(pending) == 1, "No se encontró el multipart en S3")
        key, upload_id = next(iter(pending))
        parts = s3.list_parts(Bucket=BUCKET, Key=key, UploadId=upload_id)["Parts"]
        require(
            [(part["PartNumber"], part["Size"]) for part in parts] == [(1, PART_SIZE)],
            "La primera parte no es visible en S3",
        )

    with serve(directory, env, "s3") as (http, pid):
        download(http, owner, direct, direct_payload)
        resumed = call(http, "Reanudar tras reinicio", "GET", session, 200, peer).json()
        require(
            resumed["status"] == "pending" and resumed["received_bytes"] == PART_SIZE,
            "No persistió la posición de reanudación tras el reinicio",
        )
        send_part(http, peer, session, 1, multipart_payload[PART_SIZE:])
        shared = call(http, "Completar multipart", "POST", session + "/complete", 201, peer).json()[
            "id"
        ]
        same = call(
            http, "Completar una segunda vez", "POST", session + "/complete", 201, peer
        ).json()["id"]
        require(same == shared, "El reintento creó otro documento")
        download(http, owner, shared, multipart_payload)
        call(http, "Lectura de aula ajena", "GET", f"/files/{shared}/download", 404, outsider)
        call(http, "Borrado por miembro sin permiso", "DELETE", f"/files/{shared}", 403, member)
        report["checks"].append(
            "reinicio, multipart reanudado, finalización idempotente y permisos de aula"
        )

        cancelled = create_upload(http, outsider)
        send_part(http, outsider, cancelled, 0, multipart_payload[:PART_SIZE])
        objects_before, pending = inventory(s3, prefix)
        require(
            len(objects_before) == 2 and len(pending) == 1,
            "No existe la subida que debe cancelarse",
        )
        call(http, "Cancelar multipart", "DELETE", cancelled, 204, outsider)
        call(http, "Consultar multipart cancelado", "GET", cancelled, 404, outsider)
        require(
            inventory(s3, prefix) == (objects_before, set()), "La cancelación dejó partes u objetos"
        )
        report["checks"].append("cancelación multipart y liberación de partes en S3")

        for count in (1, 5, 10):
            report["concurrency"].append(
                concurrent_uploads(http, pid, accounts[:count], b"x" * SAMPLE_SIZE)
            )
            require(
                inventory(s3, prefix) == (objects_before, set()),
                "Quedaron objetos tras una cohorte",
            )

    with serve(directory, env, "local") as (http, _):
        download(http, owner, direct, direct_payload)
        download(http, peer, shared, multipart_payload)
        local_payload = b"local fixture"
        local = upload(http, owner, local_payload).json()["id"]
        download(http, owner, local, local_payload)
        require(
            inventory(s3, prefix) == (objects_before, set()),
            "Una escritura en modo local cambió el inventario S3",
        )
        call(http, "Borrar documento local", "DELETE", f"/files/{local}", 204, owner)
        call(http, "Borrar documento S3 propio", "DELETE", f"/files/{direct}", 204, owner)
        call(http, "Borrar como propietario del aula", "DELETE", f"/files/{shared}", 204, owner)
        call(http, "Leer documento borrado", "GET", f"/files/{shared}/download", 404, peer)
        require(
            inventory(s3, prefix) == (set(), set()), "El borrado REST dejó objetos o partes en S3"
        )
        report["checks"].append(
            "reversión a local, lectura S3 por registro y borrado en ambos backends"
        )


def port_number(text):
    port = int(text)
    if not 1024 <= port <= 65535:
        raise argparse.ArgumentTypeError("usa un puerto de 1024 a 65535")
    return port


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pg-port", type=port_number, default=15432)
    parser.add_argument(
        "--emulator-port", type=port_number, help="Ensayo contra S3 local con claves ficticias"
    )
    parser.add_argument("--report", type=Path, help="Guardar el JSON en un archivo nuevo")
    args = parser.parse_args()
    run_id = uuid4().hex
    prefix = f"atlantium-validation/{run_id}/"
    report = {
        "target": "s3-emulator" if args.emulator_port else "neon-s3",
        "prefix": prefix,
        "region": REGION,
        "checks": [],
        "concurrency": [],
        "cleanup": "not_started",
        "nominal_s3_upload_mib": 21,
        "nominal_s3_download_mib": 26,
        "peak_s3_payload_mib": 13,
    }
    output = None
    status = 1
    try:
        if args.report is not None:
            output = args.report.open("x", encoding="utf-8")
        options = s3_options(*config(args))
        require(
            sys.platform.startswith("linux") or sys.platform == "win32",
            "La medición de memoria requiere Linux o Windows",
        )
        urls = database_urls(args.pg_port)
        with tempfile.TemporaryDirectory(prefix="atlantium-neon-validation-") as directory:
            env = child_env(directory, prefix, urls, options)
            cwd = Path.cwd()
            os.chdir(directory)
            try:
                for name in ("SECRET_KEY", "DATABASE_URL", "DATABASE_URL_SYNC"):
                    os.environ[name] = env[name]
                s3 = guarded_s3(prefix, **options)
            finally:
                os.chdir(cwd)
            require(inventory(s3, prefix) == (set(), set()), "El prefijo nuevo ya contiene datos")
            print(f"Prefijo de esta ejecución: {prefix}", file=sys.stderr, flush=True)
            try:
                migration = subprocess.run(
                    [sys.executable, str(Path(__file__).resolve()), "--_worker", "migrate"],
                    cwd=directory,
                    env={
                        **env,
                        "STORAGE_BACKEND": "local",
                        "AWS_ACCESS_KEY_ID": "",
                        "AWS_SECRET_ACCESS_KEY": "",
                    },
                    stdin=subprocess.DEVNULL,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                    timeout=90,
                )
                require(migration.returncode == 0, "Falló Alembic en la base local de pruebas")
                exercise(directory, env, s3, prefix, run_id, report)
            finally:
                report["cleanup"] = "pending"
                cleanup(s3, prefix)
                report["cleanup"] = "verified"
        status = 0
    except ValidationError as error:
        report["error"] = str(error)
    except KeyboardInterrupt:
        report["error"] = "Ejecución interrumpida"
        status = 130
    except Exception as error:
        # Never output SDK exceptions, URLs, request headers, payloads or credentials.
        report["error"] = type(error).__name__

    report["result"] = "passed" if status == 0 else "failed"
    encoded = json.dumps(report, ensure_ascii=True, indent=2)
    if output is not None:
        with output:
            output.write(encoded + "\n")
    print(encoded)
    return status


if __name__ == "__main__":
    logging.disable(logging.CRITICAL)
    if sys.argv[1:2] == ["--_worker"]:
        try:
            worker(sys.argv[2], int(sys.argv[3]) if len(sys.argv) > 3 else None)
        except Exception:
            sys.exit(1)
    else:
        sys.exit(main())
