"""Ensayo HTTP local del piloto. Solo cuentas sintéticas y almacenamiento temporal.

Ejecutar desde backend con python tests/pilot_capacity.py. Se puede usar una base
PostgreSQL local, vacía y migrada mediante ATLANTIUM_PILOT_TEST_POSTGRES.
El ensayo respeta la cuota de diez registros por minuto y no llama a producción.
"""

import asyncio
import hashlib
import json
import math
import multiprocessing
import os
import socket
import sys
import tempfile
import time
import uuid
from pathlib import Path

import httpx
import uvicorn
from sqlalchemy import text
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import create_async_engine

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

MIB = 1024 * 1024


async def validate_database(raw):
    url = make_url(raw)
    if (url.drivername != "postgresql+asyncpg" or url.host not in ("127.0.0.1", "::1")
            or url.database != "atlantium_pilot_test" or url.query):
        raise ValueError("Se requiere una base PostgreSQL local llamada atlantium_pilot_test")
    engine = create_async_engine(url)
    try:
        async with engine.connect() as conn:
            if await conn.scalar(text("SELECT count(*) FROM users")):
                raise ValueError("La base temporal de prueba debe estar vacía")
    finally:
        await engine.dispose()


async def accounts(client):
    result = []
    for n in range(20):
        if n == 10:
            await asyncio.sleep(61)
        response = await client.post("auth/register", json={
            "email": f"pilot-{uuid.uuid4()}@example.com",
            "full_name": f"Estudiante {n}",
            "password": f"Piloto-{uuid.uuid4()}",
        })
        headers = {"Authorization": "Bearer " + response.raise_for_status().json()["access_token"]}
        me = (await client.get("auth/me", headers=headers)).raise_for_status().json()
        result.append((headers, me["id"]))
    return result


async def measure(client, users):
    durations = []

    async def session(headers, user_id):
        async def call(method, route, **kwargs):
            start = time.perf_counter()
            response = await client.request(method, route, headers=headers, **kwargs)
            durations.append((time.perf_counter() - start) * 1000)
            response.raise_for_status()
            return response.json() if response.status_code != 204 else None

        for n in range(3):
            title = f"Ejercicio {n}"
            task = await call("POST", "tasks", json={"title": title, "estimated_minutes": 30})
            assert task["user_id"] == user_id
            await call("GET", "courses")
            await call("GET", "notebooks")
            tasks = await call("GET", "tasks")
            assert any(row["id"] == task["id"] and row["title"] == title for row in tasks)
            assert all(row["user_id"] == user_id for row in tasks)
            usage = await call("GET", "files/usage")
            assert usage["used_bytes"] == 0
            await call("DELETE", "tasks/" + task["id"])

    start = time.perf_counter()
    await asyncio.gather(*(session(*user) for user in users))
    seconds = time.perf_counter() - start
    durations.sort()
    assert len(durations) == len(users) * 18
    return {
        "clients": len(users), "requests": len(durations), "elapsed_s": round(seconds, 2),
        "requests_per_second": round(len(durations) / seconds, 1),
        **{f"p{p}_ms": round(durations[math.ceil(p * len(durations) / 100) - 1], 1)
           for p in (50, 95, 100)},
    }


def pdf_sample(file, size):
    """Una página en blanco con relleno. Mide transporte, no coste de renderizado."""
    file.write(b"%PDF-1.4\n")
    offsets = []
    for obj in (b"/Type/Catalog/Pages 2 0 R", b"/Type/Pages/Count 1/Kids[3 0 R]",
                b"/Type/Page/Parent 2 0 R/MediaBox[0 0 300 300]/Resources<<>>"):
        offsets.append(file.tell())
        file.write(f"{len(offsets)} 0 obj\n<<".encode() + obj + b">>\nendobj\n")
    start = size - 200
    while file.tell() < start:
        file.write(b"\n" * min(MIB, start - file.tell()))
    file.write(b"xref\n0 4\n0000000000 65535 f \n")
    for pos in offsets:
        file.write(f"{pos:010} 00000 n \n".encode())
    file.write(f"trailer\n<</Size 4/Root 1 0 R>>\nstartxref\n{start}\n%%EOF\n".encode())
    file.write(b"\n" * (size - file.tell()))
    file.seek(0)
    digest = hashlib.file_digest(file, "sha256").digest()
    file.seek(0)
    return digest


async def upload_in_chunks(client, headers, file, size):
    """Reanudar desde el progreso confirmado por la API, igual que hace el navegador."""
    first = await client.post("files/uploads", headers={**headers, "Idempotency-Key": uuid.uuid4().hex}, json={
        "filename": "sample.pdf", "size_bytes": size, "content_type": "application/pdf",
    })
    session = first.raise_for_status().json()
    url = "files/uploads/" + session["id"]
    chunk_size = session["chunk_size"]
    assert 0 < chunk_size < size
    index = received = 0
    while received < size:
        part = file.read(chunk_size)
        assert part
        response = await client.put(
            f"{url}/chunk?index={index}", content=part,
            headers={**headers, "Content-Type": "application/octet-stream"},
        )
        received += len(part)
        index += 1
        assert response.raise_for_status().json()["received_bytes"] == received
        if index == 1:
            resumed = (await client.get(url, headers=headers)).raise_for_status().json()
            assert resumed["received_bytes"] == received
            file.seek(resumed["received_bytes"])
    document = (await client.post(url + "/complete", headers=headers)).raise_for_status().json()
    retry = (await client.post(url + "/complete", headers=headers)).raise_for_status().json()
    assert retry["id"] == document["id"]
    return document, index


async def file_roundtrip(client, headers, size, *, chunked):
    async def usage():
        return (await client.get("files/usage", headers=headers)).raise_for_status().json()

    before = await usage()
    assert before["max_file_bytes"] >= size and before["available_bytes"] >= size
    with tempfile.TemporaryFile() as file:
        expected = pdf_sample(file, size)
        start = time.perf_counter()
        if chunked:
            document, parts = await upload_in_chunks(client, headers, file, size)
        else:
            response = await client.post("files", headers=headers, files={"file": ("sample.pdf", file, "application/pdf")})
            document, parts = response.raise_for_status().json(), 1
        upload_seconds = time.perf_counter() - start
    path = "files/" + document["id"]
    assert (await usage())["used_bytes"] - before["used_bytes"] == size
    received = hashlib.sha256()
    start = time.perf_counter()
    async with client.stream("GET", path + "/download", headers=headers) as stream:
        stream.raise_for_status()
        async for part in stream.aiter_bytes():
            received.update(part)
    elapsed = time.perf_counter() - start
    assert received.digest() == expected
    (await client.delete(path, headers=headers)).raise_for_status()
    assert await usage() == before
    return {
        "size_mib": size // MIB, "chunks": parts, "upload_s": round(upload_seconds, 2),
        "download_s": round(elapsed, 2), "integrity": True, "quota_restored": True,
    }


def serve(tmp, database, sock, ready, stop):
    """Separar la memoria de la API de los búferes del generador de carga."""
    # El proceso padre reserva stdout para el informe JSON.
    sys.stdout = sys.stderr
    os.environ["AUTOPILOT_TEST_DIR"] = tmp
    from chat_test_server import create_test_app

    app = create_test_app(Path(tmp), database_url=database)
    server = uvicorn.Server(uvicorn.Config(app, log_level="warning", access_log=False))

    async def run():
        runner = asyncio.create_task(server.serve(sockets=[sock]))
        try:
            while not stop.is_set() and not runner.done():
                if server.started and not ready.is_set():
                    ready.set()
                await asyncio.sleep(0.1)
        finally:
            server.should_exit = True
            await runner

    asyncio.run(run())
    if sys.platform.startswith("linux"):
        import resource
        peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
        (Path(tmp) / "peak-kib").write_text(str(peak))


async def main():
    database = os.environ.get("ATLANTIUM_PILOT_TEST_POSTGRES")
    if database:
        await validate_database(database)
    test_url = database or "postgresql+asyncpg://localhost/atlantium_pilot_test"
    os.environ.update({
        "DATABASE_URL": test_url, "DATABASE_URL_SYNC": test_url.replace("+asyncpg", "+psycopg2"),
        "ENABLE_SCHEDULER": "false", "STORAGE_BACKEND": "local", "MAX_UPLOAD_MB": "200",
        "STORAGE_MAX_USER_MB": "500", "STORAGE_MAX_PROJECT_MB": "4096", "UPLOAD_CHUNK_MB": "25",
        "ENVIRONMENT": "development", "ADMIN_EMAILS": "", "GOOGLE_SHEETS_CREDENTIALS_JSON": "",
        "GOOGLE_SHEETS_SPREADSHEET_ID": "", "GOOGLE_CLIENT_ID": "", "GOOGLE_CLIENT_SECRET": "",
        "SECRET_KEY": uuid.uuid4().hex + uuid.uuid4().hex,
    })
    from app.services.quota_service import get_storage_limits

    with tempfile.TemporaryDirectory() as tmp, socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
        context = multiprocessing.get_context("spawn")
        ready, stop = context.Event(), context.Event()
        runner = context.Process(target=serve, args=(tmp, database, sock, ready, stop))
        runner.start()
        try:
            async with asyncio.timeout(30):
                while not ready.is_set():
                    if not runner.is_alive():
                        raise RuntimeError("La API de prueba no arrancó")
                    await asyncio.sleep(0.1)
            async with httpx.AsyncClient(base_url=f"http://127.0.0.1:{port}/api/v1/", timeout=120, trust_env=False) as client:
                health = await client.get(f"http://127.0.0.1:{port}/health")
                assert health.raise_for_status().json()["environment"] == "isolated-chat-test"
                limits = get_storage_limits()
                users = await accounts(client)
                result = {
                    "database": "postgresql" if database else "sqlite",
                    "limits_mib": {
                        "file": limits.max_file_bytes // MIB,
                        "user": limits.max_user_bytes // MIB,
                        "project": limits.max_project_bytes // MIB,
                    },
                    "waves": [await measure(client, users[:count]) for count in (5, 10, 20)],
                    "files": [await file_roundtrip(client, users[0][0], mib * MIB, chunked=(mib == 200))
                              for mib in (50, 200)],
                }
        finally:
            stop.set()
            runner.join(15)
            if runner.is_alive():
                runner.terminate()
                runner.join(10)
        if runner.exitcode != 0:
            raise RuntimeError("La API del ensayo no terminó correctamente")
        if sys.platform.startswith("linux"):
            result["peak_rss_api_mib"] = round(int((Path(tmp) / "peak-kib").read_text()) / 1024, 1)
        print(json.dumps(result, indent=2))


if __name__ == "__main__":
    asyncio.run(main())
