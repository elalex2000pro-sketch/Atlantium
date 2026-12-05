"""Recuperación de operaciones y exportación del historial del asistente."""
import uuid

from fastapi import APIRouter, HTTPException, Query
from sqlalchemy import select

from app.api.deps import CurrentUser, DbSession
from app.models.assistant_message import AssistantMessage
from app.schemas.assistant import (
    AssistantMessageRead,
    ChatResponse,
    ConfirmRequest,
    PendingAction,
    ProposalStatus,
)
from app.services import assistant_operations
from app.services.realtime import notify

router = APIRouter(prefix="/assistant", tags=["assistant"])


def _chat_response(message, document_id=None, pending=None, error_code=None) -> ChatResponse:
    return ChatResponse(
        reply=message.content, source=message.source, created_at=message.created_at,
        document_id=document_id, pending_action=pending, error_code=error_code,
    )


async def _pending_action(db, user_id, operation) -> PendingAction | None:
    if operation.decision is not None or not (operation.proposal_id and operation.tool and operation.target_id):
        return None
    label, _ = await assistant_operations.delete_target(db, user_id, operation.tool, operation.target_id)
    if label is None:
        return None
    return PendingAction(proposal_id=operation.proposal_id, tool=operation.tool, args={"elemento": label})


async def _build_replay_response(
    db, user_id, operation, document_id
) -> ChatResponse:
    age = assistant_operations.age(operation.started_at)
    if age >= assistant_operations.REPLAY_TTL:
        raise HTTPException(410, "El resultado ha caducado. Este envío no se ejecutará de nuevo.")
    if operation.state == "running" and age < assistant_operations.TURN_TTL:
        raise HTTPException(409, "Este envío sigue en curso. Consulta de nuevo con el mismo identificador.")
    if operation.state != "completed":
        return ChatResponse(
            reply=(
                f"El turno se interrumpió. Cambios guardados: {len(operation.effects)}. "
                "Revisa los cambios antes de iniciar otro envío."
            ),
            source="error", error_code="ai_operation_interrupted",
            created_at=operation.started_at, document_id=document_id,
        )

    message = await assistant_operations.owned_message(db, user_id, operation.reply_id)
    if message is None:
        raise HTTPException(410, "La respuesta ya no está en el historial. El envío no se repetirá.")
    pending = None
    if assistant_operations.age(message.created_at) < assistant_operations.PROPOSAL_TTL:
        pending = await _pending_action(db, user_id, operation)
    return _chat_response(message, document_id, pending, operation.error_code)


@router.get("/operations/{request_id}", response_model=ChatResponse)
async def get_operation_status(
    request_id: uuid.UUID,
    current_user: CurrentUser,
    db: DbSession,
    document_id: uuid.UUID | None = Query(default=None),
) -> ChatResponse:
    """Consulta autenticada de solo lectura para recuperar una operación sin reejecutarla."""
    operation = await assistant_operations.find(db, current_user.id, request_id=request_id)
    return await _build_replay_response(db, current_user.id, operation, document_id)


@router.get("/proposals/{proposal_id}", response_model=ProposalStatus)
async def get_proposal_status(
    proposal_id: uuid.UUID,
    current_user: CurrentUser,
    db: DbSession,
    document_id: uuid.UUID | None = Query(default=None),
) -> ProposalStatus:
    """Consulta autenticada de solo lectura para recuperar una confirmación sin reejecutarla."""
    user_id = current_user.id
    operation = await assistant_operations.find(db, user_id, proposal_id=proposal_id)
    if operation.decision is not None:
        message = await assistant_operations.owned_message(db, user_id, operation.confirmation_reply_id)
        if assistant_operations.age(operation.started_at) >= assistant_operations.REPLAY_TTL or message is None:
            raise HTTPException(410, "La confirmación ya se registró y su respuesta no está disponible.")
        return ProposalStatus(
            status="decided",
            decision=operation.decision,
            response=_chat_response(message, document_id=document_id),
        )

    proposal = await assistant_operations.owned_message(db, user_id, operation.reply_id)
    if (
        operation.tool is None
        or proposal is None
        or assistant_operations.age(proposal.created_at) >= assistant_operations.PROPOSAL_TTL
    ):
        raise HTTPException(410, "La propuesta ha caducado o se eliminó del historial.")
    pending = await _pending_action(db, user_id, operation)
    if pending is None:
        raise HTTPException(410, "La propuesta ha caducado o se eliminó del historial.")
    return ProposalStatus(status="pending", pending_action=pending)


@router.post("/confirm", response_model=ChatResponse)
async def confirm_action(
    payload: ConfirmRequest, current_user: CurrentUser, db: DbSession,
) -> ChatResponse:
    user_id = current_user.id
    operation = await assistant_operations.lock(db, user_id, proposal_id=payload.proposal_id)
    age = assistant_operations.age(operation.started_at)
    if operation.decision is not None:
        if operation.decision != payload.approve:
            raise HTTPException(409, "Esta propuesta ya tiene una decisión distinta.")
        message = await assistant_operations.owned_message(db, user_id, operation.confirmation_reply_id)
        if age >= assistant_operations.REPLAY_TTL or message is None:
            raise HTTPException(410, "La confirmación ya se registró y su respuesta no está disponible.")
        response = _chat_response(message)
        await db.commit()
        return response

    proposal = await assistant_operations.owned_message(db, user_id, operation.reply_id)
    if operation.tool is None or proposal is None or assistant_operations.age(proposal.created_at) >= assistant_operations.PROPOSAL_TTL:
        operation.target_id = operation.tool = None
        await db.commit()
        raise HTTPException(410, "La propuesta ha caducado o se eliminó del historial.")
    reply, events = "De acuerdo, no he realizado ningún cambio.", []
    source = "ai"
    if payload.approve:
        if operation.tool not in assistant_operations.DESTRUCTIVE:
            raise HTTPException(409, "La herramienta de la propuesta ya no está disponible.")
        label, events = await assistant_operations.delete_target(
            db, user_id, operation.tool, operation.target_id, confirm=True,
        )
        if label is None:
            reply, source = "No se pudo completar el borrado: el elemento ya no está disponible.", "error"
        else:
            reply = f"Listo. He eliminado: {label}."

    message = AssistantMessage(user_id=user_id, role="assistant", content=reply, source=source)
    db.add(message)
    await db.flush()
    operation.decision = payload.approve
    operation.confirmation_reply_id = message.id
    operation.target_id = operation.tool = None
    response = _chat_response(message)
    await db.commit()
    notify(user_id, "assistant", {"action": "message", "id": str(message.id)})
    for event in set(events):
        notify(user_id, event, {"action": "changed", "by": "ai"})
    return response


@router.get("/messages/export", response_model=list[AssistantMessageRead])
async def export_messages(current_user: CurrentUser, db: DbSession) -> list[AssistantMessage]:
    """Exporta TODA la conversacion (para transportarla a otro dispositivo)."""
    result = await db.execute(
        select(AssistantMessage)
        .where(AssistantMessage.user_id == current_user.id)
        .order_by(AssistantMessage.created_at.asc())
    )
    return list(result.scalars().all())
