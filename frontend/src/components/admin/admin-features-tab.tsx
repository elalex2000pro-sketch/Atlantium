"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, Plus, Save, Trash2, Wrench } from "lucide-react";

import { usePlatform } from "@/components/platform-provider";
import { Button } from "@/components/ui/button";
import {
  adminApi,
  type FeatureFlagAdmin,
  type FeatureMode,
  type UserGroupAdmin,
} from "@/lib/admin-api";

const MODE_LABELS: { value: FeatureMode; label: string }[] = [
  { value: "active", label: "Activo" },
  { value: "read_only", label: "Solo lectura" },
  { value: "maintenance", label: "Mantenimiento" },
  { value: "hidden", label: "Oculto" },
];

export function AdminFeaturesTab() {
  const { refreshPlatform } = usePlatform();
  const [flags, setFlags] = useState<FeatureFlagAdmin[]>([]);
  const [groups, setGroups] = useState<UserGroupAdmin[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [newGroupName, setNewGroupName] = useState("");
  const [newGroupDesc, setNewGroupDesc] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [flagRows, groupRows] = await Promise.all([adminApi.features(), adminApi.groups()]);
      setFlags(flagRows);
      setGroups(groupRows);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudieron cargar los apartados.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function patchLocal(key: string, partial: Partial<FeatureFlagAdmin>) {
    setFlags((current) => current.map((f) => (f.key === key ? { ...f, ...partial } : f)));
  }

  async function saveFlag(flag: FeatureFlagAdmin) {
    setSavingKey(flag.key);
    setError(null);
    setNotice(null);
    try {
      await adminApi.updateFeature(flag.key, {
        mode: flag.mode,
        reason: flag.reason,
        eta_text: flag.eta_text,
        enabled_for_groups: flag.enabled_for_groups,
        enabled_for_user_ids: flag.enabled_for_user_ids,
        blocked_user_ids: flag.blocked_user_ids,
      });
      setNotice(`Guardado «${flag.label}» (${flag.mode}).`);
      await refreshPlatform();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo guardar el cambio.");
    } finally {
      setSavingKey(null);
    }
  }

  async function handleCreateGroup() {
    if (newGroupName.trim().length < 2) return;
    setError(null);
    try {
      await adminApi.createGroup(newGroupName.trim(), newGroupDesc.trim() || undefined);
      setNewGroupName("");
      setNewGroupDesc("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo crear el grupo.");
    }
  }

  async function handleDeleteGroup(id: string) {
    setError(null);
    try {
      await adminApi.deleteGroup(id);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo eliminar el grupo.");
    }
  }

  if (loading) {
    return (
      <div className="flex items-center gap-2 py-12 text-[13px] text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Cargando apartados y grupos…
      </div>
    );
  }

  const previewFlag = flags.find((f) => f.mode === "maintenance") ?? flags[1];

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

      <div className="grid gap-4 xl:grid-cols-[1.5fr_0.9fr]">
        <div className="space-y-3">
          {flags.map((flag) => (
            <div
              key={flag.key}
              className="ws-surface space-y-2.5 rounded-2xl border border-[var(--ws-border)] p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-[14px] font-semibold text-foreground">{flag.label}</h3>
                  <p className="text-[12px] text-muted-foreground">
                    {flag.description} · <code>{flag.key}</code>
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <select
                    aria-label={`Modo de ${flag.label}`}
                    value={flag.mode}
                    onChange={(e) => patchLocal(flag.key, { mode: e.target.value as FeatureMode })}
                    className="rounded-lg border border-[var(--ws-border)] bg-background/80 px-2.5 py-1.5 text-[12.5px]"
                  >
                    {MODE_LABELS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  <Button
                    size="sm"
                    disabled={savingKey === flag.key}
                    onClick={() => void saveFlag(flag)}
                  >
                    {savingKey === flag.key ? (
                      <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Save className="mr-1 h-3.5 w-3.5" />
                    )}
                    Guardar
                  </Button>
                </div>
              </div>

              <div className="grid gap-2 sm:grid-cols-2">
                <input
                  type="text"
                  value={flag.reason ?? ""}
                  onChange={(e) => patchLocal(flag.key, { reason: e.target.value })}
                  placeholder="Motivo visible (ej. corregimos un error…)"
                  className="rounded-lg border border-[var(--ws-border)] bg-background/80 px-2.5 py-1.5 text-[12.5px]"
                />
                <input
                  type="text"
                  value={flag.eta_text ?? ""}
                  onChange={(e) => patchLocal(flag.key, { eta_text: e.target.value })}
                  placeholder="Duración estimada (ej. 30 min)"
                  className="rounded-lg border border-[var(--ws-border)] bg-background/80 px-2.5 py-1.5 text-[12.5px]"
                />
              </div>

              <div className="grid gap-2 sm:grid-cols-3">
                <input
                  type="text"
                  value={flag.enabled_for_groups.join(", ")}
                  onChange={(e) =>
                    patchLocal(flag.key, {
                      enabled_for_groups: e.target.value
                        .split(",")
                        .map((s) => s.trim())
                        .filter(Boolean),
                    })
                  }
                  placeholder="Grupos activos (beta, test)"
                  className="rounded-lg border border-[var(--ws-border)] bg-background/80 px-2.5 py-1.5 text-[12px]"
                />
                <input
                  type="text"
                  value={flag.enabled_for_user_ids.join(", ")}
                  onChange={(e) =>
                    patchLocal(flag.key, {
                      enabled_for_user_ids: e.target.value
                        .split(",")
                        .map((s) => s.trim())
                        .filter(Boolean),
                    })
                  }
                  placeholder="IDs permitidos (coma)"
                  className="rounded-lg border border-[var(--ws-border)] bg-background/80 px-2.5 py-1.5 text-[12px]"
                />
                <input
                  type="text"
                  value={flag.blocked_user_ids.join(", ")}
                  onChange={(e) =>
                    patchLocal(flag.key, {
                      blocked_user_ids: e.target.value
                        .split(",")
                        .map((s) => s.trim())
                        .filter(Boolean),
                    })
                  }
                  placeholder="IDs bloqueados (coma)"
                  className="rounded-lg border border-[var(--ws-border)] bg-background/80 px-2.5 py-1.5 text-[12px]"
                />
              </div>
            </div>
          ))}
        </div>

        <div className="space-y-4">
          {previewFlag ? (
            <section className="ws-surface space-y-3 rounded-2xl border border-[var(--ws-border)] p-5 text-center">
              <p className="text-[11.5px] font-medium text-muted-foreground">Vista previa del aviso centrado</p>
              <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-700 dark:text-amber-300">
                <Wrench className="h-5 w-5" />
              </div>
              <h3 className="text-[16px] font-semibold">{previewFlag.label} en mantenimiento</h3>
              <p className="text-[12.5px] text-muted-foreground">
                {previewFlag.reason ||
                  `${previewFlag.label} está temporalmente desactivado mientras corregimos un error.`}
              </p>
              {previewFlag.eta_text ? (
                <p className="inline-flex rounded-full border border-[var(--ws-border)] px-2.5 py-0.5 text-[11.5px]">
                  Duración estimada: {previewFlag.eta_text}
                </p>
              ) : null}
            </section>
          ) : null}

          <section className="ws-surface space-y-3 rounded-2xl border border-[var(--ws-border)] p-5">
            <h2 className="text-[15px] font-semibold text-foreground">Grupos de prueba</h2>
            <div className="space-y-2">
              <input
                type="text"
                value={newGroupName}
                onChange={(e) => setNewGroupName(e.target.value)}
                placeholder="Nombre del grupo (ej. beta)"
                className="w-full rounded-lg border border-[var(--ws-border)] bg-background/80 px-2.5 py-1.5 text-[12.5px]"
              />
              <input
                type="text"
                value={newGroupDesc}
                onChange={(e) => setNewGroupDesc(e.target.value)}
                placeholder="Descripción opcional"
                className="w-full rounded-lg border border-[var(--ws-border)] bg-background/80 px-2.5 py-1.5 text-[12.5px]"
              />
              <Button size="sm" onClick={() => void handleCreateGroup()} disabled={newGroupName.trim().length < 2}>
                <Plus className="mr-1.5 h-3.5 w-3.5" /> Crear grupo
              </Button>
            </div>
            <div className="space-y-1.5 pt-1">
              {groups.length === 0 ? (
                <p className="text-[12px] text-muted-foreground">Aún no hay grupos creados.</p>
              ) : (
                groups.map((g) => (
                  <div
                    key={g.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-[var(--ws-border)] px-3 py-2 text-[12.5px]"
                  >
                    <div className="min-w-0">
                      <p className="font-medium">{g.name}</p>
                      <p className="truncate text-[11px] text-muted-foreground">
                        {g.member_count} miembros{g.description ? ` · ${g.description}` : ""}
                      </p>
                    </div>
                    <Button variant="ghost" size="sm" onClick={() => void handleDeleteGroup(g.id)}>
                      <Trash2 className="h-3.5 w-3.5 text-rose-500" />
                    </Button>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
