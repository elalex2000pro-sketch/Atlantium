"""Favoritos, actividad y papelera de materiales privados."""

import uuid
from datetime import UTC, timedelta
from typing import Literal

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import delete, select

from app.api.deps import CurrentUser, DbSession
from app.db.base import utcnow
from app.models.document import Document
from app.models.enums import SourcePlatform, TaskStatus
from app.models.notebook import Notebook
from app.models.office import OfficeDocument, OfficeDocumentVersion
from app.models.shared_class import ClassMembership
from app.models.task import Task
from app.models.workspace import WorkspaceEntry as Entry
from app.services import object_lifecycle
from app.services.feature_flags import enforce_feature_access
from app.services.realtime import notify

router = APIRouter(prefix="/workspace", tags=["workspace"])
Kind = Literal["task", "note", "office", "file"]
MODELS = {"task": Task, "note": Notebook, "office": OfficeDocument, "file": Document}
FEATURES = {"task": "planner", "note": "documents", "office": "office", "file": "documents"}
RETENTION = timedelta(days=30)


class Change(BaseModel):
    action: Literal["favorite", "unfavorite", "open", "move", "trash", "restore", "purge"]
    folder: str = Field("", max_length=100)


def accessible_group(owner, kind):
    group = Document.class_id if kind == "file" else Notebook.shared_class_id
    return group.in_(select(ClassMembership.class_id).where(ClassMembership.user_id == owner))


async def target(db, owner, kind, ident):
    model = MODELS[kind]
    query = select(model).where(model.id == ident, model.user_id == owner)
    if kind == "file":
        query = query.where(Document.class_id.is_(None))
    if kind == "note":
        query = query.where(Notebook.shared_class_id.is_(None))
    return await db.scalar(query.with_for_update())


async def trash(db, item, kind, entry=None):
    if entry is None:
        entry = await db.get(Entry, (item.user_id, kind, item.id))
    if not entry:
        entry = Entry(user_id=item.user_id, kind=kind, item_id=item.id)
        db.add(entry)
    if entry.deleted:
        return
    if kind == "task":
        if item.status == TaskStatus.archived:
            raise HTTPException(409, "Tarea ya archivada")
        children = (
            await db.scalars(
                select(Task)
                .where(
                    Task.parent_task_id == item.id,
                    Task.user_id == item.user_id,
                    Task.status.in_([TaskStatus.pending, TaskStatus.in_progress]),
                )
                .with_for_update()
            )
        ).all()
        entry.previous = {str(t.id): t.status.value for t in [item, *children]}
        for task in [item, *children]:
            task.status = TaskStatus.archived
    entry.deleted = utcnow()


async def purge(db, entry, item):
    if entry.kind == "office":
        await db.execute(
            delete(OfficeDocumentVersion).where(OfficeDocumentVersion.document_id == item.id)
        )
    if entry.kind != "task" or item.source == SourcePlatform.manual:
        await db.delete(item)
    # Las tareas externas permanecen archivadas para impedir su reimportación.
    await db.delete(entry)


@router.post("/{kind}/{ident}")
async def change(
    request: Request, kind: Kind, ident: uuid.UUID, body: Change, user: CurrentUser, db: DbSession
):
    await enforce_feature_access(request, db, FEATURES[kind])
    item = await target(db, user.id, kind, ident)
    if (
        item is None
        and kind in ("file", "note")
        and body.action in ("open", "favorite", "unfavorite")
    ):
        await enforce_feature_access(request, db, "classes")
        model = MODELS[kind]
        item = await db.scalar(
            select(model)
            .where(model.id == ident, accessible_group(user.id, kind))
            .with_for_update()
        )
    if item is None:
        raise HTTPException(404, "Material personal no disponible")
    entry = await db.get(Entry, (user.id, kind, ident))
    action = body.action
    if entry and entry.deleted:
        if action == "restore":
            if entry.deleted.replace(tzinfo=UTC) + RETENTION <= utcnow():
                raise HTTPException(410, "El plazo de recuperación ha vencido")
            if kind == "task":
                tasks = (
                    await db.scalars(
                        select(Task)
                        .where(
                            Task.user_id == user.id,
                            Task.id.in_([uuid.UUID(k) for k in entry.previous]),
                        )
                        .with_for_update()
                    )
                ).all()
                for task in tasks:
                    if task.status == TaskStatus.archived:
                        task.status = TaskStatus(entry.previous[str(task.id)])
            entry.deleted = None
            entry.previous = {}
        elif action == "purge":
            await purge(db, entry, item)
        elif action != "trash":
            raise HTTPException(409, "El material está en la papelera")
    elif action in ("restore", "purge"):
        raise HTTPException(409, "El material no está en la papelera")
    elif action == "trash":
        await trash(db, item, kind, entry)
    else:
        if entry is None:
            entry = Entry(user_id=user.id, kind=kind, item_id=ident)
            db.add(entry)
        if action == "move":
            if kind == "office":
                item.folder = body.folder.strip() or None
                item.revision += 1
            else:
                entry.folder = body.folder.strip()
        elif action == "open":
            entry.opened = utcnow()
        else:
            entry.favorite = action == "favorite"
    await db.commit()
    if action == "purge" and kind == "file":
        await object_lifecycle.retry_cleanup(db)
    if kind in ("task", "file") and action in ("trash", "restore", "purge"):
        notify(user.id, kind + "s", {"action": action, "id": str(ident)})
    return {"ok": True}


@router.get("")
async def catalog(request: Request, user: CurrentUser, db: DbSession):
    result = []
    for kind, model in MODELS.items():
        try:
            await enforce_feature_access(request, db, FEATURES[kind])
        except HTTPException as error:
            if error.status_code != 503:
                raise
            continue
        name = Document.filename if kind == "file" else model.title
        extras = {
            "file": [Document.size_bytes],
            "office": [OfficeDocument.folder, OfficeDocument.kind],
            "task": [Task.status, Task.due_at, Task.source, Task.course_id],
            "note": [],
        }[kind]
        query = (
            select(model.id, name, Entry, *extras)
            .outerjoin(
                Entry,
                (
                    (Entry.item_id == model.id)
                    & (Entry.kind == kind)
                    & (Entry.user_id == model.user_id)
                ),
            )
            .where(model.user_id == user.id)
        )
        if kind == "file":
            query = query.where(Document.class_id.is_(None))
        if kind == "note":
            query = query.where(Notebook.shared_class_id.is_(None))
        if kind == "task":
            query = query.where((Task.status != TaskStatus.archived) | Entry.deleted.is_not(None))
        for ident, title, entry, *extra in (await db.execute(query)).all():
            result.append(
                dict(
                    id=ident,
                    title=title,
                    kind=kind,
                    favorite=bool(entry and entry.favorite),
                    folder=(extra[0] or "")
                    if kind == "office"
                    else (entry.folder if entry else ""),
                    opened=entry.opened if entry else None,
                    deleted=entry.deleted if entry else None,
                    size=extra[0] if kind == "file" else None,
                    subtype=extra[1] if kind == "office" else None,
                    due=extra[1] if kind == "task" else None,
                    course=extra[3] if kind == "task" else None,
                    manual=kind == "task" and extra[2] == SourcePlatform.manual,
                )
            )
        if kind in ("note", "file"):
            try:
                await enforce_feature_access(request, db, "classes")
            except HTTPException as error:
                if error.status_code != 503:
                    raise
                continue
            group = Document.class_id if kind == "file" else Notebook.shared_class_id
            shared = (
                select(model.id, name, group, Entry)
                .outerjoin(
                    Entry,
                    (
                        (Entry.item_id == model.id)
                        & (Entry.kind == kind)
                        & (Entry.user_id == user.id)
                    ),
                )
                .where(accessible_group(user.id, kind))
            )
            for ident, title, group_id, entry in (await db.execute(shared)).all():
                result.append(
                    dict(
                        id=ident,
                        title=title,
                        kind=kind,
                        shared=group_id,
                        favorite=bool(entry and entry.favorite),
                        opened=entry.opened if entry else None,
                    )
                )
    return result


@router.post("/cleanup")
async def cleanup(request: Request, user: CurrentUser, db: DbSession):
    expired = (
        await db.scalars(
            select(Entry)
            .where(
                Entry.user_id == user.id,
                Entry.deleted <= utcnow() - RETENTION,
            )
            .limit(100)
        )
    ).all()
    for feature in {FEATURES[entry.kind] for entry in expired}:
        await enforce_feature_access(request, db, feature)
    for entry in expired:
        item = await target(db, user.id, entry.kind, entry.item_id)
        await db.refresh(entry, with_for_update=True)
        if item and entry.deleted and entry.deleted.replace(tzinfo=UTC) + RETENTION <= utcnow():
            await purge(db, entry, item)
    await db.commit()
    if expired:
        await object_lifecycle.retry_cleanup(db)
    return {"ok": True}


class BatchItem(Change):
    kind: Kind
    id: uuid.UUID


class Batch(BaseModel):
    items: list[BatchItem] = Field(min_length=1, max_length=50)


@router.post("/batch")
async def batch(request: Request, body: Batch, user: CurrentUser, db: DbSession):
    """Una transacción por elemento. No se repiten los cambios confirmados."""
    results = []
    owner = user.id
    for item in body.items:
        try:
            await change(request, item.kind, item.id, item, user, db)
            results.append({"id": item.id, "ok": True})
        except HTTPException as error:
            await db.rollback()
            await db.refresh(user)
            if user.id != owner:
                raise
            results.append({"id": item.id, "ok": False, "status": error.status_code})
    return results
