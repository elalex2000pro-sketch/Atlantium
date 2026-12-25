// Cliente tipado para /api/v1/platform y /api/v1/admin (separado de lib/api.ts para carga diferida).
import { apiBase, apiRequest, tokenStore } from "@/lib/api";

export type FeatureMode = "active" | "read_only" | "maintenance" | "hidden";
export type SurveyStatus = "draft" | "active" | "paused" | "closed" | "retired";
export type AnnouncementStatus = "draft" | "published" | "paused" | "retired";
export type AnnouncementKind = "announcement" | "release" | "maintenance" | "report_update";
export type AnnouncementSeverity = "info" | "warning" | "success";
export type ReportStatus = "open" | "in_review" | "planned" | "resolved" | "duplicate" | "dismissed";
export type ReportPriority = "low" | "normal" | "high" | "critical";
export type ProposalStatus = "pending" | "approved" | "rejected";

export interface EffectiveFeature {
  key: string;
  label: string;
  description: string;
  mode: FeatureMode;
  reason: string | null;
  eta_text: string | null;
  source: string;
}

export interface SurveyOption {
  id: string;
  label: string;
}

export interface SurveyProposalPublic {
  id: string;
  text: string;
  votes_count: number;
  voted_by_me: boolean;
  created_at: string;
}

export interface SurveyPublic {
  id: string;
  title: string;
  description: string | null;
  options: SurveyOption[];
  allow_other: boolean;
  allow_user_proposals: boolean;
  show_on_entry: boolean;
  user_action: "answered" | "skipped" | null;
  user_option_id: string | null;
  user_other_text: string | null;
  proposals: SurveyProposalPublic[];
  ends_at: string | null;
}

export interface PlatformState {
  features: Record<string, EffectiveFeature>;
  emergency_lock: EffectiveFeature | null;
  unread_notifications_count: number;
  pending_entry_surveys: SurveyPublic[];
  maintenance_preview_allowed: boolean;
}

export interface PlatformAnnouncementItem {
  id: string;
  title: string;
  body: string;
  kind: AnnouncementKind | string;
  severity: AnnouncementSeverity | string;
  href: string | null;
  app_version: string | null;
  published_at: string | null;
  read: boolean;
}

export interface PlatformNotifications {
  announcements: PlatformAnnouncementItem[];
  pending_surveys: SurveyPublic[];
  unread_count: number;
}

export interface TwoFactorStatus {
  totp_enabled: boolean;
  require_2fa_global: boolean;
  mfa_verified_in_session: boolean;
  recovery_codes_remaining: number;
}

export interface TwoFactorSetup {
  secret: string;
  otpauth_uri: string;
  recovery_codes: string[];
}

export interface AdminUserSummary {
  id: string;
  email: string;
  full_name: string | null;
  username: string | null;
  timezone: string;
  is_verified: boolean;
  is_superadmin: boolean;
  is_admin: boolean;
  admin_permissions: string[];
  is_suspended: boolean;
  suspended_at: string | null;
  suspended_reason: string | null;
  totp_enabled: boolean;
  created_at: string;
  last_seen_at: string | null;
  days_inactive: number | null;
  active_seconds_7d: number;
  groups: string[];
  reports_count: number;
}

export interface AdminActivityPoint {
  event_type: string;
  section: string | null;
  duration_seconds: number;
  app_version: string | null;
  platform: string;
  meta_json: Record<string, unknown> | null;
  created_at: string;
}

export interface AdminUserDetail extends AdminUserSummary {
  admin_notes: string | null;
  verified_at: string | null;
  recent_activity: AdminActivityPoint[];
  section_seconds_30d: Record<string, number>;
}

export interface FeatureFlagAdmin {
  id: string;
  key: string;
  label: string;
  description: string;
  mode: FeatureMode;
  reason: string | null;
  eta_text: string | null;
  enabled_for_groups: string[];
  enabled_for_user_ids: string[];
  blocked_user_ids: string[];
  updated_at: string;
}

export interface UserGroupAdmin {
  id: string;
  name: string;
  description: string | null;
  member_count: number;
  member_ids: string[];
  created_at: string;
}

export interface AdminReport {
  id: string;
  user_id: string;
  user_email: string;
  category: string;
  message: string;
  route: string | null;
  app_version: string | null;
  platform: string;
  status: ReportStatus;
  priority: ReportPriority;
  duplicate_of_id: string | null;
  internal_notes: string | null;
  resolution_message: string | null;
  resolved_at: string | null;
  sheet_sync_status: string;
  sheet_synced_at: string | null;
  sheet_last_error: string | null;
  created_at: string;
  updated_at: string;
}

export interface SheetsStatus {
  configured: boolean;
  spreadsheet_configured: boolean;
  feedback_tab: string;
  state_tab: string;
  counts: {
    pending: number;
    pending_config: number;
    synced: number;
    failed: number;
  };
  recent_errors: string[];
}

export interface AdminSurvey {
  id: string;
  title: string;
  description: string | null;
  status: SurveyStatus;
  options: SurveyOption[];
  allow_other: boolean;
  allow_user_proposals: boolean;
  show_on_entry: boolean;
  target_groups: string[];
  target_user_ids: string[];
  starts_at: string | null;
  ends_at: string | null;
  responses_count: number;
  skipped_count: number;
  proposals_pending: number;
  created_at: string;
  updated_at: string;
}

export interface AdminSurveyResults {
  survey_id: string;
  total_answered: number;
  total_skipped: number;
  options: { id: string; label: string; count: number; percent: number }[];
  other_texts: string[];
  proposals: {
    id: string;
    text: string;
    status: ProposalStatus;
    votes_count: number;
    created_at: string | null;
  }[];
}

export interface AdminAnnouncement {
  id: string;
  title: string;
  body: string;
  kind: AnnouncementKind;
  severity: AnnouncementSeverity;
  href: string | null;
  status: AnnouncementStatus;
  target_groups: string[];
  target_user_ids: string[];
  app_version: string | null;
  published_at: string | null;
  expires_at: string | null;
  read_count: number;
  created_at: string;
  updated_at: string;
}

export interface AdminAnalyticsOverview {
  period_days: number;
  privacy_scope: string;
  kpis: {
    total_users: number;
    new_users_period: number;
    suspended_users: number;
    dau: number;
    wau: number;
    mau: number;
    inactive_7d: number;
    inactive_30d: number;
    retention_7d_pct: number;
    active_minutes_period: number;
    open_reports: number;
  };
  sections: {
    section: string;
    events: number;
    active_seconds: number;
    active_minutes: number;
    unique_users: number;
  }[];
  errors_by_version: {
    section: string;
    app_version: string;
    platform: string;
    count: number;
  }[];
  users_activity: {
    user_id: string;
    email: string;
    full_name: string | null;
    last_seen_at: string | null;
    days_inactive: number | null;
    events: number;
    active_minutes: number;
  }[];
}

export interface OperationsHealth {
  environment: string;
  storage_backend: string;
  db_latency_ms: number;
  ws_connections: number;
  emergency_mode: FeatureMode;
  emergency_reason: string | null;
  admin_require_2fa: boolean;
  counts: {
    users_total: number;
    users_active_7d: number;
    users_inactive_7d: number;
    reports_open: number;
    surveys_active: number;
    classes_total: number;
    documents_total: number;
    storage_used_mb: number;
    storage_limit_mb: number;
    cleanup_pending: number;
  };
  sheets: SheetsStatus;
}

export interface AdminAuditEntry {
  id: string;
  actor_id: string | null;
  actor_email: string;
  action: string;
  target_type: string;
  target_id: string | null;
  reason: string | null;
  before_json: Record<string, unknown> | null;
  after_json: Record<string, unknown> | null;
  ip_prefix: string | null;
  created_at: string;
}

export const ALL_ADMIN_PERMISSIONS: { key: string; label: string }[] = [
  { key: "users.read", label: "Ver cuentas y actividad" },
  { key: "users.manage", label: "Suspender, verificar y editar notas" },
  { key: "users.delete", label: "Eliminar cuentas definitivamente" },
  { key: "permissions.manage", label: "Gestionar permisos (superadmin)" },
  { key: "maintenance.manage", label: "Mantenimiento, flags y grupos" },
  { key: "surveys.manage", label: "Encuestas y votaciones" },
  { key: "reports.manage", label: "Triaje de reportes (ATL-095)" },
  { key: "sheets.manage", label: "Sincronizar Google Sheets" },
  { key: "announcements.manage", label: "Comunicados y novedades" },
  { key: "analytics.read", label: "Ver analíticas" },
  { key: "operations.manage", label: "Salud operativa y exportaciones" },
  { key: "audit.read", label: "Consultar auditoría" },
];

export const platformApi = {
  state: () => apiRequest<PlatformState>("/api/v1/platform/state", { cache: "no-store" }),
  notifications: () =>
    apiRequest<PlatformNotifications>("/api/v1/platform/notifications", { cache: "no-store" }),
  markNotificationRead: (announcementId: string) =>
    apiRequest<{ read: boolean }>(`/api/v1/platform/notifications/${announcementId}/read`, {
      method: "POST",
    }),
  surveys: () => apiRequest<SurveyPublic[]>("/api/v1/platform/surveys", { cache: "no-store" }),
  respondSurvey: (
    surveyId: string,
    payload: { action: "answered" | "skipped"; option_id?: string | null; other_text?: string | null },
  ) =>
    apiRequest<{ status: string; action: string }>(`/api/v1/platform/surveys/${surveyId}/respond`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  createProposal: (surveyId: string, text: string) =>
    apiRequest<{ id: string; status: string }>(`/api/v1/platform/surveys/${surveyId}/proposals`, {
      method: "POST",
      body: JSON.stringify({ text }),
    }),
  toggleProposalVote: (proposalId: string) =>
    apiRequest<{ voted: boolean; votes_count: number }>(
      `/api/v1/platform/surveys/proposals/${proposalId}/vote`,
      { method: "POST" },
    ),
};

function qs(params: Record<string, string | number | undefined | null>): string {
  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && String(v).trim() !== "") {
      search.set(k, String(v));
    }
  }
  const built = search.toString();
  return built ? `?${built}` : "";
}

export async function downloadAdminFile(path: string, filename: string): Promise<void> {
  const token = tokenStore.get();
  const res = await fetch(`${apiBase()}${path}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
  });
  if (!res.ok) throw new Error("No se pudo descargar el archivo.");
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const adminApi = {
  // Seguridad 2FA
  twoFactorStatus: () =>
    apiRequest<TwoFactorStatus>("/api/v1/admin/security/2fa/status", { cache: "no-store" }),
  twoFactorSetup: () =>
    apiRequest<TwoFactorSetup>("/api/v1/admin/security/2fa/setup", { method: "POST" }),
  twoFactorEnable: (code: string) =>
    apiRequest<{ access_token: string }>("/api/v1/admin/security/2fa/enable", {
      method: "POST",
      body: JSON.stringify({ code }),
    }),
  twoFactorVerify: (code: string) =>
    apiRequest<{ access_token: string }>("/api/v1/admin/security/2fa/verify", {
      method: "POST",
      body: JSON.stringify({ code }),
    }),
  twoFactorDisable: (password: string, code: string) =>
    apiRequest<{ totp_enabled: boolean }>("/api/v1/admin/security/2fa/disable", {
      method: "POST",
      body: JSON.stringify({ password, code }),
    }),

  // Usuarios
  users: (params: { search?: string; filter_by?: string; limit?: number } = {}) =>
    apiRequest<AdminUserSummary[]>(`/api/v1/admin/users${qs(params)}`, { cache: "no-store" }),
  userDetail: (id: string) =>
    apiRequest<AdminUserDetail>(`/api/v1/admin/users/${id}`, { cache: "no-store" }),
  suspendUser: (id: string, reason: string) =>
    apiRequest(`/api/v1/admin/users/${id}/suspend`, {
      method: "POST",
      body: JSON.stringify({ reason }),
    }),
  reactivateUser: (id: string, reason?: string) =>
    apiRequest(`/api/v1/admin/users/${id}/reactivate`, {
      method: "POST",
      body: JSON.stringify({ reason }),
    }),
  forceLogout: (id: string, reason?: string) =>
    apiRequest(`/api/v1/admin/users/${id}/force-logout`, {
      method: "POST",
      body: JSON.stringify({ reason }),
    }),
  setVerification: (id: string, is_verified: boolean, reason?: string) =>
    apiRequest(`/api/v1/admin/users/${id}/verification`, {
      method: "PATCH",
      body: JSON.stringify({ is_verified, reason }),
    }),
  setNotes: (id: string, admin_notes: string) =>
    apiRequest(`/api/v1/admin/users/${id}/notes`, {
      method: "PATCH",
      body: JSON.stringify({ admin_notes }),
    }),
  setUserGroups: (id: string, group_ids: string[], reason?: string) =>
    apiRequest(`/api/v1/admin/users/${id}/groups`, {
      method: "PUT",
      body: JSON.stringify({ group_ids, reason }),
    }),
  setPermissions: (
    id: string,
    payload: { is_superadmin: boolean; admin_permissions: string[]; reason: string },
  ) =>
    apiRequest(`/api/v1/admin/users/${id}/permissions`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  deleteUser: (id: string, confirmation: string, reason: string) =>
    apiRequest(`/api/v1/admin/users/${id}`, {
      method: "DELETE",
      body: JSON.stringify({ confirmation, reason }),
    }),

  // Flags y grupos
  features: () => apiRequest<FeatureFlagAdmin[]>("/api/v1/admin/features", { cache: "no-store" }),
  updateFeature: (
    key: string,
    payload: {
      mode: FeatureMode;
      reason: string | null;
      eta_text: string | null;
      enabled_for_groups: string[];
      enabled_for_user_ids: string[];
      blocked_user_ids: string[];
      audit_reason?: string;
    },
  ) =>
    apiRequest<FeatureFlagAdmin>(`/api/v1/admin/features/${key}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  toggleEmergency: (payload: {
    mode: "active" | "read_only" | "maintenance";
    reason: string;
    eta_text?: string | null;
  }) =>
    apiRequest<FeatureFlagAdmin>("/api/v1/admin/features/emergency", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  groups: () => apiRequest<UserGroupAdmin[]>("/api/v1/admin/groups", { cache: "no-store" }),
  createGroup: (name: string, description?: string) =>
    apiRequest<UserGroupAdmin>("/api/v1/admin/groups", {
      method: "POST",
      body: JSON.stringify({ name, description }),
    }),
  deleteGroup: (id: string) =>
    apiRequest(`/api/v1/admin/groups/${id}`, { method: "DELETE" }),

  // Reportes ATL-095 y Google Sheets
  reports: (params: { status?: string; category?: string; priority?: string; search?: string } = {}) =>
    apiRequest<{ items: AdminReport[]; counts: Record<string, number> }>(
      `/api/v1/admin/reports${qs(params)}`,
      { cache: "no-store" },
    ),
  updateReport: (
    id: string,
    payload: {
      status?: ReportStatus;
      priority?: ReportPriority;
      duplicate_of_id?: string | null;
      internal_notes?: string | null;
      resolution_message?: string | null;
      reason?: string;
    },
  ) =>
    apiRequest<AdminReport>(`/api/v1/admin/reports/${id}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  sheetsStatus: () =>
    apiRequest<SheetsStatus>("/api/v1/admin/reports/sheets/status", { cache: "no-store" }),
  syncSheetsNow: () =>
    apiRequest<Record<string, unknown>>("/api/v1/admin/reports/sheets/sync", { method: "POST" }),

  // Encuestas
  surveys: () => apiRequest<AdminSurvey[]>("/api/v1/admin/surveys", { cache: "no-store" }),
  createSurvey: (payload: {
    title: string;
    description?: string | null;
    status: SurveyStatus;
    options: SurveyOption[];
    allow_other: boolean;
    allow_user_proposals: boolean;
    show_on_entry: boolean;
    target_groups: string[];
  }) =>
    apiRequest<AdminSurvey>("/api/v1/admin/surveys", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateSurvey: (id: string, payload: Record<string, unknown>) =>
    apiRequest<AdminSurvey>(`/api/v1/admin/surveys/${id}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deleteSurvey: (id: string) =>
    apiRequest(`/api/v1/admin/surveys/${id}`, { method: "DELETE" }),
  surveyResults: (id: string) =>
    apiRequest<AdminSurveyResults>(`/api/v1/admin/surveys/${id}/results`, { cache: "no-store" }),
  moderateProposal: (proposalId: string, status: ProposalStatus) =>
    apiRequest(`/api/v1/admin/surveys/proposals/${proposalId}`, {
      method: "PATCH",
      body: JSON.stringify({ status }),
    }),

  // Comunicados
  announcements: () =>
    apiRequest<AdminAnnouncement[]>("/api/v1/admin/announcements", { cache: "no-store" }),
  createAnnouncement: (payload: {
    title: string;
    body: string;
    kind: AnnouncementKind;
    severity: AnnouncementSeverity;
    href?: string | null;
    status: AnnouncementStatus;
    target_groups: string[];
    app_version?: string | null;
  }) =>
    apiRequest<AdminAnnouncement>("/api/v1/admin/announcements", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateAnnouncement: (id: string, payload: Record<string, unknown>) =>
    apiRequest<AdminAnnouncement>(`/api/v1/admin/announcements/${id}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deleteAnnouncement: (id: string) =>
    apiRequest(`/api/v1/admin/announcements/${id}`, { method: "DELETE" }),

  // Analíticas, operación y auditoría
  analytics: (days = 30) =>
    apiRequest<AdminAnalyticsOverview>(`/api/v1/admin/analytics/overview?days=${days}`, {
      cache: "no-store",
    }),
  operationsHealth: () =>
    apiRequest<OperationsHealth>("/api/v1/admin/operations/health", { cache: "no-store" }),
  auditLogs: (params: { action?: string; actor_email?: string; target_type?: string } = {}) =>
    apiRequest<AdminAuditEntry[]>(`/api/v1/admin/audit${qs(params)}`, { cache: "no-store" }),
};
