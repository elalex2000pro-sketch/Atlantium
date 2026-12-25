"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  Activity,
  BarChart3,
  Bug,
  KeyRound,
  LayoutDashboard,
  Loader2,
  Megaphone,
  MessageSquareText,
  ShieldCheck,
  SlidersHorizontal,
  Users,
} from "lucide-react";

import { useAuth } from "@/components/auth-provider";
import { AdminOverviewTab } from "@/components/admin/admin-overview-tab";
import { AdminUsersTab } from "@/components/admin/admin-users-tab";
import { AdminFeaturesTab } from "@/components/admin/admin-features-tab";
import { AdminReportsTab } from "@/components/admin/admin-reports-tab";
import { AdminSurveysTab } from "@/components/admin/admin-surveys-tab";
import { AdminAnnouncementsTab } from "@/components/admin/admin-announcements-tab";
import { AdminAnalyticsTab } from "@/components/admin/admin-analytics-tab";
import { AdminAuditTab } from "@/components/admin/admin-audit-tab";
import { Button } from "@/components/ui/button";
import { adminApi, type TwoFactorStatus } from "@/lib/admin-api";
import { ApiError, tokenStore } from "@/lib/api";
import { cn } from "@/lib/utils";

type AdminTabId =
  | "overview"
  | "users"
  | "features"
  | "reports"
  | "surveys"
  | "announcements"
  | "analytics"
  | "audit";

const TABS: {
  id: AdminTabId;
  label: string;
  icon: typeof LayoutDashboard;
  permission?: string;
}[] = [
  { id: "overview", label: "Resumen", icon: LayoutDashboard, permission: "operations.manage" },
  { id: "users", label: "Usuarios", icon: Users, permission: "users.read" },
  { id: "features", label: "Mantenimiento", icon: SlidersHorizontal, permission: "maintenance.manage" },
  { id: "reports", label: "Reportes", icon: Bug, permission: "reports.manage" },
  { id: "surveys", label: "Encuestas", icon: MessageSquareText, permission: "surveys.manage" },
  { id: "announcements", label: "Comunicados", icon: Megaphone, permission: "announcements.manage" },
  { id: "analytics", label: "Analíticas", icon: BarChart3, permission: "analytics.read" },
  { id: "audit", label: "Auditoría y 2FA", icon: Activity, permission: "audit.read" },
];

export function AdminShell() {
  const { user, refreshUser } = useAuth();
  const reduced = useReducedMotion();
  const [twoFactorStatus, setTwoFactorStatus] = useState<TwoFactorStatus | null>(null);
  const [mfaCode, setMfaCode] = useState("");
  const [mfaBusy, setMfaBusy] = useState(false);
  const [mfaError, setMfaError] = useState<string | null>(null);

  const allowedTabs = useMemo(() => {
    if (!user) return [];
    if (user.is_superadmin) return TABS;
    const perms = new Set(user.admin_permissions ?? []);
    const visible = TABS.filter((tab) => !tab.permission || perms.has(tab.permission));
    if (!visible.some((t) => t.id === "audit")) {
      visible.push(TABS[TABS.length - 1]);
    }
    return visible;
  }, [user]);

  const [activeTab, setActiveTab] = useState<AdminTabId>(() => allowedTabs[0]?.id ?? "audit");

  const load2fa = useCallback(async () => {
    try {
      const status = await adminApi.twoFactorStatus();
      setTwoFactorStatus(status);
    } catch {
      // Si el backend no responde, cada pestaña reporta su error.
    }
  }, []);

  useEffect(() => {
    void load2fa();
  }, [load2fa]);

  useEffect(() => {
    if (allowedTabs.length > 0 && !allowedTabs.some((t) => t.id === activeTab)) {
      setActiveTab(allowedTabs[0].id);
    }
  }, [allowedTabs, activeTab]);

  const needsMfaVerification = Boolean(
    twoFactorStatus &&
      (twoFactorStatus.require_2fa_global || twoFactorStatus.totp_enabled) &&
      !twoFactorStatus.mfa_verified_in_session &&
      activeTab !== "audit",
  );

  async function handleVerify2fa(event: FormEvent) {
    event.preventDefault();
    if (!mfaCode.trim() || mfaBusy) return;
    setMfaBusy(true);
    setMfaError(null);
    try {
      const res = await adminApi.twoFactorVerify(mfaCode.trim());
      tokenStore.set(res.access_token);
      setMfaCode("");
      await load2fa();
      await refreshUser();
    } catch (err) {
      if (err instanceof ApiError) setMfaError(err.message);
      else setMfaError("Código inválido.");
    } finally {
      setMfaBusy(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-7xl space-y-5 px-4 py-4 md:px-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="flex items-center gap-1.5 text-[12px] font-medium text-primary">
            <ShieldCheck className="h-3.5 w-3.5" />
            Panel privado · Solo administradores
          </p>
          <h1 className="mt-0.5 text-[24px] font-semibold tracking-[-0.03em] text-foreground">
            Administración de Atlantium
          </h1>
          <p className="mt-0.5 text-[13px] text-muted-foreground">
            Control operativo, mantenimiento, encuestas, reportes, comunicados y auditoría. Sin lectura de contenido privado ni pulsaciones.
          </p>
        </div>
        {user?.is_superadmin ? (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/25 bg-primary/10 px-3 py-1 text-[12px] font-medium text-primary">
            <ShieldCheck className="h-3.5 w-3.5" />
            Superadmin
          </span>
        ) : null}
      </header>

      {/* Selector de pestañas con indicador compartido layoutId */}
      <div
        role="tablist"
        aria-label="Secciones de administración"
        className="flex gap-1 overflow-x-auto rounded-2xl border border-[var(--ws-border)] bg-black/[0.025] p-1 backdrop-blur-xl dark:bg-white/[0.03]"
      >
        {allowedTabs.map((tab) => {
          const Icon = tab.icon;
          const selected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => setActiveTab(tab.id)}
              className={cn(
                "relative flex shrink-0 items-center gap-1.5 rounded-xl px-3 py-2 text-[12.5px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                selected ? "text-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {selected ? (
                <motion.span
                  layoutId="admin-active-tab"
                  transition={
                    reduced ? { duration: 0 } : { type: "spring", stiffness: 420, damping: 34 }
                  }
                  className="absolute inset-0 rounded-xl border border-black/[0.07] bg-white shadow-sm dark:border-white/[0.12] dark:bg-white/[0.11]"
                />
              ) : null}
              <Icon className="relative z-10 h-3.5 w-3.5 shrink-0" />
              <span className="relative z-10 whitespace-nowrap">{tab.label}</span>
            </button>
          );
        })}
      </div>

      {needsMfaVerification ? (
        <div className="ws-surface mx-auto max-w-md rounded-3xl border border-[var(--ws-border)] p-6">
          <div className="mb-3 flex items-center gap-2 text-primary">
            <KeyRound className="h-5 w-5" />
            <h2 className="text-[16px] font-semibold text-foreground">Verificación en dos pasos (2FA)</h2>
          </div>
          {twoFactorStatus?.totp_enabled ? (
            <form onSubmit={handleVerify2fa} className="space-y-3">
              <p className="text-[13px] text-muted-foreground">
                Introduce el código de 6 dígitos de tu app autenticadora o un código de respaldo de un solo uso.
              </p>
              <input
                type="text"
                value={mfaCode}
                onChange={(e) => setMfaCode(e.target.value)}
                placeholder="123456 o XXXX-XXXX"
                autoComplete="one-time-code"
                className="w-full rounded-xl border border-[var(--ws-border)] bg-background/80 px-3 py-2 text-[14px] tracking-wider outline-none focus:ring-2 focus:ring-ring"
              />
              {mfaError ? (
                <p role="alert" className="text-[12.5px] text-rose-600 dark:text-rose-400">
                  {mfaError}
                </p>
              ) : null}
              <div className="flex items-center justify-end gap-2">
                <Button type="button" variant="ghost" size="sm" onClick={() => setActiveTab("audit")}>
                  Ir a Seguridad 2FA
                </Button>
                <Button type="submit" size="sm" disabled={mfaBusy}>
                  {mfaBusy ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}
                  Verificar
                </Button>
              </div>
            </form>
          ) : (
            <div className="space-y-3">
              <p className="text-[13px] text-muted-foreground">
                El servidor exige 2FA obligatorio para el panel de administración. Configura tu app autenticadora en la pestaña «Auditoría y 2FA».
              </p>
              <Button size="sm" onClick={() => setActiveTab("audit")}>
                Configurar 2FA ahora
              </Button>
            </div>
          )}
        </div>
      ) : (
        <AnimatePresence mode="wait">
          <motion.div
            key={activeTab}
            initial={reduced ? false : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, y: -4 }}
            transition={{ duration: reduced ? 0 : 0.16 }}
            role="tabpanel"
          >
            {activeTab === "overview" ? <AdminOverviewTab onNavigate={setActiveTab} /> : null}
            {activeTab === "users" ? <AdminUsersTab /> : null}
            {activeTab === "features" ? <AdminFeaturesTab /> : null}
            {activeTab === "reports" ? <AdminReportsTab /> : null}
            {activeTab === "surveys" ? <AdminSurveysTab /> : null}
            {activeTab === "announcements" ? <AdminAnnouncementsTab /> : null}
            {activeTab === "analytics" ? <AdminAnalyticsTab /> : null}
            {activeTab === "audit" ? (
              <AdminAuditTab onSecurityChanged={() => void load2fa()} />
            ) : null}
          </motion.div>
        </AnimatePresence>
      )}
    </div>
  );
}
