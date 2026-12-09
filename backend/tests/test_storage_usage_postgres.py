"""Consistencia del informe de uso en PostgreSQL con escrituras concurrentes."""
import asyncio
import os
import uuid

import pytest
from sqlalchemy import delete
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.db.base import Base
from app.models.document import Document
from app.models.user import User
from app.services import quota_service


@pytest.mark.asyncio
async def test_report_breakdown_always_matches_total_under_concurrent_writes():
    raw = os.environ.get("ATLANTIUM_STORAGE_TEST_POSTGRES")
    if not raw:
        pytest.skip("Requiere PostgreSQL aislado y ATLANTIUM_STORAGE_TEST_POSTGRES")
    url = make_url(raw)
    assert url.host in {"127.0.0.1", "::1"} and url.database == "atlantium_storage_test"
    engine = create_async_engine(raw)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    sessions = async_sessionmaker(engine, expire_on_commit=False, autoflush=False)
    try:
        async with sessions() as db:
            user = User(email=f"{uuid.uuid4().hex}@t.local", hashed_password="x",
                        username="u" + uuid.uuid4().hex[:10])
            db.add(user)
            await db.commit()
            user_id = user.id

        stop = asyncio.Event()

        async def writer():
            index = 0
            while not stop.is_set():
                async with sessions() as db:
                    db.add(Document(user_id=user_id, filename="w", size_bytes=7,
                                    storage_path=f"w/{index}", storage_backend="local"))
                    await db.commit()
                    if index % 3 == 0:
                        await db.execute(delete(Document).where(Document.user_id == user_id))
                        await db.commit()
                index += 1

        task = asyncio.create_task(writer())
        try:
            for _ in range(150):
                async with sessions() as db:
                    snapshot, parts = await quota_service.get_usage_report(db, user_id)
                assert (
                    parts.documents_bytes + parts.chat_bytes + parts.classes_bytes
                    == snapshot.user_committed_bytes
                )
        finally:
            stop.set()
            await task
    finally:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.drop_all)
        await engine.dispose()
