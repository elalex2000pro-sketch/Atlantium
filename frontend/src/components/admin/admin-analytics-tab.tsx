"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, ShieldCheck } from "lucide-react";

import { adminApi, type AdminAnalyticsOverview } from "@/lib/admin-api";
import { cn } from "@/lib/utils";

export function AdminAnalyticsTab() {
  const [days, setDays] = useState(30);
  const [data, setData] = useState<AdminAnalyticsOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await adminApi.analytics(days));
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudieron cargar las analíticas.");
    } finally {
      setLoading(false);
    }
  }, [days]);

  useEffect(() => {
    void load();
  }, [load]);

  const maxSectionSeconds = Math.max(
    1,
    ...(data?.sections.map((s) => s.active_seconds) ?? [1]),
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-3 py-1 text-[12px] font-medium text-emerald-700 dark:text-emerald-300">
          <ShieldCheck className="h-3.5 w-3.5" />
          Solo actividad operativa, sin contenido privado ni pulsaciones
        </p>
        <div className="flex gap-1">
          {[7, 30, 90].map((val) => (
            <button
              key={val}
              type="button"
              onClick={() => setDays(val)}
              className={cn(
                "rounded-full border px-3 py-1 text-[12px] font-medium",
                days === val
                  ? "border-primary/40 bg-primary/12 text-primary"
                  : "border-[var(--ws-border)] text-muted-foreground hover:text-foreground",
              )}
            >
              {val} días
            </button>
          ))}
        </div>
      </div>

      {error ? (
        <p role="alert" className="rounded-xl bg-rose-500/10 px-4 py-2.5 text-[13px] text-rose-700 dark:text-rose-300">
          {error}
        </p>
      ) : null}

      {loading && !data ? (
        <div className="flex items-center gap-2 py-12 text-[13px] text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Cargando analíticas…
        </div>
      ) : data ? (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[
              { label: "DAU / WAU / MAU", value: `${data.kpis.dau} / ${data.kpis.wau} / ${data.kpis.mau}` },
              { label: "Inactivos (7d / 30d)", value: `${data.kpis.inactive_7d} / ${data.kpis.inactive_30d}` },
              { label: "Retención 7d", value: `${data.kpis.retention_7d_pct}%` },
              { label: "Min. activos (sin bandeja)", value: `${data.kpis.active_minutes_period}` },
            ].map((kpi) => (
              <div
                key={kpi.label}
                className="ws-surface rounded-2xl border border-[var(--ws-border)] p-4"
              >
                <p className="text-[12px] text-muted-foreground">{kpi.label}</p>
                <p className="mt-1 text-[22px] font-semibold tracking-[-0.03em]">{kpi.value}</p>
              </div>
            ))}
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <section className="ws-surface space-y-3 rounded-2xl border border-[var(--ws-border)] p-5">
              <h2 className="text-[15px] font-semibold">Uso por apartado</h2>
              {data.sections.length === 0 ? (
                <p className="text-[13px] text-muted-foreground">Sin eventos en este periodo.</p>
              ) : (
                <div className="space-y-2.5">
                  {data.sections.map((sec) => (
                    <div key={sec.section} className="space-y-1">
                      <div className="flex justify-between text-[12.5px]">
                        <span className="font-medium">{sec.section}</span>
                        <span className="text-muted-foreground">
                          {sec.active_minutes} min · {sec.events} ev · {sec.unique_users} usuarios
                        </span>
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-black/[0.06] dark:bg-white/[0.08]">
                        <div
                          className="h-full rounded-full bg-primary"
                          style={{
                            width: `${Math.max(4, Math.round((sec.active_seconds / maxSectionSeconds) * 100))}%`,
                          }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="ws-surface space-y-3 rounded-2xl border border-[var(--ws-border)] p-5">
              <h2 className="text-[15px] font-semibold">Errores de cliente por versión</h2>
              {data.errors_by_version.length === 0 ? (
                <p className="text-[13px] text-muted-foreground">Sin errores registrados en este periodo.</p>
              ) : (
                <table className="w-full text-left text-[12.5px]">
                  <thead className="border-b border-[var(--ws-border)] text-[11.5px] text-muted-foreground">
                    <tr>
                      <th className="py-2 font-medium">Apartado</th>
                      <th className="py-2 font-medium">Versión</th>
                      <th className="py-2 font-medium">Plataforma</th>
                      <th className="py-2 text-right font-medium">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--ws-border)]">
                    {data.errors_by_version.map((err, idx) => (
                      <tr key={`${err.section}-${err.app_version}-${idx}`}>
                        <td className="py-2">{err.section}</td>
                        <td className="py-2">{err.app_version}</td>
                        <td className="py-2">{err.platform}</td>
                        <td className="py-2 text-right font-semibold">{err.count}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>
          </div>

          <section className="ws-surface overflow-x-auto rounded-2xl border border-[var(--ws-border)] p-5">
            <h2 className="mb-3 text-[15px] font-semibold">
              Actividad operativa por cuenta (sin contenido privado ni pulsaciones)
            </h2>
            <table className="w-full min-w-[520px] text-left text-[12.5px]">
              <thead className="border-b border-[var(--ws-border)] text-[11.5px] text-muted-foreground">
                <tr>
                  <th className="py-2 font-medium">Cuenta</th>
                  <th className="py-2 font-medium">Inactividad</th>
                  <th className="py-2 font-medium">Eventos</th>
                  <th className="py-2 text-right font-medium">Tiempo activo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--ws-border)]">
                {data.users_activity.map((row) => (
                  <tr key={row.user_id}>
                    <td className="py-2">
                      <p className="font-medium">{row.full_name || row.email.split("@")[0]}</p>
                      <p className="text-[11.5px] text-muted-foreground">{row.email}</p>
                    </td>
                    <td className="py-2 text-muted-foreground">
                      {row.days_inactive === null ? "Sin registro" : `${row.days_inactive} d`}
                    </td>
                    <td className="py-2">{row.events}</td>
                    <td className="py-2 text-right font-medium">{row.active_minutes} min</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </>
      ) : null}
    </div>
  );
}
