"""Endpoints públicos autenticados de plataforma: flags, avisos, encuestas emergentes y telemetría."""
from __future__ import annotations

import uuid
from datetime import UTC, datetime

from fastapi import APIRouter, HTTPException, Request, status
from sqlalchemy import func, select

from app.api.deps import CurrentUser, DbSession, is_effective_superadmin, user_has_permission
from app.core.rate_limit import limiter
from app.db.base import utcnow
from app.models.admin import (
    AdminAnnouncement,
    AdminSurvey,
    AdminSurveyProposal,
    AdminSurveyProposalVote,
    AdminSurveyResponse,
    AnnouncementReceipt,
    UserActivityEvent,
)
from app.schemas.admin import (
    EffectiveFeatureRead,
    PlatformNotificationItem,
    PlatformNotificationsResponse,
    PlatformStateRead,
    SurveyOption,
    SurveyProposalCreate,
    SurveyProposalPublicRead,
    SurveyPublicRead,
    SurveyRespondRequest,
    TelemetryBatchRequest,
)
from app.services.feature_flags import (
    EMERGENCY_FLAG_KEY,
    ensure_default_features,
    get_user_group_names,
    resolve_feature_for_user,
)

router = APIRouter(prefix="/platform", tags=["platform"])


def _is_targeted(
    target_groups: list[str] | None,
    target_user_ids: list[str] | None,
    user_id_str: str,
    group_names: set[str],
) -> bool:
    groups = {str(g).lower() for g in (target_groups or []) if g}
    users = {str(u) for u in (target_user_ids or []) if u}
    if not groups and not users:
        return True
    if user_id_str in users:
        return True
    return bool(groups and (group_names & groups))


def _ensure_utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


def _is_in_window(starts_at: datetime | None, ends_at: datetime | None, now: datetime) -> bool:
    s = _ensure_utc(starts_at)
    e = _ensure_utc(ends_at)
    if s is not None and now < s:
        return False
    if e is not None and now > e:
        return False
    return True


async def _load_surveys_for_user(
    db: DbSession,
    user_id: uuid.UUID,
    group_names: set[str],
    *,
    only_pending: bool = False,
    only_entry: bool = False,
) -> list[SurveyPublicRead]:
    now = utcnow()
    user_id_str = str(user_id)
    surveys = list(
        (
            await db.scalars(
                select(AdminSurvey)
                .where(AdminSurvey.status == "active")
                .order_by(AdminSurvey.created_at.desc())
            )
        ).all()
    )
    if not surveys:
        return []

    survey_ids = [s.id for s in surveys]
    responses = list(
        (
            await db.scalars(
                select(AdminSurveyResponse).where(
                    AdminSurveyResponse.survey_id.in_(survey_ids),
                    AdminSurveyResponse.user_id == user_id,
                )
            )
        ).all()
    )
    response_by_survey = {r.survey_id: r for r in responses}

    proposals = list(
        (
            await db.scalars(
                select(AdminSurveyProposal)
                .where(
                    AdminSurveyProposal.survey_id.in_(survey_ids),
                    AdminSurveyProposal.status == "approved",
                )
                .order_by(AdminSurveyProposal.created_at.asc())
            )
        ).all()
    )
    proposal_ids = [p.id for p in proposals]
    vote_counts: dict[uuid.UUID, int] = {}
    my_votes: set[uuid.UUID] = set()
    if proposal_ids:
        cnt_rows = (
            await db.execute(
                select(
                    AdminSurveyProposalVote.proposal_id,
                    func.count(AdminSurveyProposalVote.user_id),
                )
                .where(AdminSurveyProposalVote.proposal_id.in_(proposal_ids))
                .group_by(AdminSurveyProposalVote.proposal_id)
            )
        ).all()
        vote_counts = {pid: int(cnt) for pid, cnt in cnt_rows}
        my_votes = set(
            (
                await db.scalars(
                    select(AdminSurveyProposalVote.proposal_id).where(
                        AdminSurveyProposalVote.proposal_id.in_(proposal_ids),
                        AdminSurveyProposalVote.user_id == user_id,
                    )
                )
            ).all()
        )
    proposals_by_survey: dict[uuid.UUID, list[SurveyProposalPublicRead]] = {}
    for prop in proposals:
        proposals_by_survey.setdefault(prop.survey_id, []).append(
            SurveyProposalPublicRead(
                id=prop.id,
                text=prop.text,
                votes_count=vote_counts.get(prop.id, 0),
                voted_by_me=prop.id in my_votes,
                created_at=prop.created_at,
            )
        )

    items: list[SurveyPublicRead] = []
    for survey in surveys:
        if not _is_in_window(survey.starts_at, survey.ends_at, now):
            continue
        if not _is_targeted(survey.target_groups, survey.target_user_ids, user_id_str, group_names):
            continue
        resp = response_by_survey.get(survey.id)
        if only_pending and resp is not None:
            continue
        if only_entry and not survey.show_on_entry:
            continue
        options = [
            SurveyOption(id=str(o.get("id", "")), label=str(o.get("label", "")))
            for o in (survey.options_json or [])
            if isinstance(o, dict) and o.get("id") and o.get("label")
        ]
        items.append(
            SurveyPublicRead(
                id=survey.id,
                title=survey.title,
                description=survey.description,
                options=options,
                allow_other=bool(survey.allow_other),
                allow_user_proposals=bool(survey.allow_user_proposals),
                show_on_entry=bool(survey.show_on_entry),
                user_action=resp.action if resp is not None else None,  # type: ignore[arg-type]
                user_option_id=resp.option_id if resp is not None else None,
                user_other_text=resp.other_text if resp is not None else None,
                proposals=proposals_by_survey.get(survey.id, []),
                ends_at=survey.ends_at,
            )
        )
    return items


async def _load_announcements_for_user(
    db: DbSession, user_id: uuid.UUID, group_names: set[str]
) -> list[PlatformNotificationItem]:
    now = utcnow()
    user_id_str = str(user_id)
    rows = list(
        (
            await db.scalars(
                select(AdminAnnouncement)
                .where(AdminAnnouncement.status == "published")
                .order_by(AdminAnnouncement.published_at.desc(), AdminAnnouncement.created_at.desc())
                .limit(50)
            )
        ).all()
    )
    if not rows:
        return []
    ids = [a.id for a in rows]
    read_ids = set(
        (
            await db.scalars(
                select(AnnouncementReceipt.announcement_id).where(
                    AnnouncementReceipt.announcement_id.in_(ids),
                    AnnouncementReceipt.user_id == user_id,
                )
            )
        ).all()
    )
    items: list[PlatformNotificationItem] = []
    for ann in rows:
        exp = _ensure_utc(ann.expires_at)
        if exp is not None and now > exp:
            continue
        if not _is_targeted(ann.target_groups, ann.target_user_ids, user_id_str, group_names):
            continue
        items.append(
            PlatformNotificationItem(
                id=ann.id,
                title=ann.title,
                body=ann.body,
                kind=ann.kind,
                severity=ann.severity,
                href=ann.href,
                app_version=ann.app_version,
                published_at=ann.published_at or ann.created_at,
                read=ann.id in read_ids,
            )
        )
    return items


@router.get("/state", response_model=PlatformStateRead)
async def get_platform_state(current_user: CurrentUser, db: DbSession) -> PlatformStateRead:
    flags = await ensure_default_features(db)
    group_names = await get_user_group_names(db, current_user.id)
    user_id_str = str(current_user.id)
    emergency_flag = next((f for f in flags if f.key == EMERGENCY_FLAG_KEY), None)

    features: dict[str, EffectiveFeatureRead] = {}
    for flag in flags:
        state = resolve_feature_for_user(flag, user_id_str, group_names, emergency_flag)
        features[flag.key] = EffectiveFeatureRead(
            key=state.key,
            label=state.label,
            description=state.description,
            mode=state.mode,  # type: ignore[arg-type]
            reason=state.reason,
            eta_text=state.eta_text,
            source=state.source,
        )

    announcements = await _load_announcements_for_user(db, current_user.id, group_names)
    pending_surveys = await _load_surveys_for_user(
        db, current_user.id, group_names, only_pending=True, only_entry=False
    )
    pending_entry_surveys = [s for s in pending_surveys if s.show_on_entry]
    unread_count = sum(1 for a in announcements if not a.read) + len(pending_surveys)

    return PlatformStateRead(
        features=features,
        emergency_lock=features.get(EMERGENCY_FLAG_KEY),
        unread_notifications_count=unread_count,
        pending_entry_surveys=pending_entry_surveys,
        maintenance_preview_allowed=is_effective_superadmin(current_user)
        or user_has_permission(current_user, "maintenance.manage"),
    )


@router.get("/notifications", response_model=PlatformNotificationsResponse)
async def get_platform_notifications(
    current_user: CurrentUser, db: DbSession
) -> PlatformNotificationsResponse:
    group_names = await get_user_group_names(db, current_user.id)
    announcements = await _load_announcements_for_user(db, current_user.id, group_names)
    pending_surveys = await _load_surveys_for_user(
        db, current_user.id, group_names, only_pending=True
    )
    unread_count = sum(1 for a in announcements if not a.read) + len(pending_surveys)
    return PlatformNotificationsResponse(
        announcements=announcements,
        pending_surveys=pending_surveys,
        unread_count=unread_count,
    )


@router.post("/notifications/{announcement_id}/read", status_code=status.HTTP_200_OK)
async def mark_notification_read(
    announcement_id: uuid.UUID, current_user: CurrentUser, db: DbSession
) -> dict[str, bool]:
    ann = await db.get(AdminAnnouncement, announcement_id)
    if ann is None or ann.status != "published":
        raise HTTPException(status_code=404, detail="Comunicado no encontrado.")
    existing = await db.get(AnnouncementReceipt, (announcement_id, current_user.id))
    if existing is None:
        db.add(AnnouncementReceipt(announcement_id=announcement_id, user_id=current_user.id))
        await db.commit()
    return {"read": True}


@router.get("/surveys", response_model=list[SurveyPublicRead])
async def list_active_surveys(current_user: CurrentUser, db: DbSession) -> list[SurveyPublicRead]:
    group_names = await get_user_group_names(db, current_user.id)
    return await _load_surveys_for_user(db, current_user.id, group_names, only_pending=False)


@router.post("/surveys/{survey_id}/respond", status_code=status.HTTP_200_OK)
async def respond_to_survey(
    survey_id: uuid.UUID,
    payload: SurveyRespondRequest,
    current_user: CurrentUser,
    db: DbSession,
) -> dict[str, str]:
    survey = await db.get(AdminSurvey, survey_id)
    if survey is None or survey.status != "active":
        raise HTTPException(status_code=404, detail="Encuesta no disponible.")
    existing = await db.scalar(
        select(AdminSurveyResponse).where(
            AdminSurveyResponse.survey_id == survey_id,
            AdminSurveyResponse.user_id == current_user.id,
        )
    )
    if existing is not None:
        return {"status": "already_recorded", "action": existing.action}

    option_id = None
    other_text = None
    if payload.action == "answered":
        valid_ids = {str(o.get("id")) for o in (survey.options_json or []) if isinstance(o, dict)}
        cleaned_other = (payload.other_text or "").strip()[:400] or None
        if payload.option_id:
            if payload.option_id not in valid_ids and payload.option_id != "__other__":
                raise HTTPException(status_code=422, detail="Opción no válida para esta encuesta.")
            option_id = payload.option_id
        if option_id == "__other__" or (option_id is None and cleaned_other):
            if not survey.allow_other:
                raise HTTPException(status_code=422, detail="Esta encuesta no admite respuestas libres.")
            if not cleaned_other:
                raise HTTPException(status_code=422, detail="Escribe tu alternativa en el campo «Otra».")
            option_id = "__other__"
            other_text = cleaned_other
        elif option_id is None:
            raise HTTPException(status_code=422, detail="Selecciona una opción o pulsa «Omitir».")

    db.add(
        AdminSurveyResponse(
            survey_id=survey_id,
            user_id=current_user.id,
            action=payload.action,
            option_id=option_id,
            other_text=other_text,
        )
    )
    await db.commit()
    return {"status": "recorded", "action": payload.action}


@router.post("/surveys/{survey_id}/proposals", status_code=status.HTTP_201_CREATED)
@limiter.limit("10/minute")
async def create_survey_proposal(
    request: Request,
    survey_id: uuid.UUID,
    payload: SurveyProposalCreate,
    current_user: CurrentUser,
    db: DbSession,
) -> dict[str, str]:
    survey = await db.get(AdminSurvey, survey_id)
    if survey is None or survey.status != "active" or not survey.allow_user_proposals:
        raise HTTPException(status_code=404, detail="No se admiten propuestas en esta encuesta.")
    proposal = AdminSurveyProposal(
        survey_id=survey_id,
        user_id=current_user.id,
        text=payload.text,
        status="pending",
    )
    db.add(proposal)
    await db.commit()
    await db.refresh(proposal)
    return {"id": str(proposal.id), "status": proposal.status}


@router.post("/surveys/proposals/{proposal_id}/vote", status_code=status.HTTP_200_OK)
async def toggle_proposal_vote(
    proposal_id: uuid.UUID, current_user: CurrentUser, db: DbSession
) -> dict[str, object]:
    proposal = await db.get(AdminSurveyProposal, proposal_id)
    if proposal is None or proposal.status != "approved":
        raise HTTPException(status_code=404, detail="Propuesta no disponible para votación.")
    existing = await db.get(AdminSurveyProposalVote, (proposal_id, current_user.id))
    if existing is not None:
        await db.delete(existing)
        voted = False
    else:
        db.add(AdminSurveyProposalVote(proposal_id=proposal_id, user_id=current_user.id))
        voted = True
    await db.commit()
    votes_count = int(
        await db.scalar(
            select(func.count(AdminSurveyProposalVote.user_id)).where(
                AdminSurveyProposalVote.proposal_id == proposal_id
            )
        )
        or 0
    )
    return {"voted": voted, "votes_count": votes_count}


@router.post("/telemetry", status_code=status.HTTP_202_ACCEPTED)
@limiter.limit("60/minute")
async def ingest_telemetry(
    request: Request,
    payload: TelemetryBatchRequest,
    current_user: CurrentUser,
    db: DbSession,
) -> dict[str, int]:
    """Recibe lotes acotados de actividad operativa (sin contenido privado ni pulsaciones)."""
    now = utcnow()
    for item in payload.events:
        db.add(
            UserActivityEvent(
                user_id=current_user.id,
                event_type=item.event_type,
                section=item.section,
                duration_seconds=item.duration_seconds,
                app_version=item.app_version,
                platform=item.platform,
                meta_json=item.meta,
                created_at=now,
            )
        )
    current_user.last_seen_at = now
    await db.commit()
    return {"accepted": len(payload.events)}
