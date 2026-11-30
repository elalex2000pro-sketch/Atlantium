"""Endpoint WebSocket de sincronizacion en tiempo real."""

from __future__ import annotations

import asyncio
import uuid
from datetime import UTC, datetime

from anyio import CancelScope
from fastapi import APIRouter, Query, WebSocket, WebSocketDisconnect
from sqlalchemy import select

from app.core.config import settings
from app.core.security import decode_access_token
from app.db.session import AsyncSessionLocal
from app.models.chat import ChatMember
from app.models.user import User
from app.services.realtime import manager

router = APIRouter(tags=["realtime"])

_KEEPALIVE_SECONDS = 15


async def _presence_changed(
    user_id: uuid.UUID, broadcast: bool = True, *, token_version: int | None = None,
) -> bool:
    now = datetime.now(tz=UTC)
    async with AsyncSessionLocal() as session:
        user = await session.get(User, user_id)
        if user is None or (token_version is not None and token_version != int(user.token_version or 0)):
            return False
        user.last_seen_at = now
        await session.commit()
        if not broadcast:
            return True
        conversations = select(ChatMember.conversation_id).where(ChatMember.user_id == user_id)
        peers = (
            (
                await session.execute(
                    select(ChatMember.user_id)
                    .where(
                        ChatMember.conversation_id.in_(conversations), ChatMember.user_id != user_id
                    )
                    .distinct()
                )
            )
            .scalars()
            .all()
        )
    for peer in peers:
        manager.notify(
            peer,
            "chat",
            {
                "action": "presence",
                "user_id": str(user_id),
                "online": manager.is_online(user_id),
                "last_seen_at": now.isoformat(),
            },
        )
    return True


@router.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket, token: str = Query(...)) -> None:
    """Sincroniza la UI de todos los dispositivos ante cualquier cambio de datos."""
    if not settings.realtime_enabled:
        await websocket.close(code=1008)
        return

    # Autenticacion por token (el navegador no envia cabeceras de autorizacion en WS).
    try:
        payload = decode_access_token(token)
        user_id = uuid.UUID(str(payload.get("sub")))
        token_version = int(payload.get("ver", 0) or 0)
    except Exception:  # noqa: BLE001
        await websocket.close(code=1008)
        return

    async with AsyncSessionLocal() as session:
        user = await session.get(User, user_id)
    # Igual que en las rutas REST: un reset de contrasena invalida los tokens
    # anteriores tambien para el WebSocket.
    if user is None or token_version != int(user.token_version or 0):
        await websocket.close(code=1008)
        return

    await websocket.accept()
    connection = manager.connect(user_id, token_version)
    receiver = None
    queued = None
    try:
        # The initial presence read also covers rotation during the handshake.
        if not await _presence_changed(user_id, token_version=token_version):
            await websocket.close(code=1008)
            return
        receiver = asyncio.create_task(websocket.receive_text())
        queued = asyncio.create_task(connection.queue.get())
        loop = asyncio.get_running_loop()
        heartbeat_at = loop.time() + _KEEPALIVE_SECONDS
        while True:
            done, _ = await asyncio.wait(
                {receiver, queued},
                timeout=max(0, heartbeat_at - loop.time()),
                return_when=asyncio.FIRST_COMPLETED,
            )
            if connection.revoked:
                await websocket.close(code=1008)
                return
            if receiver in done:
                receiver.result()  # observes disconnect immediately, not only on next ping
                receiver = asyncio.create_task(websocket.receive_text())
            # Traffic must not extend the deadline for checking other workers' commits.
            if loop.time() >= heartbeat_at:
                valid = await _presence_changed(user_id, broadcast=False, token_version=token_version)
                if not valid or connection.revoked:
                    await websocket.close(code=1008)
                    return
                heartbeat_at = loop.time() + _KEEPALIVE_SECONDS
                await websocket.send_text('{"event":"ping"}')
            if connection.revoked:
                await websocket.close(code=1008)
                return
            if queued in done:
                payload = queued.result()
                if payload is not None:
                    await websocket.send_text(payload)
                queued = asyncio.create_task(connection.queue.get())
    except WebSocketDisconnect:
        pass
    finally:
        manager.disconnect(user_id, connection)
        for task in (receiver, queued):
            if task is not None:
                task.cancel()
        # ASGI request cancellation must not interrupt presence bookkeeping.
        with CancelScope(shield=True):
            await asyncio.gather(
                *(task for task in (receiver, queued) if task), return_exceptions=True
            )
            if not manager.is_online(user_id):
                await _presence_changed(user_id)
