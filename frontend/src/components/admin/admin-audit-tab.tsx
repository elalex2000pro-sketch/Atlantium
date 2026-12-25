"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Copy, KeyRound, Loader2, ShieldCheck } from "lucide-react";

import { useAuth } from "@/components/auth-provider";
import { Button } from "@/components/ui/button";
import {
  adminApi,
  type AdminAuditEntry,
  type TwoFactorSetup,
  type TwoFactorStatus,
} from "@/lib/admin-api";
import { tokenStore } from "@/lib/api";

export function AdminAuditTab({
  onSecurityChanged,
}: {
  onSecurityChanged: () => void;
}) {
  const { refreshUser } = useAuth();
  const [logs, setLogs] = useState<AdminAuditEntry[]>([]);
  const [actionFilter, setActionFilter] = useState("");
  const [actorFilter, setActorFilter] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [loadingLogs, setLoadingLogs] = useState(true);
  const [status, setStatus] = useState<TwoFactorStatus | null>(null);
  const [setupData, setSetupData] = useState<TwoFactorSetup | null>(null);
  const [code, setCode] = useState("");
  const [disablePassword, setDisablePassword] = useState("");
  const [disableCode, setDisableCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoadingLogs(true);
    setError(null);
    const [statusRes, auditRes] = await Promise.allSettled([
      adminApi.twoFactorStatus(),
      adminApi.auditLogs({
        action: actionFilter || undefined,
        actor_email: actorFilter || undefined,
      }),
    ]);
    if (statusRes.status === "fulfilled") setStatus(statusRes.value);
    if (auditRes.status === "fulfilled") setLogs(auditRes.value);
    else setLogs([]);
    setLoadingLogs(false);
  }, [actionFilter, actorFilter]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function handleStartSetup() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      setSetupData(await adminApi.twoFactorSetup());
      setNotice("Escanea o añade la clave en Google Authenticator / Authy y guarda los códigos de respaldo.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo iniciar la configuración 2FA.");
    } finally {
      setBusy(false);
    }
  }

  async function handleEnable(event: FormEvent) {
    event.preventDefault();
    if (!code.trim()) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await adminApi.twoFactorEnable(code.trim());
      tokenStore.set(res.access_token);
      setSetupData(null);
      setCode("");
      setNotice("2FA activado y verificado en esta sesión.");
      onSecurityChanged();
      await refreshUser();
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo activar 2FA.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDisable(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await adminApi.twoFactorDisable(disablePassword, disableCode.trim());
      setDisablePassword("");
      setDisableCode("");
      setNotice("2FA desactivado.");
      onSecurityChanged();
      await refreshUser();
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo desactivar 2FA.");
    } finally {
      setBusy(false);
    }
  }

  function copyText(value: string) {
    void navigator.clipboard?.writeText(value);
    setNotice("Copiado al portapapeles.");
  }

  return (
    <div className="space-y-5">
      {error ? (
        <p role="alert" className="rounded-xl bg-rose-500/10 px-4 py-2.5 text-[13px] text-rose-700 dark:text-rose-300">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p role="status" className="rounded-xl bg-emerald-500/10 px-4 py-2.5 text-[13px] text-emerald-700 dark:text-emerald-300">
          {notice}
        </p>
      ) : null}

      {/* Seguridad y 2FA TOTP */}
      <section className="ws-surface space-y-3 rounded-2xl border border-[var(--ws-border)] p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 text-[15px] font-semibold">
              <KeyRound className="h-4 w-4 text-primary" /> Seguridad y 2FA (TOTP)
            </h2>
            <p className="text-[12.5px] text-muted-foreground">
              Estado: <strong>{status?.totp_enabled ? "Activado" : "Desactivado"}</strong> ·
              Exigencia global en servidor: {status?.require_2fa_global ? "Obligatorio" : "Opcional"}
              {status?.totp_enabled ? ` · Códigos de respaldo restantes: ${status.recovery_codes_remaining}` : ""}
            </p>
          </div>
          {!status?.totp_enabled ? (
            <Button size="sm" disabled={busy} onClick={() => void handleStartSetup()}>
              <ShieldCheck className="mr-1.5 h-3.5 w-3.5" /> Configurar 2FA
            </Button>
          ) : null}
        </div>

        {setupData ? (
          <div className="space-y-3 rounded-xl border border-primary/25 bg-primary/[0.05] p-4">
            <div className="space-y-1 text-[12.5px]">
              <p className="font-medium">Clave Base32 (manual):</p>
              <div className="flex items-center gap-2">
                <code className="break-all rounded bg-background/80 px-2 py-1 text-[12px]">
                  {setupData.secret}
                </code>
                <Button variant="ghost" size="sm" onClick={() => copyText(setupData.secret)}>
                  <Copy className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
            <div className="space-y-1 text-[12.5px]">
              <p className="font-medium">URI otpauth:// (Google Authenticator / Authy):</p>
              <div className="flex items-center gap-2">
                <code className="max-w-full truncate rounded bg-background/80 px-2 py-1 text-[11px]">
                  {setupData.otpauth_uri}
                </code>
                <Button variant="ghost" size="sm" onClick={() => copyText(setupData.otpauth_uri)}>
                  <Copy className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
            <div className="space-y-1">
              <p className="text-[12px] font-medium">Códigos de respaldo (un solo uso):</p>
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                {setupData.recovery_codes.map((rc) => (
                  <code
                    key={rc}
                    className="rounded border border-[var(--ws-border)] bg-background/80 px-2 py-1 text-center text-[12px]"
                  >
                    {rc}
                  </code>
                ))}
              </div>
              <Button
                variant="outline"
                size="sm"
                className="mt-1"
                onClick={() => copyText(setupData.recovery_codes.join("\n"))}
              >
                <Copy className="mr-1.5 h-3.5 w-3.5" /> Copiar códigos
              </Button>
            </div>
            <form onSubmit={handleEnable} className="flex flex-wrap gap-2 pt-1">
              <input
                type="text"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="Código de 6 dígitos"
                className="min-w-[180px] rounded-lg border border-[var(--ws-border)] bg-background/80 px-3 py-1.5 text-[13px]"
              />
              <Button type="submit" size="sm" disabled={busy}>
                Activar y verificar
              </Button>
            </form>
          </div>
        ) : null}

        {status?.totp_enabled ? (
          <form onSubmit={handleDisable} className="flex flex-wrap gap-2 border-t border-[var(--ws-border)] pt-3">
            <input
              type="password"
              value={disablePassword}
              onChange={(e) => setDisablePassword(e.target.value)}
              placeholder="Contraseña actual"
              className="rounded-lg border border-[var(--ws-border)] bg-background/80 px-3 py-1.5 text-[12.5px]"
            />
            <input
              type="text"
              value={disableCode}
              onChange={(e) => setDisableCode(e.target.value)}
              placeholder="Código 2FA o respaldo"
              className="rounded-lg border border-[var(--ws-border)] bg-background/80 px-3 py-1.5 text-[12.5px]"
            />
            <Button type="submit" variant="destructive" size="sm" disabled={busy}>
              Desactivar 2FA
            </Button>
          </form>
        ) : null}
      </section>

      {/* Registro inmutable de auditoría */}
      <section className="ws-surface space-y-3 rounded-2xl border border-[var(--ws-border)] p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-[15px] font-semibold">Registro de auditoría (inmutable)</h2>
          <div className="flex flex-wrap gap-2">
            <input
              type="search"
              value={actionFilter}
              onChange={(e) => setActionFilter(e.target.value)}
              placeholder="Filtrar acción…"
              className="rounded-lg border border-[var(--ws-border)] bg-background/80 px-2.5 py-1.5 text-[12.5px]"
            />
            <input
              type="search"
              value={actorFilter}
              onChange={(e) => setActorFilter(e.target.value)}
              placeholder="Filtrar actor…"
              className="rounded-lg border border-[var(--ws-border)] bg-background/80 px-2.5 py-1.5 text-[12.5px]"
            />
          </div>
        </div>

        {loadingLogs ? (
          <div className="flex items-center gap-2 py-6 text-[13px] text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Cargando auditoría…
          </div>
        ) : logs.length === 0 ? (
          <p className="py-4 text-[13px] text-muted-foreground">
            No hay registros de auditoría que coincidan.
          </p>
        ) : (
          <ul className="divide-y divide-[var(--ws-border)]">
            {logs.map((entry) => {
              const expanded = expandedId === entry.id;
              return (
                <li key={entry.id} className="py-2.5">
                  <button
                    type="button"
                    onClick={() => setExpandedId(expanded ? null : entry.id)}
                    className="flex w-full flex-wrap items-center justify-between gap-2 text-left text-[12.5px]"
                  >
                    <div>
                      <span className="font-semibold text-foreground">{entry.action}</span>{" "}
                      <span className="text-muted-foreground">
                        · {entry.target_type}
                        {entry.target_id ? ` (${entry.target_id.slice(0, 8)})` : ""}
                      </span>
                      {entry.reason ? (
                        <p className="text-[11.5px] text-muted-foreground">Motivo: {entry.reason}</p>
                      ) : null}
                    </div>
                    <div className="text-right text-[11.5px] text-muted-foreground">
                      <p>{entry.actor_email}</p>
                      <p>{new Date(entry.created_at).toLocaleString("es-ES")}</p>
                    </div>
                  </button>
                  {expanded ? (
                    <div className="mt-2 grid gap-2 rounded-xl bg-black/[0.03] p-3 text-[11px] dark:bg-white/[0.04] sm:grid-cols-2">
                      <div>
                        <p className="mb-1 font-semibold text-muted-foreground">Antes</p>
                        <pre className="overflow-x-auto whitespace-pre-wrap">
                          {JSON.stringify(entry.before_json ?? {}, null, 2)}
                        </pre>
                      </div>
                      <div>
                        <p className="mb-1 font-semibold text-muted-foreground">Después</p>
                        <pre className="overflow-x-auto whitespace-pre-wrap">
                          {JSON.stringify(entry.after_json ?? {}, null, 2)}
                        </pre>
                      </div>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
