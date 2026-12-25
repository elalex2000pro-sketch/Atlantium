"""Esquemas Pydantic v2 para /api/v1/platform y /api/v1/admin."""
from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

FeatureMode = Literal["active", "read_only", "maintenance", "hidden"]
SurveyStatus = Literal["draft", "active", "paused", "closed", "retired"]
AnnouncementStatus = Literal["draft", "published", "paused", "retired"]
AnnouncementKind = Literal["announcement", "release", "maintenance", "report_update"]
AnnouncementSeverity = Literal["info", "warning", "success"]
ReportStatus = Literal["open", "in_review", "planned", "resolved", "duplicate", "dismissed"]
ReportPriority = Literal["low", "normal", "high", "critical"]
ProposalStatus = Literal["pending", "approved", "rejected"]
TelemetryEventType = Literal["session_start", "section_view", "action", "client_error", "heartbeat"]

ALLOWED_SECTIONS: frozenset[str] = frozenset(
    {
        "dashboard",
        "planner",
        "schedule",
        "focus",
        "library",
        "academics",
        "documents",
        "office",
        "review",
        "classes",
        "chat",
        "localsend",
        "settings",
        "surveys",
        "feedback",
        "admin",
        "other",
    }
)
ALLOWED_META_KEYS: frozenset[str] = frozenset(
    {"error_code", "status_code", "route_group", "action_name"}
)


# ---------------------------------------------------------------------------
# Plataforma (consumida por alumnos y shell)
# ---------------------------------------------------------------------------


class EffectiveFeatureRead(BaseModel):
    key: str
    label: str
    description: str
    mode: FeatureMode
    reason: str | None = None
    eta_text: str | None = None
    source: str


class SurveyOption(BaseModel):
    id: str = Field(min_length=1, max_length=64)
    label: str = Field(min_length=1, max_length=160)


class SurveyProposalPublicRead(BaseModel):
    id: uuid.UUID
    text: str
    votes_count: int
    voted_by_me: bool = False
    created_at: datetime


class SurveyPublicRead(BaseModel):
    id: uuid.UUID
    title: str
    description: str | None = None
    options: list[SurveyOption]
    allow_other: bool
    allow_user_proposals: bool
    show_on_entry: bool
    user_action: Literal["answered", "skipped"] | None = None
    user_option_id: str | None = None
    user_other_text: str | None = None
    proposals: list[SurveyProposalPublicRead] = Field(default_factory=list)
    ends_at: datetime | None = None


class PlatformStateRead(BaseModel):
    features: dict[str, EffectiveFeatureRead]
    emergency_lock: EffectiveFeatureRead | None = None
    unread_notifications_count: int = 0
    pending_entry_surveys: list[SurveyPublicRead] = Field(default_factory=list)
    maintenance_preview_allowed: bool = False


class PlatformNotificationItem(BaseModel):
    id: uuid.UUID
    title: str
    body: str
    kind: str
    severity: str
    href: str | None = None
    app_version: str | None = None
    published_at: datetime | None = None
    read: bool = False


class PlatformNotificationsResponse(BaseModel):
    announcements: list[PlatformNotificationItem]
    pending_surveys: list[SurveyPublicRead]
    unread_count: int


class SurveyRespondRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    action: Literal["answered", "skipped"]
    option_id: str | None = Field(default=None, max_length=64)
    other_text: str | None = Field(default=None, max_length=400)


class SurveyProposalCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    text: str = Field(min_length=4, max_length=300)

    @field_validator("text")
    @classmethod
    def _clean_text(cls, value: str) -> str:
        cleaned = " ".join(value.split()).strip()
        if len(cleaned) < 4:
            raise ValueError("La propuesta debe tener al menos 4 caracteres.")
        return cleaned


class TelemetryEventItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    event_type: TelemetryEventType
    section: str | None = Field(default=None, max_length=48)
    duration_seconds: int = Field(default=0, ge=0, le=3600)
    app_version: str | None = Field(default=None, max_length=32)
    platform: Literal["web", "desktop"] = "web"
    meta: dict[str, Any] | None = None

    @field_validator("section")
    @classmethod
    def _validate_section(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip().lower()
        return cleaned if cleaned in ALLOWED_SECTIONS else "other"

    @field_validator("meta")
    @classmethod
    def _validate_meta(cls, value: dict[str, Any] | None) -> dict[str, Any] | None:
        if value is None:
            return None
        forbidden = set(value.keys()) - ALLOWED_META_KEYS
        if forbidden:
            raise ValueError(f"Claves no permitidas en telemetría: {sorted(forbidden)}")
        cleaned: dict[str, Any] = {}
        for key, item in value.items():
            if isinstance(item, (int, float, bool)) or item is None:
                cleaned[key] = item
            else:
                cleaned[key] = str(item)[:64]
        return cleaned


class TelemetryBatchRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    events: list[TelemetryEventItem] = Field(min_length=1, max_length=20)


# ---------------------------------------------------------------------------
# Seguridad 2FA TOTP
# ---------------------------------------------------------------------------


class TwoFactorStatusRead(BaseModel):
    totp_enabled: bool
    require_2fa_global: bool
    mfa_verified_in_session: bool
    recovery_codes_remaining: int


class TwoFactorSetupRead(BaseModel):
    secret: str
    otpauth_uri: str
    recovery_codes: list[str]


class TwoFactorCodeRequest(BaseModel):
    code: str = Field(min_length=6, max_length=32)


class TwoFactorDisableRequest(BaseModel):
    password: str = Field(min_length=1, max_length=128)
    code: str = Field(min_length=6, max_length=32)


# ---------------------------------------------------------------------------
# Usuarios y permisos
# ---------------------------------------------------------------------------


class AdminUserSummary(BaseModel):
    id: uuid.UUID
    email: str
    full_name: str | None = None
    username: str | None = None
    timezone: str
    is_verified: bool
    is_superadmin: bool
    is_admin: bool
    admin_permissions: list[str]
    is_suspended: bool
    suspended_at: datetime | None = None
    suspended_reason: str | None = None
    totp_enabled: bool
    created_at: datetime
    last_seen_at: datetime | None = None
    days_inactive: int | None = None
    active_seconds_7d: int = 0
    groups: list[str] = Field(default_factory=list)
    reports_count: int = 0


class AdminActivityPoint(BaseModel):
    event_type: str
    section: str | None
    duration_seconds: int
    app_version: str | None
    platform: str
    meta_json: dict[str, Any] | None = None
    created_at: datetime


class AdminUserDetail(AdminUserSummary):
    admin_notes: str | None = None
    verified_at: datetime | None = None
    recent_activity: list[AdminActivityPoint] = Field(default_factory=list)
    section_seconds_30d: dict[str, int] = Field(default_factory=dict)


class AdminSuspendRequest(BaseModel):
    reason: str = Field(min_length=3, max_length=500)


class AdminReasonRequest(BaseModel):
    reason: str | None = Field(default=None, max_length=500)


class AdminVerificationUpdate(BaseModel):
    is_verified: bool
    reason: str | None = Field(default=None, max_length=500)


class AdminNotesUpdate(BaseModel):
    admin_notes: str | None = Field(default=None, max_length=4000)


class AdminUserGroupsUpdate(BaseModel):
    group_ids: list[uuid.UUID] = Field(default_factory=list)
    reason: str | None = Field(default=None, max_length=500)


class AdminPermissionsUpdate(BaseModel):
    is_superadmin: bool = False
    admin_permissions: list[str] = Field(default_factory=list)
    reason: str = Field(min_length=3, max_length=500)


class AdminDeleteUserRequest(BaseModel):
    confirmation: str = Field(min_length=1, max_length=32)
    reason: str = Field(min_length=3, max_length=500)


# ---------------------------------------------------------------------------
# Feature flags y grupos
# ---------------------------------------------------------------------------


class FeatureFlagRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    key: str
    label: str
    description: str
    mode: str
    reason: str | None
    eta_text: str | None
    enabled_for_groups: list[str]
    enabled_for_user_ids: list[str]
    blocked_user_ids: list[str]
    updated_at: datetime


class FeatureFlagUpdate(BaseModel):
    mode: FeatureMode
    reason: str | None = Field(default=None, max_length=500)
    eta_text: str | None = Field(default=None, max_length=120)
    enabled_for_groups: list[str] = Field(default_factory=list)
    enabled_for_user_ids: list[str] = Field(default_factory=list)
    blocked_user_ids: list[str] = Field(default_factory=list)
    audit_reason: str | None = Field(default=None, max_length=500)


class EmergencyToggleRequest(BaseModel):
    mode: Literal["active", "read_only", "maintenance"]
    reason: str = Field(min_length=3, max_length=500)
    eta_text: str | None = Field(default=None, max_length=120)


class UserGroupRead(BaseModel):
    id: uuid.UUID
    name: str
    description: str | None = None
    member_count: int = 0
    member_ids: list[uuid.UUID] = Field(default_factory=list)
    created_at: datetime


class UserGroupCreate(BaseModel):
    name: str = Field(min_length=2, max_length=64)
    description: str | None = Field(default=None, max_length=300)


class UserGroupUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=64)
    description: str | None = Field(default=None, max_length=300)


# ---------------------------------------------------------------------------
# Reportes ATL-095
# ---------------------------------------------------------------------------


class AdminReportRead(BaseModel):
    id: uuid.UUID
    user_id: uuid.UUID
    user_email: str
    category: str
    message: str
    route: str | None
    app_version: str | None
    platform: str
    status: str
    priority: str
    duplicate_of_id: uuid.UUID | None
    internal_notes: str | None
    resolution_message: str | None
    resolved_at: datetime | None
    sheet_sync_status: str
    sheet_synced_at: datetime | None
    sheet_last_error: str | None
    created_at: datetime
    updated_at: datetime


class AdminReportUpdate(BaseModel):
    status: ReportStatus | None = None
    priority: ReportPriority | None = None
    duplicate_of_id: uuid.UUID | None = None
    internal_notes: str | None = Field(default=None, max_length=4000)
    resolution_message: str | None = Field(default=None, max_length=2000)
    reason: str | None = Field(default=None, max_length=500)


# ---------------------------------------------------------------------------
# Encuestas
# ---------------------------------------------------------------------------


class AdminSurveyCreate(BaseModel):
    title: str = Field(min_length=3, max_length=200)
    description: str | None = Field(default=None, max_length=2000)
    status: SurveyStatus = "draft"
    options: list[SurveyOption] = Field(default_factory=list, max_length=20)
    allow_other: bool = True
    allow_user_proposals: bool = True
    show_on_entry: bool = True
    target_groups: list[str] = Field(default_factory=list)
    target_user_ids: list[str] = Field(default_factory=list)
    starts_at: datetime | None = None
    ends_at: datetime | None = None


class AdminSurveyUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=3, max_length=200)
    description: str | None = Field(default=None, max_length=2000)
    status: SurveyStatus | None = None
    options: list[SurveyOption] | None = Field(default=None, max_length=20)
    allow_other: bool | None = None
    allow_user_proposals: bool | None = None
    show_on_entry: bool | None = None
    target_groups: list[str] | None = None
    target_user_ids: list[str] | None = None
    starts_at: datetime | None = None
    ends_at: datetime | None = None


class AdminSurveyRead(BaseModel):
    id: uuid.UUID
    title: str
    description: str | None
    status: str
    options: list[SurveyOption]
    allow_other: bool
    allow_user_proposals: bool
    show_on_entry: bool
    target_groups: list[str]
    target_user_ids: list[str]
    starts_at: datetime | None
    ends_at: datetime | None
    responses_count: int = 0
    skipped_count: int = 0
    proposals_pending: int = 0
    created_at: datetime
    updated_at: datetime


class SurveyProposalModerationUpdate(BaseModel):
    status: ProposalStatus


# ---------------------------------------------------------------------------
# Comunicados
# ---------------------------------------------------------------------------


class AdminAnnouncementCreate(BaseModel):
    title: str = Field(min_length=3, max_length=200)
    body: str = Field(min_length=3, max_length=4000)
    kind: AnnouncementKind = "announcement"
    severity: AnnouncementSeverity = "info"
    href: str | None = Field(default=None, max_length=200)
    status: AnnouncementStatus = "draft"
    target_groups: list[str] = Field(default_factory=list)
    target_user_ids: list[str] = Field(default_factory=list)
    app_version: str | None = Field(default=None, max_length=32)
    expires_at: datetime | None = None


class AdminAnnouncementUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=3, max_length=200)
    body: str | None = Field(default=None, min_length=3, max_length=4000)
    kind: AnnouncementKind | None = None
    severity: AnnouncementSeverity | None = None
    href: str | None = Field(default=None, max_length=200)
    status: AnnouncementStatus | None = None
    target_groups: list[str] | None = None
    target_user_ids: list[str] | None = None
    app_version: str | None = Field(default=None, max_length=32)
    expires_at: datetime | None = None


class AdminAnnouncementRead(BaseModel):
    id: uuid.UUID
    title: str
    body: str
    kind: str
    severity: str
    href: str | None
    status: str
    target_groups: list[str]
    target_user_ids: list[str]
    app_version: str | None
    published_at: datetime | None
    expires_at: datetime | None
    read_count: int = 0
    created_at: datetime
    updated_at: datetime


# ---------------------------------------------------------------------------
# Auditoría
# ---------------------------------------------------------------------------


class AdminAuditLogRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    actor_id: uuid.UUID | None
    actor_email: str
    action: str
    target_type: str
    target_id: str | None
    reason: str | None
    before_json: dict[str, Any] | None
    after_json: dict[str, Any] | None
    ip_prefix: str | None
    created_at: datetime
