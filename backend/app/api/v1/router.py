"""Router agregador de la API v1."""
from fastapi import APIRouter, Depends

from app.api.v1 import (
    assistant,
    auth,
    books,
    chat,
    classes,
    courses,
    exports,
    feedback,
    files,
    focus,
    grades,
    important_dates,
    integrations,
    learning,
    notebooks,
    platform,
    realtime,
    schedule,
    studio,
    sync,
    tasks,
    timetable,
    uploads,
)
from app.api.v1 import classwork
from app.api.v1 import workspace
from app.api.v1.admin import admin_router
from app.services.feature_flags import enforce_platform_access

api_router = APIRouter(
    prefix="/api/v1",
    dependencies=[Depends(enforce_platform_access)],
)
api_router.include_router(auth.router)
api_router.include_router(platform.router)
api_router.include_router(admin_router)
api_router.include_router(integrations.router)
api_router.include_router(sync.router)
api_router.include_router(courses.router)
api_router.include_router(grades.router)
api_router.include_router(important_dates.router)
api_router.include_router(timetable.router)
api_router.include_router(tasks.router)
api_router.include_router(chat.router)
api_router.include_router(classes.router)
api_router.include_router(classwork.router)
api_router.include_router(uploads.router)
api_router.include_router(files.router)
api_router.include_router(assistant.router)
api_router.include_router(schedule.router)
api_router.include_router(studio.router)
api_router.include_router(notebooks.router)
api_router.include_router(books.router)
api_router.include_router(learning.router)
api_router.include_router(focus.router)
api_router.include_router(exports.router)
api_router.include_router(feedback.router)
api_router.include_router(realtime.router)

__all__ = ["api_router"]

from app.api.v1 import office
api_router.include_router(office.router)
api_router.include_router(workspace.router)
