"""Endpoint WebSocket de sincronizacion en tiempo real."""

from __future__ import annotations

import asyncio
import json
import time
import uuid
from datetime import UTC, datetime, timedelta

from anyio import CancelScope
from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from sqlalchemy import or_, select, update

from app.core.config import settings
from app.core.security import decode_access_token
from app.db.session import AsyncSessionLocal
from app.models.chat import ChatMember
from app.models.user import User
from app.services.realtime import manager

router = APIRouter(tags=["realtime"])

_KEEPALIVE_SECONDS = 15
_PRESENCE_CHECKPOINT_INTERVAL = timedelta(minutes=1)
_AUTH_TIMEOUT_SECONDS = 5.0
_MAX_AUTH_MESSAGE_BYTES = 4096


async def _safe_close(websocket: WebSocket, code: int = 1008) -> None:
    try:
        await websocket.close(code=code)
    except (RuntimeError, WebSocketDisconnect):
        pass


async def _authenticate_token(raw_token: str) -> tuple[uuid.UUID, int, float] | None:
    if not raw_token or not raw_token.strip():
        return None
    try:
        payload = decode_access_token(raw_token)
        user_id = uuid.UUID(str(payload.get("sub")))
        token_version = int(payload.get("ver", 0) or 0)
        exp_raw = payload.get("exp")
        if exp_raw is None:
            return None
        expires_at = float(exp_raw)
    except Exception:  # noqa: BLE001
        return None

    if time.time() >= expires_at:
        return None

    async with AsyncSessionLocal() as session:
        user = await session.get(User, user_id)
    # Igual que en las rutas REST: reset/cierre forzado/suspensión invalidan el WebSocket.
    if user is None or user.is_suspended or token_version != int(user.token_version or 0):
        return None
    return user_id, token_version, expires_at


async def _receive_auth_token(websocket: WebSocket) -> str | None:
    try:
        message = await asyncio.wait_for(
            websocket.receive(), timeout=_AUTH_TIMEOUT_SECONDS
        )
    except (TimeoutError, WebSocketDisconnect, RuntimeError):
        return None
    if message.get("type") != "websocket.receive":
        return None
    raw_text = message.get("text")
    if not isinstance(raw_text, str):
        return None
    if len(raw_text.encode("utf-8")) > _MAX_AUTH_MESSAGE_BYTES:
        return None
    try:
        data = json.loads(raw_text)
    except (ValueError, TypeError):
        return None
    if not isinstance(data, dict) or data.get("type") != "auth":
        return None
    raw_token = data.get("token")
    if not isinstance(raw_token, str) or not raw_token.strip():
        return None
    return raw_token


async def _check_session_and_checkpoint_presence(user_id: uuid.UUID, token_version: int) -> bool:
    now = datetime.now(tz=UTC)
    cutoff = now - _PRESENCE_CHECKPOINT_INTERVAL
    stale = or_(User.last_seen_at.is_(None), User.last_seen_at <= cutoff)
    current_session = (
        User.id == user_id,
        User.token_version == token_version,
        User.is_suspended.is_(False),
    )
    async with AsyncSessionLocal() as session:
        needs_checkpoint = await session.scalar(select(stale).where(*current_session))
        if needs_checkpoint is None:
            return False
        if needs_checkpoint:
            # Recheck on write so concurrent sockets cannot overwrite a newer timestamp.
            await session.execute(update(User).where(*current_session, stale).values(last_seen_at=now))
            await session.commit()
    return True


async def _presence_changed(user_id: uuid.UUID, *, token_version: int | None = None) -> bool:
    now = datetime.now(tz=UTC)
    async with AsyncSessionLocal() as session:
        user = await session.get(User, user_id)
        if (
            user is None
            or user.is_suspended
            or (token_version is not None and token_version != int(user.token_version or 0))
        ):
            return False
        user.last_seen_at = now
        await session.commit()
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
async def websocket_endpoint(websocket: WebSocket) -> None:
    """Sincroniza la UI de todos los dispositivos ante cualquier cambio de datos."""
    if not settings.realtime_enabled or "token" in websocket.query_params:
        await websocket.close(code=1008)
        return

    await websocket.accept()
    raw_token = await _receive_auth_token(websocket)
    if raw_token is None:
        await _safe_close(websocket, code=1008)
        return
    auth = await _authenticate_token(raw_token)
    if auth is None:
        await _safe_close(websocket, code=1008)
        return

    user_id, token_version, expires_at = auth
    connection = manager.connect(user_id, token_version)
    receiver = None
    queued = None
    try:
        # The initial presence read also covers rotation during the handshake.
        if time.time() >= expires_at or not await _presence_changed(
            user_id, token_version=token_version
        ):
            await _safe_close(websocket, code=1008)
            return
        await websocket.send_text('{"event":"authenticated"}')
        receiver = asyncio.create_task(websocket.receive_text())
        queued = asyncio.create_task(connection.queue.get())
        loop = asyncio.get_running_loop()
        heartbeat_at = loop.time() + _KEEPALIVE_SECONDS
        while True:
            remaining_expiry = expires_at - time.time()
            if remaining_expiry <= 0 or connection.revoked:
                await _safe_close(websocket, code=1008)
                return
            wait_timeout = max(0.0, min(heartbeat_at - loop.time(), remaining_expiry))
            done, _ = await asyncio.wait(
                {receiver, queued},
                timeout=wait_timeout,
                return_when=asyncio.FIRST_COMPLETED,
            )
            if connection.revoked or time.time() >= expires_at:
                await _safe_close(websocket, code=1008)
                return
            if receiver in done:
                receiver.result()  # observes disconnect immediately, not only on next ping
                receiver = asyncio.create_task(websocket.receive_text())
            # Traffic must not extend the deadline for checking other workers' commits.
            if loop.time() >= heartbeat_at:
                if time.time() >= expires_at or connection.revoked:
                    await _safe_close(websocket, code=1008)
                    return
                valid = await _check_session_and_checkpoint_presence(user_id, token_version)
                if not valid or connection.revoked or time.time() >= expires_at:
                    await _safe_close(websocket, code=1008)
                    return
                heartbeat_at = loop.time() + _KEEPALIVE_SECONDS
                await websocket.send_text('{"event":"ping"}')
            if connection.revoked or time.time() >= expires_at:
                await _safe_close(websocket, code=1008)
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
