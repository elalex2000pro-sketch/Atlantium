"""Gestión administrativa de encuestas emergentes, moderación de propuestas y resultados."""
from __future__ import annotations

import uuid
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import func, select

from app.api.deps import DbSession, require_admin
from app.models.admin import (
    AdminSurvey,
    AdminSurveyProposal,
    AdminSurveyProposalVote,
    AdminSurveyResponse,
)
from app.models.user import User
from app.schemas.admin import (
    AdminSurveyCreate,
    AdminSurveyRead,
    AdminSurveyUpdate,
    SurveyOption,
    SurveyProposalModerationUpdate,
)
from app.services.admin_audit import log_admin_action

router = APIRouter(prefix="/surveys", tags=["admin-surveys"])


async def _serialize_survey(db: DbSession, survey: AdminSurvey) -> AdminSurveyRead:
    answered = int(
        await db.scalar(
            select(func.count(AdminSurveyResponse.id)).where(
                AdminSurveyResponse.survey_id == survey.id,
                AdminSurveyResponse.action == "answered",
            )
        )
        or 0
    )
    skipped = int(
        await db.scalar(
            select(func.count(AdminSurveyResponse.id)).where(
                AdminSurveyResponse.survey_id == survey.id,
                AdminSurveyResponse.action == "skipped",
            )
        )
        or 0
    )
    pending_props = int(
        await db.scalar(
            select(func.count(AdminSurveyProposal.id)).where(
                AdminSurveyProposal.survey_id == survey.id,
                AdminSurveyProposal.status == "pending",
            )
        )
        or 0
    )
    options = [
        SurveyOption(id=str(o.get("id", "")), label=str(o.get("label", "")))
        for o in (survey.options_json or [])
        if isinstance(o, dict) and o.get("id") and o.get("label")
    ]
    return AdminSurveyRead(
        id=survey.id,
        title=survey.title,
        description=survey.description,
        status=survey.status,
        options=options,
        allow_other=bool(survey.allow_other),
        allow_user_proposals=bool(survey.allow_user_proposals),
        show_on_entry=bool(survey.show_on_entry),
        target_groups=list(survey.target_groups or []),
        target_user_ids=list(survey.target_user_ids or []),
        starts_at=survey.starts_at,
        ends_at=survey.ends_at,
        responses_count=answered,
        skipped_count=skipped,
        proposals_pending=pending_props,
        created_at=survey.created_at,
        updated_at=survey.updated_at,
    )


@router.get("", response_model=list[AdminSurveyRead])
async def list_surveys(
    db: DbSession,
    _admin: User = Depends(require_admin("surveys.manage")),
) -> list[AdminSurveyRead]:
    rows = list((await db.scalars(select(AdminSurvey).order_by(AdminSurvey.created_at.desc()))).all())
    return [await _serialize_survey(db, s) for s in rows]


@router.post("", response_model=AdminSurveyRead, status_code=status.HTTP_201_CREATED)
async def create_survey(
    request: Request,
    payload: AdminSurveyCreate,
    db: DbSession,
    admin: User = Depends(require_admin("surveys.manage")),
) -> AdminSurveyRead:
    survey = AdminSurvey(
        title=payload.title.strip(),
        description=(payload.description or "").strip() or None,
        status=payload.status,
        options_json=[opt.model_dump() for opt in payload.options],
        allow_other=payload.allow_other,
        allow_user_proposals=payload.allow_user_proposals,
        show_on_entry=payload.show_on_entry,
        target_groups=[g.strip().lower() for g in payload.target_groups if g.strip()],
        target_user_ids=[u.strip() for u in payload.target_user_ids if u.strip()],
        starts_at=payload.starts_at,
        ends_at=payload.ends_at,
        created_by_id=admin.id,
    )
    db.add(survey)
    await db.flush()
    await log_admin_action(
        db,
        admin,
        "survey.create",
        "survey",
        survey.id,
        after={"title": survey.title, "status": survey.status, "show_on_entry": survey.show_on_entry},
        request=request,
    )
    await db.commit()
    await db.refresh(survey)
    return await _serialize_survey(db, survey)


@router.patch("/proposals/{proposal_id}")
async def moderate_proposal(
    request: Request,
    proposal_id: uuid.UUID,
    payload: SurveyProposalModerationUpdate,
    db: DbSession,
    admin: User = Depends(require_admin("surveys.manage")),
) -> dict[str, str]:
    proposal = await db.get(AdminSurveyProposal, proposal_id)
    if proposal is None:
        raise HTTPException(status_code=404, detail="Propuesta no encontrada.")
    before = {"status": proposal.status}
    proposal.status = payload.status
    await log_admin_action(
        db,
        admin,
        "survey.proposal.moderate",
        "survey_proposal",
        proposal.id,
        before=before,
        after={"status": proposal.status},
        request=request,
    )
    await db.commit()
    return {"id": str(proposal.id), "status": proposal.status}


@router.patch("/{survey_id}", response_model=AdminSurveyRead)
async def update_survey(
    request: Request,
    survey_id: uuid.UUID,
    payload: AdminSurveyUpdate,
    db: DbSession,
    admin: User = Depends(require_admin("surveys.manage")),
) -> AdminSurveyRead:
    survey = await db.get(AdminSurvey, survey_id)
    if survey is None:
        raise HTTPException(status_code=404, detail="Encuesta no encontrada.")
    before = {"title": survey.title, "status": survey.status, "show_on_entry": survey.show_on_entry}
    if payload.title is not None:
        survey.title = payload.title.strip()
    if payload.description is not None:
        survey.description = payload.description.strip() or None
    if payload.status is not None:
        survey.status = payload.status
    if payload.options is not None:
        survey.options_json = [opt.model_dump() for opt in payload.options]
    if payload.allow_other is not None:
        survey.allow_other = payload.allow_other
    if payload.allow_user_proposals is not None:
        survey.allow_user_proposals = payload.allow_user_proposals
    if payload.show_on_entry is not None:
        survey.show_on_entry = payload.show_on_entry
    if payload.target_groups is not None:
        survey.target_groups = [g.strip().lower() for g in payload.target_groups if g.strip()]
    if payload.target_user_ids is not None:
        survey.target_user_ids = [u.strip() for u in payload.target_user_ids if u.strip()]
    if payload.starts_at is not None:
        survey.starts_at = payload.starts_at
    if payload.ends_at is not None:
        survey.ends_at = payload.ends_at
    await log_admin_action(
        db,
        admin,
        "survey.update",
        "survey",
        survey.id,
        before=before,
        after={"title": survey.title, "status": survey.status, "show_on_entry": survey.show_on_entry},
        request=request,
    )
    await db.commit()
    await db.refresh(survey)
    return await _serialize_survey(db, survey)


@router.delete("/{survey_id}")
async def delete_survey(
    request: Request,
    survey_id: uuid.UUID,
    db: DbSession,
    admin: User = Depends(require_admin("surveys.manage")),
) -> dict[str, bool]:
    survey = await db.get(AdminSurvey, survey_id)
    if survey is None:
        raise HTTPException(status_code=404, detail="Encuesta no encontrada.")
    await log_admin_action(
        db,
        admin,
        "survey.delete",
        "survey",
        survey.id,
        before={"title": survey.title},
        request=request,
    )
    await db.delete(survey)
    await db.commit()
    return {"deleted": True}


@router.get("/{survey_id}/results")
async def get_survey_results(
    survey_id: uuid.UUID,
    db: DbSession,
    _admin: User = Depends(require_admin("surveys.manage")),
) -> dict[str, Any]:
    survey = await db.get(AdminSurvey, survey_id)
    if survey is None:
        raise HTTPException(status_code=404, detail="Encuesta no encontrada.")
    responses = list(
        (
            await db.scalars(
                select(AdminSurveyResponse).where(AdminSurveyResponse.survey_id == survey_id)
            )
        ).all()
    )
    answered = [r for r in responses if r.action == "answered"]
    skipped = [r for r in responses if r.action == "skipped"]
    total_answered = len(answered)

    counts: dict[str, int] = {}
    other_texts: list[str] = []
    for r in answered:
        key = r.option_id or "__other__"
        counts[key] = counts.get(key, 0) + 1
        if r.other_text:
            other_texts.append(r.other_text)

    options_results = []
    for o in survey.options_json or []:
        if not isinstance(o, dict) or not o.get("id"):
            continue
        oid = str(o["id"])
        cnt = counts.get(oid, 0)
        pct = round((cnt / total_answered) * 100, 1) if total_answered else 0.0
        options_results.append({"id": oid, "label": str(o.get("label", oid)), "count": cnt, "percent": pct})
    if survey.allow_other:
        other_cnt = counts.get("__other__", 0)
        options_results.append(
            {
                "id": "__other__",
                "label": "Otra",
                "count": other_cnt,
                "percent": round((other_cnt / total_answered) * 100, 1) if total_answered else 0.0,
            }
        )

    proposals = list(
        (
            await db.scalars(
                select(AdminSurveyProposal)
                .where(AdminSurveyProposal.survey_id == survey_id)
                .order_by(AdminSurveyProposal.created_at.desc())
            )
        ).all()
    )
    prop_ids = [p.id for p in proposals]
    votes_map: dict[uuid.UUID, int] = {}
    if prop_ids:
        vrows = (
            await db.execute(
                select(
                    AdminSurveyProposalVote.proposal_id,
                    func.count(AdminSurveyProposalVote.user_id),
                )
                .where(AdminSurveyProposalVote.proposal_id.in_(prop_ids))
                .group_by(AdminSurveyProposalVote.proposal_id)
            )
        ).all()
        votes_map = {pid: int(cnt) for pid, cnt in vrows}

    return {
        "survey_id": str(survey_id),
        "total_answered": total_answered,
        "total_skipped": len(skipped),
        "options": options_results,
        "other_texts": other_texts,
        "proposals": [
            {
                "id": str(p.id),
                "text": p.text,
                "status": p.status,
                "votes_count": votes_map.get(p.id, 0),
                "created_at": p.created_at.isoformat() if p.created_at else None,
            }
            for p in proposals
        ],
    }
