"""Router agregador del panel de administración (/api/v1/admin)."""
from fastapi import APIRouter

from app.api.v1.admin import (
    analytics,
    announcements,
    audit,
    features,
    operations,
    reports,
    security,
    surveys,
    users,
)

admin_router = APIRouter(prefix="/admin", tags=["admin"])
admin_router.include_router(security.router)
admin_router.include_router(users.router)
admin_router.include_router(features.router)
admin_router.include_router(reports.router)
admin_router.include_router(surveys.router)
admin_router.include_router(announcements.router)
admin_router.include_router(analytics.router)
admin_router.include_router(operations.router)
admin_router.include_router(audit.router)

__all__ = ["admin_router"]
