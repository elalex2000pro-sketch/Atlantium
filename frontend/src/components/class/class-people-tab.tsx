"use client";

import { useState } from "react";
import { Check, LogOut, Shield, UserMinus, Users } from "lucide-react";

import { usePreferences } from "@/components/preferences-provider";
import { api } from "@/lib/api";
import type { ClassDetail, ClassPermission } from "@/lib/types";
import { cn } from "@/lib/utils";

const options: [ClassPermission, string][] = [
  ["events", "Editar eventos"],
  ["assignments", "Editar tareas"],
  ["deadlines", "Cambiar fechas de entrega"],
  ["documents", "Eliminar documentos"],
];

export function ClassPeopleTab({
  detail,
  userId,
  onLeave,
  onChange,
}: {
  detail: ClassDetail;
  onChange: (detail: ClassDetail) => void;
  userId: string;
  onLeave: () => Promise<void>;
}) {
  const { density } = usePreferences();
  const isDetailed = density === "detailed";
  const owner = detail.owner_id === userId && detail.my_role === "owner";
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  async function save(change: () => Promise<ClassDetail>, message: string) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      onChange(await change());
      setNotice(message);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo guardar el cambio.");
    } finally {
      setBusy(false);
    }
  }

  const ownerCount = detail.members.filter((m) => m.role === "owner").length;
  const peerCount = detail.members.length - ownerCount;

  return (
    <section
      aria-label="Personas del aula"
      className={cn(
        "min-w-0",
        isDetailed ? "space-y-3" : "space-y-2",
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/50 pb-3">
        <div>
          <h2 className="flex items-center gap-2 text-base font-semibold">
            <Users className="h-4 w-4 text-primary" />
            Personas ({detail.members.length})
          </h2>
          {isDetailed && (
            <p className="mt-0.5 text-xs text-muted-foreground">
              {ownerCount} {ownerCount === 1 ? "administración" : "administraciones"} · {peerCount}{" "}
              {peerCount === 1 ? "compañero" : "compañeros"}
            </p>
          )}
        </div>

        <button
          type="button"
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border/70 bg-background/70 px-3 text-xs font-medium text-muted-foreground transition-colors hover:border-destructive/40 hover:bg-destructive/10 hover:text-destructive"
          onClick={() => void onLeave()}
        >
          <LogOut className="h-3.5 w-3.5" />
          {owner && !peerCount ? "Eliminar aula" : "Abandonar el aula"}
        </button>
      </div>

      <div className="space-y-1">
        <h3 className="text-sm font-semibold">Permisos individuales</h3>
        <p className="text-xs leading-relaxed text-muted-foreground">
          Estos permisos se aplican al contenido compartido por otras personas.
          {owner && " Cada cambio se guarda al instante."}
        </p>
        <p role="status" className="text-xs text-primary">{busy ? "Guardando…" : notice}</p>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </div>
      <div className="space-y-2">
        {detail.members.map((m) => {
          const isAdmin = m.role === "owner";
          return (
            <article key={m.user_id} className="rounded-xl border border-border/60 bg-card/60 px-3 backdrop-blur-md sm:px-4">
              <div
                className={cn("flex min-w-0 items-center gap-2.5", isDetailed ? "py-3" : "py-2")}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold",
                    isAdmin ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground",
                  )}
                >
                  {(m.full_name ?? m.username ?? "?").slice(0, 1).toUpperCase()}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">
                    {m.full_name ?? m.username}
                    {m.user_id === userId ? " (tú)" : ""}
                  </p>
                  <p className="truncate text-xs text-muted-foreground">
                    @{m.username ?? "usuario"}
                  </p>
                </div>
                <span
                  className={cn(
                    "inline-flex shrink-0 items-center gap-1 text-xs font-medium",
                    isAdmin
                      ? "text-primary" : "text-muted-foreground",
                  )}
                >
                  {isAdmin && <Shield className="h-3 w-3" />}
                  {isAdmin ? "Propietario · Control total" : "Alumno"}
                </span>
              </div>
              {!isAdmin && (
                <div className="flex flex-wrap items-center gap-2 pb-3">
                  {options.map(([key, label]) => {
                    const active = m.permissions?.includes(key);
                    if (!owner && !active) return null;
                    return (
                      <button
                        key={key}
                        type="button"
                        aria-label={`${label} · ${m.full_name || m.username}`}
                        aria-pressed={!!active}
                        disabled={!owner || busy}
                        onClick={() => void save(
                          () => api.setClassPermission(detail.id, m.user_id, key, !active),
                          `${m.full_name || m.username} · ${label} · ${active ? "Retirado" : "Concedido"}`,
                        )}
                        className={cn(
                          "inline-flex min-h-9 items-center gap-2 rounded-lg border px-3 text-xs font-medium transition-colors enabled:hover:border-primary/60 focus-visible:ring-2 focus-visible:ring-primary",
                          active ? "border-primary/30 bg-primary/10 text-primary" : "border-border/60 bg-background/50 text-muted-foreground",
                        )}
                      >
                        <span className={cn("grid h-4 w-4 place-items-center rounded border", active ? "border-primary bg-primary text-primary-foreground" : "border-current")}>
                          {active && <Check className="h-3 w-3" />}
                        </span>
                        {label}
                      </button>
                    );
                  })}
                  {!owner && !m.permissions?.length && <span className="text-xs text-muted-foreground">Sin permisos adicionales</span>}
                  {owner && (
                    <button
                      type="button"
                      disabled={busy}
                      className="ml-auto inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2 text-xs text-destructive hover:bg-destructive/10"
                      onClick={() => {
                        const name = m.full_name || m.username || "este alumno";
                        if (confirm(`¿Expulsar a ${name}? Perderá el acceso y se renovará el código de invitación del aula.`)) {
                          void save(() => api.expelClassMember(detail.id, m.user_id), "Alumno expulsado. Se ha renovado el código del aula.");
                        }
                      }}
                    >
                      <UserMinus className="h-4 w-4" /> Expulsar
                    </button>
                  )}
                </div>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}
