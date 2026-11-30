"""Gestor de conexiones en tiempo real (WebSocket) por usuario."""

from __future__ import annotations

import asyncio
import json
import uuid
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any


@dataclass(eq=False)
class Connection:
    token_version: int
    queue: asyncio.Queue[str | None] = field(default_factory=lambda: asyncio.Queue(maxsize=100))
    revoked: bool = False


class ConnectionManager:
    """Mantene las conexiones WS activas por usuario y emite eventos de sincronizacion."""

    def __init__(self) -> None:
        self._subs: dict[uuid.UUID, set[Connection]] = {}

    def connect(self, user_id: uuid.UUID, token_version: int) -> Connection:
        connection = Connection(token_version)
        self._subs.setdefault(user_id, set()).add(connection)
        return connection

    def disconnect(self, user_id: uuid.UUID, connection: Connection) -> None:
        subs = self._subs.get(user_id)
        if not subs:
            return
        subs.discard(connection)
        if not subs:
            self._subs.pop(user_id, None)

    def revoke_older(self, user_id: uuid.UUID, token_version: int) -> None:
        for connection in self._subs.get(user_id, ()):
            if connection.token_version < token_version and not connection.revoked:
                connection.revoked = True
                # Pending data also wakes the socket. The revoked flag takes priority.
                if connection.queue.empty():
                    connection.queue.put_nowait(None)

    def is_online(self, user_id: uuid.UUID) -> bool:
        """True only while at least one authenticated WebSocket is connected."""
        return bool(self._subs.get(user_id))

    def notify(self, user_id: uuid.UUID, event: str, data: Any = None) -> None:
        """Avisa a todos los dispositivos conectados de un cambio de datos."""
        payload = json.dumps(
            {"event": event, "data": data or {}, "at": datetime.now(tz=UTC).isoformat()}
        )
        for connection in self._subs.get(user_id, ()):
            if connection.revoked:
                continue
            try:
                connection.queue.put_nowait(payload)
            except asyncio.QueueFull:
                pass  # cliente lento; reconectara


manager = ConnectionManager()


def notify(user_id: uuid.UUID, event: str, data: Any = None) -> None:
    manager.notify(user_id, event, data)
