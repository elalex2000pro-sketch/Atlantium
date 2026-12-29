"""Chat: conversaciones privadas y grupales, adjuntos y avisos en tiempo real."""

from __future__ import annotations

import unicodedata
import uuid
from datetime import UTC, datetime
from typing import Annotated, Literal

from fastapi import APIRouter, File, Form, HTTPException, Query, Request, Response, UploadFile, status
from sqlalchemy import case, func, literal, literal_column, or_, select, tuple_, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import aliased

from app.api import storage
from app.api.deps import CurrentUser, DbSession
from app.core.logging import get_logger
from app.core.text import normalize_filename
from app.models.chat import ChatConversation, ChatMember, ChatMessage
from app.models.user import User
from app.schemas.chat import (
    ChatAttachmentRead,
    ChatConversationCreate,
    ChatConversationRead,
    ChatInvite,
    ChatMemberRead,
    ChatMessageRead,
    ChatSearchConversation,
    ChatSearchMessage,
    ChatSearchPage,
    ChatUserRead,
)
from app.services import object_lifecycle, storage_service
from app.services.realtime import manager, notify

router = APIRouter(prefix="/chat", tags=["chat"])
logger = get_logger(__name__)

MAX_ATTACHMENT_MB = 25
_ALLOWED_ATTACHMENTS = {
    "pdf",
    "png",
    "jpg",
    "jpeg",
    "gif",
    "webp",
    "txt",
    "md",
    "csv",
    "doc",
    "docx",
    "ppt",
    "pptx",
    "xls",
    "xlsx",
}


# --------------------------------------------------------------------- utils


def _display_name(user: User) -> str:
    return (user.full_name or "").strip() or (user.username or user.email.split("@")[0])


def _user_read(user: User) -> ChatUserRead:
    return ChatUserRead(
        id=user.id,
        username=user.username,
        display_name=_display_name(user),
        is_verified=bool(user.is_verified),
        online=manager.is_online(user.id),
        last_seen_at=user.last_seen_at,
    )


def _attachment_read(message: ChatMessage) -> ChatAttachmentRead | None:
    if not message.attachment_path or not message.attachment_name:
        return None
    return ChatAttachmentRead(
        name=message.attachment_name,
        content_type=message.attachment_type or "application/octet-stream",
        size_bytes=message.attachment_size or 0,
    )


def _message_read(message: ChatMessage, sender: User) -> ChatMessageRead:
    return ChatMessageRead(
        id=message.id,
        conversation_id=message.conversation_id,
        sender_id=message.sender_id,
        sender_name=_display_name(sender),
        sender_username=sender.username,
        sender_verified=bool(sender.is_verified),
        content=message.content,
        attachment=_attachment_read(message),
        status=(message.status if message.status in ("sent", "delivered", "read") else "sent"),
        created_at=message.created_at,
    )


def _at_or_after(watermark: datetime | None, created: datetime) -> bool:
    if watermark is None:
        return False
    # SQLite test snapshots use naive UTC; PostgreSQL returns aware values.
    watermark = watermark.replace(tzinfo=UTC) if watermark.tzinfo is None else watermark
    created = created.replace(tzinfo=UTC) if created.tzinfo is None else created
    return watermark >= created


async def _advance_status(
    db: DbSession,
    conversation_id: uuid.UUID,
    reader_id: uuid.UUID,
    new_status: str,
) -> dict[uuid.UUID, list[uuid.UUID]]:
    """Sube el estado de los mensajes ajenos. Nunca retrocede un tick."""
    allowed = ("sent",) if new_status == "delivered" else ("sent", "delivered")
    messages = list(
        (
            await db.execute(
                select(ChatMessage).where(
                    ChatMessage.conversation_id == conversation_id,
                    ChatMessage.sender_id != reader_id,
                    ChatMessage.status.in_(allowed),
                )
            )
        ).scalars()
    )
    by_sender: dict[uuid.UUID, list[uuid.UUID]] = {}
    members = list(
        (
            await db.execute(
                select(ChatMember).where(ChatMember.conversation_id == conversation_id)
            )
        ).scalars()
    )
    for message in messages:
        recipients = [member for member in members if member.user_id != message.sender_id]
        if not recipients or not all(
            _at_or_after(
                member.last_read_at if new_status == "read" else member.last_delivered_at,
                message.created_at,
            )
            for member in recipients
        ):
            continue
        message.status = new_status
        by_sender.setdefault(message.sender_id, []).append(message.id)
    return by_sender


def _notify_status(
    conversation_id: uuid.UUID,
    new_status: str,
    by_sender: dict[uuid.UUID, list[uuid.UUID]],
) -> None:
    """Avisa a cada emisor de los mensajes que acaban de cambiar de estado."""
    for sender_id, message_ids in by_sender.items():
        notify(
            sender_id,
            "chat",
            {
                "conversation_id": str(conversation_id),
                "action": "status",
                "status": new_status,
                "message_ids": [str(message_id) for message_id in message_ids],
            },
        )


async def _require_member(
    db: DbSession,
    conversation_id: uuid.UUID,
    user_id: uuid.UUID,
    *,
    lock: bool = False,
    visible: bool = False,
) -> tuple[ChatConversation, ChatMember]:
    statement = select(ChatConversation).where(ChatConversation.id == conversation_id)
    if lock:
        # Ordena los recibos y los cambios de visibilidad respecto a los envíos.
        statement = statement.with_for_update()
    conversation = (await db.execute(statement)).scalar_one_or_none()
    if conversation is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Conversacion no encontrada"
        )
    member = (
        await db.execute(
            select(ChatMember).where(
                ChatMember.conversation_id == conversation_id,
                ChatMember.user_id == user_id,
            )
        )
    ).scalar_one_or_none()
    if member is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="No perteneces a esta conversacion",
        )
    if visible and member.hidden_at is not None:
        raise HTTPException(status_code=404, detail="Conversación oculta")
    return conversation, member


async def _resolve_users(
    db: DbSession,
    member_ids: list[uuid.UUID],
    usernames: list[str],
    exclude_id: uuid.UUID,
) -> list[User]:
    """Acepta ids o @usuarios y devuelve los usuarios encontrados sin duplicados."""
    found: dict[uuid.UUID, User] = {}

    if member_ids:
        rows = await db.execute(select(User).where(User.id.in_(set(member_ids))))
        for user in rows.scalars():
            found[user.id] = user

    cleaned = [name.strip().lstrip("@").lower() for name in usernames if name.strip()]
    if cleaned:
        rows = await db.execute(select(User).where(func.lower(User.username).in_(cleaned)))
        for user in rows.scalars():
            found[user.id] = user

    return [user for user in found.values() if user.id != exclude_id]


async def _conversations_read_batch(
    db: DbSession, conversations: list[ChatConversation], viewer_id: uuid.UUID
) -> list[ChatConversationRead]:
    """Serializa conversaciones en un numero constante de consultas (evita N+1)."""
    if not conversations:
        return []

    conv_ids = [conversation.id for conversation in conversations]

    # 1. Miembros de todas las conversaciones solicitadas.
    members_rows = (
        await db.execute(select(ChatMember).where(ChatMember.conversation_id.in_(conv_ids)))
    ).scalars()
    members_by_conv: dict[uuid.UUID, list[ChatMember]] = {cid: [] for cid in conv_ids}
    all_user_ids: set[uuid.UUID] = set()
    for member in members_rows:
        members_by_conv.setdefault(member.conversation_id, []).append(member)
        all_user_ids.add(member.user_id)

    # 2. Usuarios implicados en una sola consulta.
    users: dict[uuid.UUID, User] = {}
    if all_user_ids:
        users = {
            user.id: user
            for user in (await db.execute(select(User).where(User.id.in_(all_user_ids)))).scalars()
        }

    # 3. Ultimo mensaje por conversacion mediante funcion ventana (SQLite y PostgreSQL).
    ranked_messages = (
        select(
            ChatMessage.id.label("msg_id"),
            func.row_number()
            .over(
                partition_by=ChatMessage.conversation_id,
                order_by=(ChatMessage.created_at.desc(), ChatMessage.id.desc()),
            )
            .label("rn"),
        )
        .where(ChatMessage.conversation_id.in_(conv_ids))
        .subquery()
    )
    last_messages_rows = (
        await db.execute(
            select(ChatMessage)
            .join(ranked_messages, ChatMessage.id == ranked_messages.c.msg_id)
            .where(ranked_messages.c.rn == 1)
        )
    ).scalars()
    last_message_by_conv = {msg.conversation_id: msg for msg in last_messages_rows}

    # 4. No leidos agrupados por conversacion segun last_read_at del viewer.
    viewer_member = aliased(ChatMember)
    unread_rows = (
        await db.execute(
            select(ChatMessage.conversation_id, func.count(ChatMessage.id))
            .join(
                viewer_member,
                (viewer_member.conversation_id == ChatMessage.conversation_id)
                & (viewer_member.user_id == viewer_id),
            )
            .where(
                ChatMessage.conversation_id.in_(conv_ids),
                ChatMessage.sender_id != viewer_id,
                or_(
                    viewer_member.last_read_at.is_(None),
                    ChatMessage.created_at > viewer_member.last_read_at,
                ),
            )
            .group_by(ChatMessage.conversation_id)
        )
    ).all()
    unread_by_conv = {cid: int(total or 0) for cid, total in unread_rows}

    results: list[ChatConversationRead] = []
    for conversation in conversations:
        conv_members = members_by_conv.get(conversation.id, [])
        conv_member_user_ids = {member.user_id for member in conv_members}
        last_message = last_message_by_conv.get(conversation.id)
        results.append(
            ChatConversationRead(
                id=conversation.id,
                kind=conversation.kind,
                title=conversation.title,
                members=[
                    ChatMemberRead(
                        user=_user_read(users[member.user_id]),
                        role=member.role,
                    )
                    for member in conv_members
                    if member.user_id in users
                ],
                last_message=(
                    _message_read(last_message, users[last_message.sender_id])
                    if (
                        last_message is not None
                        and last_message.sender_id in conv_member_user_ids
                        and last_message.sender_id in users
                    )
                    else None
                ),
                unread_count=unread_by_conv.get(conversation.id, 0),
                updated_at=conversation.updated_at,
            )
        )
    return results


async def _conversation_read(
    db: DbSession, conversation: ChatConversation, viewer_id: uuid.UUID
) -> ChatConversationRead:
    return (await _conversations_read_batch(db, [conversation], viewer_id))[0]


async def _restore_direct_members(
    db: DbSession, conversation_id: uuid.UUID, viewer_id: uuid.UUID, other_id: uuid.UUID
) -> None:
    """Recupera miembros antiguos y vuelve a mostrar el chat a quien lo abre."""
    await db.scalar(
        select(ChatConversation.id).where(ChatConversation.id == conversation_id).with_for_update()
    )
    for user_id in (viewer_id, other_id):
        found = (
            await db.execute(
                select(ChatMember.id).where(
                    ChatMember.conversation_id == conversation_id, ChatMember.user_id == user_id
                )
            )
        ).first()
        if found is None:
            try:
                async with db.begin_nested():
                    db.add(
                        ChatMember(conversation_id=conversation_id, user_id=user_id, role="member")
                    )
                    await db.flush()
            except IntegrityError:
                pass  # Another request restored exactly the same membership.
    _, membership = await _require_member(db, conversation_id, viewer_id)
    reopened = membership.hidden_at is not None
    membership.hidden_at = None
    await db.commit()
    if reopened:
        notify(viewer_id, "chat", {"conversation_id": str(conversation_id), "action": "visibility"})


# ------------------------------------------------------------------ personas


@router.get("/users", response_model=list[ChatUserRead])
async def search_users(
    current_user: CurrentUser,
    db: DbSession,
    q: str = Query("", max_length=80),
) -> list[ChatUserRead]:
    """Busca identificadores publicos; los correos privados no son contactos."""
    term = q.strip().lstrip("@").lower()
    if not term or not all(char.isascii() and (char.isalnum() or char == "_") for char in term):
        return []
    stmt = select(User).where(User.id != current_user.id)
    stmt = stmt.where(func.lower(User.username).startswith(term, autoescape=True))
    stmt = stmt.order_by(User.username.asc().nullslast(), User.full_name.asc().nullslast()).limit(
        10
    )
    rows = await db.execute(stmt)
    return [_user_read(user) for user in rows.scalars()]


# ------------------------------------------------------------ conversaciones


@router.get("/conversations", response_model=list[ChatConversationRead])
async def list_conversations(
    current_user: CurrentUser,
    db: DbSession,
    hidden: bool = False,
    include: uuid.UUID | None = None,
) -> list[ChatConversationRead]:
    """Conversaciones visibles u ocultas de la cuenta actual."""
    statement = (
        select(ChatConversation)
        .join(ChatMember)
        .where(
            ChatMember.user_id == current_user.id,
            ChatMember.hidden_at.is_not(None) if hidden else ChatMember.hidden_at.is_(None),
        )
    )
    conversations = list(
        (await db.scalars(statement.order_by(ChatConversation.updated_at.desc()).limit(100)))
    )
    # Una búsqueda puede abrir una conversación situada fuera de las 100 recientes.
    if include is not None and all(item.id != include for item in conversations):
        extra = await db.scalar(statement.where(ChatConversation.id == include))
        if extra is not None:
            conversations.append(extra)
    return await _conversations_read_batch(db, conversations, current_user.id)


@router.get("/conversations/{conversation_id}", response_model=ChatConversationRead)
async def get_conversation(conversation_id: uuid.UUID, current_user: CurrentUser, db: DbSession):
    conversation, _ = await _require_member(db, conversation_id, current_user.id, visible=True)
    return await _conversation_read(db, conversation, current_user.id)


@router.put("/conversations/{conversation_id}/hidden", status_code=204)
@router.delete("/conversations/{conversation_id}/hidden", status_code=204)
async def set_conversation_visibility(
    conversation_id: uuid.UUID, current_user: CurrentUser, db: DbSession, request: Request
):
    """Quita o devuelve el chat a la lista sin cambiar la pertenencia."""
    _, membership = await _require_member(db, conversation_id, current_user.id, lock=True)
    hidden = request.method == "PUT"
    membership.hidden_at = datetime.now(tz=UTC) if hidden else None
    await db.commit()
    notify(
        current_user.id,
        "chat",
        {"conversation_id": str(conversation_id), "action": "visibility", "hidden": hidden},
    )


@router.post(
    "/conversations",
    response_model=ChatConversationRead,
    status_code=status.HTTP_201_CREATED,
)
async def create_conversation(
    payload: ChatConversationCreate, current_user: CurrentUser, db: DbSession
) -> ChatConversationRead:
    """Crea un chat privado (reutiliza el existente) o un grupo con invitados."""
    invited = await _resolve_users(db, payload.member_ids, payload.usernames, current_user.id)

    if payload.kind == "direct":
        if len(invited) != 1:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Un chat privado es entre dos personas",
            )
        other_id = invited[0].id
        direct_key = ":".join(sorted([str(current_user.id), str(other_id)]))
        existing = (
            await db.execute(
                select(ChatConversation).where(ChatConversation.direct_key == direct_key)
            )
        ).scalar_one_or_none()
        if existing is not None:
            await _restore_direct_members(db, existing.id, current_user.id, other_id)
            return await _conversation_read(db, existing, current_user.id)
        conversation = ChatConversation(
            kind="direct", title=None, owner_id=None, direct_key=direct_key
        )
    else:
        title = (payload.title or "").strip()
        if not title:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="El grupo necesita un nombre",
            )
        if not invited:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invita al menos a una persona",
            )
        conversation = ChatConversation(kind="group", title=title[:200], owner_id=current_user.id)

    db.add(conversation)
    viewer_id = current_user.id
    try:
        await db.flush()
    except IntegrityError:
        await db.rollback()
        if payload.kind == "direct":
            existing = (
                await db.execute(
                    select(ChatConversation).where(ChatConversation.direct_key == direct_key)
                )
            ).scalar_one_or_none()
            if existing is not None:
                await _restore_direct_members(db, existing.id, viewer_id, other_id)
                return await _conversation_read(db, existing, viewer_id)
        raise
    db.add(
        ChatMember(
            conversation_id=conversation.id,
            user_id=current_user.id,
            role="owner" if conversation.kind == "group" else "member",
            last_read_at=datetime.now(tz=UTC),
        )
    )
    for user in invited:
        db.add(ChatMember(conversation_id=conversation.id, user_id=user.id, role="member"))
    await db.commit()
    await db.refresh(conversation)

    for user in [current_user, *invited]:
        notify(
            user.id,
            "chat",
            {"conversation_id": str(conversation.id), "action": "created"},
        )
    logger.info("Chat creado: %s (%s)", conversation.id, conversation.kind)
    return await _conversation_read(db, conversation, current_user.id)


@router.post(
    "/conversations/{conversation_id}/members",
    response_model=ChatConversationRead,
    status_code=status.HTTP_201_CREATED,
)
async def invite_member(
    conversation_id: uuid.UUID,
    payload: ChatInvite,
    current_user: CurrentUser,
    db: DbSession,
) -> ChatConversationRead:
    """Invita a una persona por @usuario (solo grupos y solo el propietario)."""
    conversation, membership = await _require_member(db, conversation_id, current_user.id)
    if conversation.kind != "group":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Los chats privados no admiten invitados",
        )
    if membership.role != "owner":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Solo el propietario puede invitar",
        )
    invited = await _resolve_users(db, [], [payload.username], current_user.id)
    if not invited:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No existe ese @usuario",
        )
    new_member = invited[0]
    already = (
        await db.execute(
            select(ChatMember).where(
                ChatMember.conversation_id == conversation.id,
                ChatMember.user_id == new_member.id,
            )
        )
    ).scalar_one_or_none()
    if already is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Esa persona ya esta en el grupo",
        )
    db.add(ChatMember(conversation_id=conversation.id, user_id=new_member.id, role="member"))
    await db.commit()
    notify(
        new_member.id,
        "chat",
        {"conversation_id": str(conversation.id), "action": "created"},
    )
    for member in (
        await db.execute(
            select(ChatMember.user_id).where(ChatMember.conversation_id == conversation.id)
        )
    ).scalars():
        notify(
            member,
            "chat",
            {"conversation_id": str(conversation.id), "action": "members"},
        )
    return await _conversation_read(db, conversation, current_user.id)


@router.delete(
    "/conversations/{conversation_id}/members/me",
    status_code=status.HTTP_204_NO_CONTENT,
)
async def leave_conversation(conversation_id: uuid.UUID, current_user: CurrentUser, db: DbSession):
    """Sale de la conversacion. Si queda vacia, se elimina con sus mensajes."""
    conversation, membership = await _require_member(db, conversation_id, current_user.id, lock=True)
    if conversation.kind == "direct":
        raise HTTPException(
            status_code=400, detail="Los chats privados conservan sus dos participantes"
        )
    await db.delete(membership)
    await db.flush()
    remaining = (
        await db.execute(
            select(func.count(ChatMember.id)).where(ChatMember.conversation_id == conversation.id)
        )
    ).scalar_one()
    if int(remaining) == 0:
        await db.delete(conversation)
    await db.commit()
    if int(remaining) == 0:
        await object_lifecycle.retry_cleanup(db)


@router.post("/conversations/{conversation_id}/read", status_code=status.HTTP_204_NO_CONTENT)
async def mark_read(
    conversation_id: uuid.UUID,
    current_user: CurrentUser,
    db: DbSession,
    through: Annotated[uuid.UUID | None, Query()] = None,
):
    """Marca la conversacion como leida y avisa al emisor con el doble tick azul."""
    _, membership = await _require_member(db, conversation_id, current_user.id, lock=True)
    cutoff = datetime.now(tz=UTC)
    if through is not None:
        cutoff = (
            await db.execute(
                select(ChatMessage.created_at).where(
                    ChatMessage.id == through, ChatMessage.conversation_id == conversation_id
                )
            )
        ).scalar_one_or_none()
        if cutoff is None:
            raise HTTPException(status_code=404, detail="Mensaje de referencia no encontrado")
    if not _at_or_after(membership.last_read_at, cutoff):
        membership.last_read_at = cutoff
    if not _at_or_after(membership.last_delivered_at, cutoff):
        membership.last_delivered_at = cutoff
    await db.flush()
    delivered = await _advance_status(db, conversation_id, current_user.id, "delivered")
    changed = await _advance_status(db, conversation_id, current_user.id, "read")
    await db.commit()
    _notify_status(conversation_id, "delivered", delivered)
    _notify_status(conversation_id, "read", changed)


@router.post(
    "/conversations/{conversation_id}/delivered",
    status_code=status.HTTP_204_NO_CONTENT,
)
async def mark_delivered(conversation_id: uuid.UUID, current_user: CurrentUser, db: DbSession):
    """Confirma que el mensaje llego al dispositivo del destinatario."""
    _, membership = await _require_member(db, conversation_id, current_user.id, lock=True)
    membership.last_delivered_at = datetime.now(tz=UTC)
    await db.flush()
    changed = await _advance_status(db, conversation_id, current_user.id, "delivered")
    await db.commit()
    _notify_status(conversation_id, "delivered", changed)


@router.post("/delivered", status_code=status.HTTP_204_NO_CONTENT)
async def mark_all_delivered(current_user: CurrentUser, db: DbSession):
    """Acknowledge receipt on connection/reconnection, even outside the chat view."""
    conversation_ids = list(
        (
            await db.execute(
                select(ChatMember.conversation_id)
                .where(ChatMember.user_id == current_user.id)
                .order_by(ChatMember.conversation_id)
            )
        ).scalars()
    )
    updates = []
    # Stable ordering prevents deadlocks when two reconnects share many chats.
    for conversation_id in conversation_ids:
        _, membership = await _require_member(db, conversation_id, current_user.id, lock=True)
        membership.last_delivered_at = datetime.now(tz=UTC)
        await db.flush()
        updates.append(
            (
                conversation_id,
                await _advance_status(db, conversation_id, current_user.id, "delivered"),
            )
        )
    await db.commit()
    for conversation_id, changed in updates:
        _notify_status(conversation_id, "delivered", changed)


@router.get("/conversations/{conversation_id}/presence", response_model=list[ChatUserRead])
async def conversation_presence(
    conversation_id: uuid.UUID, current_user: CurrentUser, db: DbSession
):
    await _require_member(db, conversation_id, current_user.id)
    rows = await db.execute(
        select(User)
        .join(ChatMember, ChatMember.user_id == User.id)
        .where(ChatMember.conversation_id == conversation_id, User.id != current_user.id)
    )
    return [_user_read(user) for user in rows.scalars()]


# ------------------------------------------------------------------- búsqueda


def _fold_search(text: str | None) -> str:
    return "".join(
        char for char in unicodedata.normalize("NFD", text or "")
        if not unicodedata.category(char).startswith("M")
    ).lower()


async def _search_contains(db: DbSession):
    """Prepara la misma búsqueda literal en PostgreSQL y en SQLite de pruebas."""
    if db.get_bind().dialect.name == "sqlite":
        connection = await db.connection()
        raw = await connection.get_raw_connection()
        await raw.driver_connection.create_function(
            "fold_chat_search", 1, _fold_search, deterministic=True
        )
        return lambda field, term: func.instr(func.fold_chat_search(field), term) > 0

    # PostgreSQL incluye normalización Unicode sin extensiones.
    marks = "[\u0300-\u036f\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\ufe20-\ufe2f]"

    def contains(field, term):
        folded = func.lower(func.regexp_replace(
            func.normalize(field, literal_column("NFD")).collate("C"), marks, "", "g",
        ).collate("default"))
        return func.strpos(folded, term) > 0

    return contains


def _search_display_name(db: DbSession):
    position = func.instr if db.get_bind().dialect.name == "sqlite" else func.strpos
    return func.coalesce(
        func.nullif(func.trim(User.full_name), ""),
        User.username,
        func.substr(User.email, 1, position(User.email, "@") - 1),
    )


def _search_title(db: DbSession, viewer_id: uuid.UUID):
    peer = aliased(ChatMember)
    direct_name = (
        select(_search_display_name(db))
        .select_from(peer)
        .join(User, peer.user_id == User.id)
        .where(peer.conversation_id == ChatConversation.id, peer.user_id != viewer_id)
        .order_by(peer.id)
        .limit(1)
        .correlate(ChatConversation)
        .scalar_subquery()
    )
    return case(
        (ChatConversation.kind == "group", func.coalesce(ChatConversation.title, "Grupo")),
        else_=func.coalesce(direct_name, "Chat privado"),
    )


def _visible_chats(viewer_id: uuid.UUID):
    return select(ChatMember.conversation_id).where(
        ChatMember.user_id == viewer_id, ChatMember.hidden_at.is_(None)
    )


async def _search_page(db: DbSession, statement, model, cursor, cursor_scope, limit):
    order = tuple_(model.created_at, model.id)
    if cursor is not None:
        # Keep the original DB timestamp precision across pages.
        cursor_time = await db.scalar(
            select(model.created_at).where(model.id == cursor, cursor_scope)
        )
        if cursor_time is None:
            raise HTTPException(404, "El cursor de búsqueda ya no está disponible")
        if db.get_bind().dialect.name == "sqlite":
            # Use the stored representation (SQLite may omit fractional seconds).
            cursor_time = select(model.created_at).where(model.id == cursor).scalar_subquery()
        statement = statement.where(order < tuple_(cursor_time, cursor))
    rows = (await db.execute(
        statement.order_by(model.created_at.desc(), model.id.desc()).limit(limit + 1)
    )).all()
    return rows[:limit], rows[limit - 1][0].id if len(rows) > limit else None


@router.get("/search/conversations", response_model=ChatSearchPage[ChatSearchConversation])
async def search_conversations(
    current_user: CurrentUser,
    db: DbSession,
    response: Response,
    q: str = Query(min_length=1, max_length=160),
    limit: int = Query(20, ge=1, le=50),
    cursor: uuid.UUID | None = None,
):
    response.headers["Cache-Control"] = "private, no-store"
    term = _fold_search(q.strip())
    if not term:
        return ChatSearchPage[ChatSearchConversation](results=[])

    contains = await _search_contains(db)
    title = _search_title(db, current_user.id)
    participant = aliased(ChatMember)
    participants_match = (
        select(participant.id)
        .join(User, participant.user_id == User.id)
        .where(
            participant.conversation_id == ChatConversation.id,
            or_(contains(_search_display_name(db), term), contains(literal("@").concat(User.username), term)),
        )
        .correlate(ChatConversation)
        .exists()
    )
    visible = ChatConversation.id.in_(_visible_chats(current_user.id))
    statement = select(ChatConversation, title).where(
        visible, or_(contains(title, term), participants_match)
    )
    rows, next_cursor = await _search_page(db, statement, ChatConversation, cursor, visible, limit)
    return ChatSearchPage[ChatSearchConversation](
        results=[ChatSearchConversation(id=chat.id, title=name) for chat, name in rows],
        next_cursor=next_cursor,
    )


@router.get("/search/messages", response_model=ChatSearchPage[ChatSearchMessage])
async def search_messages(
    current_user: CurrentUser,
    db: DbSession,
    response: Response,
    q: str = Query(min_length=1, max_length=160),
    conversation_id: uuid.UUID | None = None,
    limit: int = Query(20, ge=1, le=50),
    cursor: uuid.UUID | None = None,
):
    response.headers["Cache-Control"] = "private, no-store"
    visible = _visible_chats(current_user.id)
    if conversation_id is not None:
        await _require_member(db, conversation_id, current_user.id, visible=True)
        visible = visible.where(ChatMember.conversation_id == conversation_id)
    term = _fold_search(q.strip())
    if not term:
        return ChatSearchPage[ChatSearchMessage](results=[])

    contains = await _search_contains(db)
    allowed = ChatMessage.conversation_id.in_(visible)
    statement = (
        select(ChatMessage, User, _search_title(db, current_user.id))
        .join(ChatConversation, ChatConversation.id == ChatMessage.conversation_id)
        .join(User, User.id == ChatMessage.sender_id)
        .where(allowed, or_(contains(ChatMessage.content, term), contains(ChatMessage.attachment_name, term)))
    )
    rows, next_cursor = await _search_page(db, statement, ChatMessage, cursor, allowed, limit)
    return ChatSearchPage[ChatSearchMessage](
        results=[
            ChatSearchMessage(
                conversation=ChatSearchConversation(id=message.conversation_id, title=title),
                message=_message_read(message, sender),
            )
            for message, sender, title in rows
        ],
        next_cursor=next_cursor,
    )


@router.get(
    "/conversations/{conversation_id}/messages/{message_id}/context",
    response_model=list[ChatMessageRead],
)
async def message_context(
    conversation_id: uuid.UUID, message_id: uuid.UUID, current_user: CurrentUser, db: DbSession,
):
    """Devuelve el mensaje y hasta veinte mensajes a cada lado."""
    await _require_member(db, conversation_id, current_user.id, visible=True)
    statement = (
        select(ChatMessage, User)
        .join(User, User.id == ChatMessage.sender_id)
        .where(ChatMessage.conversation_id == conversation_id)
    )
    anchor = (await db.execute(statement.where(ChatMessage.id == message_id))).one_or_none()
    if anchor is None:
        raise HTTPException(404, "Mensaje de referencia no encontrado")

    order = tuple_(ChatMessage.created_at, ChatMessage.id)
    anchor_time = select(ChatMessage.created_at).where(ChatMessage.id == message_id).scalar_subquery()
    key = tuple_(anchor_time, message_id)
    previous = (await db.execute(
        statement.where(order < key).order_by(ChatMessage.created_at.desc(), ChatMessage.id.desc()).limit(20)
    )).all()
    following = (await db.execute(
        statement.where(order > key).order_by(ChatMessage.created_at, ChatMessage.id).limit(20)
    )).all()
    return [_message_read(message, sender) for message, sender in [*reversed(previous), anchor, *following]]


# ------------------------------------------------------------------ mensajes


@router.get(
    "/conversations/{conversation_id}/messages",
    response_model=list[ChatMessageRead],
)
async def list_messages(
    conversation_id: uuid.UUID,
    current_user: CurrentUser,
    db: DbSession,
    limit: int = Query(50, ge=1, le=200),
    before: Annotated[datetime | None, Query()] = None,
    after: Annotated[uuid.UUID | Literal["start"] | None, Query()] = None,
) -> list[ChatMessageRead]:
    """Historial reciente o una pagina ascendente posterior al mensaje `after`."""
    await _require_member(db, conversation_id, current_user.id)
    if before is not None and after is not None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Usa before o after, no ambos",
        )

    stmt = select(ChatMessage).where(ChatMessage.conversation_id == conversation_id)
    if after is not None:
        stmt = stmt.order_by(ChatMessage.created_at.asc(), ChatMessage.id.asc())
    if after is not None and after != "start":
        # Scope the cursor to the authorized conversation, including for members
        # who also belong to another conversation. Never expose a foreign cursor.
        cursor = (
            await db.execute(stmt.where(ChatMessage.id == after))
        ).scalar_one_or_none()
        if cursor is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Mensaje de referencia no encontrado",
            )
        stmt = stmt.where(
            (ChatMessage.created_at > cursor.created_at)
            | ((ChatMessage.created_at == cursor.created_at) & (ChatMessage.id > cursor.id))
        )
    elif after is None:
        if before is not None:
            stmt = stmt.where(ChatMessage.created_at < before)
        stmt = stmt.order_by(ChatMessage.created_at.desc(), ChatMessage.id.desc())
    stmt = stmt.limit(limit)
    messages = list((await db.execute(stmt)).scalars())
    if after is None:
        messages.reverse()
    if not messages:
        return []

    senders = {
        user.id: user
        for user in (
            await db.execute(select(User).where(User.id.in_({m.sender_id for m in messages})))
        ).scalars()
    }
    return [
        _message_read(message, senders[message.sender_id])
        for message in messages
        if message.sender_id in senders
    ]


async def _attachment_upload_info(upload: UploadFile) -> tuple[str, str, str, int]:
    filename = normalize_filename(upload.filename or "adjunto")
    extension = filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
    if extension not in _ALLOWED_ATTACHMENTS:
        raise HTTPException(400, "Formato de adjunto no permitido")
    size = await storage.upload_size(upload)
    if size > MAX_ATTACHMENT_MB * 1024 * 1024:
        raise HTTPException(413, f"El adjunto supera {MAX_ATTACHMENT_MB} MB")
    if not size:
        raise HTTPException(400, "El adjunto esta vacio")
    content_type = {
        "png": "image/png",
        "jpg": "image/jpeg",
        "jpeg": "image/jpeg",
        "gif": "image/gif",
        "webp": "image/webp",
        "pdf": "application/pdf",
    }.get(extension, "application/octet-stream")
    return filename[:300], extension, content_type, size


async def _record_message(
    db: DbSession, conversation: ChatConversation, message: ChatMessage
) -> None:
    # Se ejecuta con el bloqueo de la conversación, en la transacción del envío.
    await db.execute(
        update(ChatMember)
        .where(ChatMember.conversation_id == conversation.id, ChatMember.hidden_at.is_not(None))
        .values(hidden_at=None)
    )
    conversation.updated_at = datetime.now(tz=UTC)
    db.add(message)


@router.post(
    "/conversations/{conversation_id}/messages",
    response_model=ChatMessageRead,
    status_code=status.HTTP_201_CREATED,
)
async def send_message(
    conversation_id: uuid.UUID,
    current_user: CurrentUser,
    db: DbSession,
    content: str = Form(""),
    file: Annotated[UploadFile | None, File()] = None,
) -> ChatMessageRead:
    """Envia texto y/o un adjunto y avisa a todos los miembros por WebSocket."""
    conversation, _ = await _require_member(
        db, conversation_id, current_user.id, lock=file is None
    )

    text = (content or "").strip()
    if len(text) > 4000:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="El mensaje es demasiado largo",
        )
    if not text and file is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Escribe un mensaje o adjunta un archivo",
        )

    message = ChatMessage(
        conversation_id=conversation.id,
        sender_id=current_user.id,
        content=text,
        created_at=datetime.now(tz=UTC),
    )
    if file is not None:
        filename, extension, content_type, size = await _attachment_upload_info(file)
        key = f"chat/{conversation_id}/{uuid.uuid4().hex}.{extension}"
        async with storage.store_upload(
            db, current_user.id, key, file, content_type=content_type, size=size,
            max_bytes=MAX_ATTACHMENT_MB * 1024 * 1024,
        ) as stored:
            conversation, _ = await _require_member(db, conversation_id, current_user.id, lock=True)
            message.attachment_name = filename
            message.attachment_type = content_type
            message.attachment_size = stored.size_bytes
            message.attachment_path = stored.key
            message.storage_backend = stored.backend
            message.storage_bucket = stored.bucket
            await _record_message(db, conversation, message)
    else:
        await _record_message(db, conversation, message)
        await db.commit()
    await db.refresh(message)

    read = _message_read(message, current_user)
    for user_id in (
        await db.execute(
            select(ChatMember.user_id).where(ChatMember.conversation_id == conversation.id)
        )
    ).scalars():
        notify(
            user_id,
            "chat",
            {
                "conversation_id": str(conversation.id),
                # Metadatos para que el aviso nativo titula bien un grupo.
                "conversation_kind": conversation.kind,
                "conversation_title": conversation.title,
                "action": "message",
                "message_id": str(message.id),
                "message": read.model_dump(mode="json"),
            },
        )

    return read


@router.get("/messages/{message_id}/attachment")
async def download_attachment(
    message_id: uuid.UUID, current_user: CurrentUser, db: DbSession
):
    """Descarga el adjunto de un mensaje (solo miembros de la conversacion)."""
    message = (
        await db.execute(select(ChatMessage).where(ChatMessage.id == message_id))
    ).scalar_one_or_none()
    if message is None or not message.attachment_path:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Adjunto no encontrado")
    await _require_member(db, message.conversation_id, current_user.id)

    return await storage.download(
        storage_service.attachment_location(message, message.attachment_path),
        filename=message.attachment_name or "adjunto",
        media_type=message.attachment_type or "application/octet-stream",
        missing="El archivo ya no esta en el servidor",
        fallback="adjunto",
    )
