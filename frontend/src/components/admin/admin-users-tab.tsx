"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { BadgeCheck, Loader2, LogOut, Search, ShieldCheck, Trash2, UserCheck, UserX } from "lucide-react";

import { useAuth } from "@/components/auth-provider";
import { Button } from "@/components/ui/button";
import {
  ALL_ADMIN_PERMISSIONS,
  adminApi,
  type AdminUserDetail,
  type AdminUserSummary,
  type UserGroupAdmin,
} from "@/lib/admin-api";
import { cn } from "@/lib/utils";

const FILTERS = [
  { id: "all", label: "Todos" },
  { id: "active_7d", label: "Activos 7d" },
  { id: "inactive_7d", label: "Inactivos 7d" },
  { id: "inactive_30d", label: "Inactivos 30d" },
  { id: "suspended", label: "Suspendidos" },
  { id: "verified", label: "Verificados" },
  { id: "admins", label: "Administradores" },
];

export function AdminUsersTab() {
  const { user: me } = useAuth();
  const [users, setUsers] = useState<AdminUserSummary[]>([]);
  const [groups, setGroups] = useState<UserGroupAdmin[]>([]);
  const [search, setSearch] = useState("");
  const [filterBy, setFilterBy] = useState("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<AdminUserDetail | null>(null);
  const listRequest = useRef(0);
  const detailRequest = useRef(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Estados editables del panel de detalle
  const [notesDraft, setNotesDraft] = useState("");
  const [suspendReason, setSuspendReason] = useState("");
  const [deleteConfirm, setDeleteConfirm] = useState("");
  const [deleteReason, setDeleteReason] = useState("");
  const [permDraft, setPermDraft] = useState<string[]>([]);
  const [superDraft, setSuperDraft] = useState(false);
  const [permReason, setPermReason] = useState("");
  const [selectedGroups, setSelectedGroups] = useState<string[]>([]);

  const loadList = useCallback(async () => {
    const request = ++listRequest.current;
    setLoading(true);
    setError(null);
    try {
      const [list, groupRows] = await Promise.all([
        adminApi.users({ search: search || undefined, filter_by: filterBy }),
        adminApi.groups().catch(() => [] as UserGroupAdmin[]),
      ]);
      if (request !== listRequest.current) return;
      setUsers(list);
      setGroups(groupRows);
    } catch (err) {
      if (request === listRequest.current) {
        setUsers([]);
        setError(err instanceof Error ? err.message : "No se pudieron cargar las cuentas.");
      }
    } finally {
      if (request === listRequest.current) setLoading(false);
    }
  }, [search, filterBy]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const loadDetail = useCallback(
    async (id: string, refresh = false) => {
      const request = ++detailRequest.current;
      setSelectedId(id);
      setDetail(null);
      setError(null);
      if (!refresh) setNotice(null);
      // Ni el motivo ni la confirmación de una acción se reutilizan para otra cuenta.
      setDeleteReason("");
      setDeleteConfirm("");
      setSuspendReason("");
      setPermReason("");
      try {
        const data = await adminApi.userDetail(id);
        if (request !== detailRequest.current) return;
        setDetail(data);
        setNotesDraft(data.admin_notes ?? "");
        setPermDraft(data.admin_permissions ?? []);
        setSuperDraft(Boolean(data.is_superadmin));
        const memberGroupIds = groups
          .filter((g) => g.member_ids.includes(data.id))
          .map((g) => g.id);
        setSelectedGroups(memberGroupIds);
      } catch (err) {
        if (request !== detailRequest.current) return;
        setSelectedId(null);
        setError(err instanceof Error ? err.message : "No se pudo cargar el detalle.");
      }
    },
    [groups],
  );

  async function runAction(label: string, fn: () => Promise<unknown>, refreshDetail = true) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await fn();
      setNotice(label);
      await loadList();
      if (refreshDetail && selectedId) await loadDetail(selectedId, true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error al ejecutar la acción.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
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

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            aria-label="Buscar cuentas"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por correo, nombre o @usuario…"
            className="w-full rounded-xl border border-[var(--ws-border)] bg-background/80 py-2 pl-9 pr-3 text-[13px] outline-none focus:ring-2 focus:ring-ring"
          />
        </div>
        <div className="flex flex-wrap gap-1">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilterBy(f.id)}
              aria-pressed={filterBy === f.id}
              className={cn(
                "rounded-full border px-3 py-1.5 text-[12px] font-medium transition-colors",
                filterBy === f.id
                  ? "border-primary/40 bg-primary/12 text-primary"
                  : "border-[var(--ws-border)] text-muted-foreground hover:text-foreground",
              )}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.25fr_1fr]">
        <div className="ws-surface overflow-x-auto rounded-2xl border border-[var(--ws-border)]">
          {loading ? (
            <div className="flex items-center gap-2 p-6 text-[13px] text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Cargando cuentas…
            </div>
          ) : users.length === 0 ? (
            <p className="p-6 text-[13px] text-muted-foreground">No hay cuentas que coincidan.</p>
          ) : (
            <table className="w-full min-w-[520px] text-left text-[12.5px]">
              <thead className="border-b border-[var(--ws-border)] text-[11.5px] text-muted-foreground">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Cuenta</th>
                  <th className="px-3 py-2.5 font-medium">Estado</th>
                  <th className="px-3 py-2.5 font-medium">Inactividad</th>
                  <th className="px-3 py-2.5 font-medium">Activo 7d</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--ws-border)]">
                {users.map((u) => (
                  <tr
                    key={u.id}
                    className={cn(
                      "relative transition-colors hover:bg-black/[0.03] dark:hover:bg-white/[0.04]",
                      selectedId === u.id && "bg-primary/[0.07]",
                    )}
                  >
                    <td className="px-4 py-2.5">
                      <button
                        type="button"
                        disabled={busy}
                        aria-pressed={selectedId === u.id}
                        onClick={() => void loadDetail(u.id)}
                        className="block w-full text-left after:absolute after:inset-0 focus-visible:outline-2 focus-visible:outline-primary"
                      >
                        <span className="flex items-center gap-1 font-medium text-foreground">
                          <span className="truncate">{u.full_name || u.email.split("@")[0]}</span>
                          {u.is_verified ? <BadgeCheck className="h-3.5 w-3.5 shrink-0 text-sky-500" /> : null}
                          {u.is_superadmin ? <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-primary" /> : null}
                        </span>
                        <span className="block truncate text-[11.5px] text-muted-foreground">{u.email}</span>
                      </button>
                    </td>
                    <td className="px-3 py-2.5">
                      <span
                        className={cn(
                          "inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium",
                          u.is_suspended
                            ? "bg-rose-500/15 text-rose-700 dark:text-rose-300"
                            : "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300",
                        )}
                      >
                        {u.is_suspended ? "Suspendida" : "Activa"}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-muted-foreground">
                      {u.days_inactive === null ? "Sin registro" : `${u.days_inactive} d`}
                    </td>
                    <td className="px-3 py-2.5 text-muted-foreground">
                      {Math.round(u.active_seconds_7d / 60)} min
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <aside className="ws-surface space-y-4 rounded-2xl border border-[var(--ws-border)] p-4">
          {!detail ? (
            <p className="py-8 text-center text-[13px] text-muted-foreground">
              {selectedId ? "Cargando cuenta…" : "Elige una cuenta para ver su actividad y gestionar sus permisos."}
            </p>
          ) : (
            <>
              <div>
                <h3 className="text-[15px] font-semibold text-foreground">{detail.full_name || detail.email}</h3>
                <p className="text-[12px] text-muted-foreground">
                  {detail.email} · @{detail.username || "sin-usuario"} · {detail.reports_count} reportes
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() =>
                    void runAction("Verificación actualizada.", () =>
                      adminApi.setVerification(detail.id, !detail.is_verified, "Cambio manual admin"),
                    )
                  }
                >
                  <BadgeCheck className="mr-1.5 h-3.5 w-3.5" />
                  {detail.is_verified ? "Quitar verificación" : "Verificar cuenta"}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() =>
                    void runAction("Sesiones cerradas en todos los dispositivos.", () =>
                      adminApi.forceLogout(detail.id, "Cierre forzado por administración"),
                    )
                  }
                >
                  <LogOut className="mr-1.5 h-3.5 w-3.5" />
                  Forzar cierre
                </Button>
                {detail.is_suspended ? (
                  <Button
                    size="sm"
                    disabled={busy}
                    onClick={() =>
                      void runAction("Cuenta reactivada.", () =>
                        adminApi.reactivateUser(detail.id, "Reactivación desde Admin"),
                      )
                    }
                  >
                    <UserCheck className="mr-1.5 h-3.5 w-3.5" /> Reactivar
                  </Button>
                ) : null}
              </div>

              {!detail.is_suspended ? (
                <div className="space-y-2 border-t border-[var(--ws-border)] pt-3">
                  <label className="block text-[12px] font-medium text-muted-foreground">
                    Suspender cuenta
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={suspendReason}
                      onChange={(e) => setSuspendReason(e.target.value)}
                      placeholder="Motivo de suspensión…"
                      className="min-w-0 flex-1 rounded-lg border border-[var(--ws-border)] bg-background/80 px-2.5 py-1.5 text-[12.5px]"
                    />
                    <Button
                      size="sm"
                      variant="destructive"
                      disabled={busy || suspendReason.trim().length < 3}
                      onClick={() =>
                        void runAction("Cuenta suspendida.", async () => {
                          await adminApi.suspendUser(detail.id, suspendReason.trim());
                          setSuspendReason("");
                        })
                      }
                    >
                      <UserX className="mr-1 h-3.5 w-3.5" /> Suspender
                    </Button>
                  </div>
                </div>
              ) : null}

              <div className="space-y-2 border-t border-[var(--ws-border)] pt-3">
                <label htmlFor="admin-account-notes" className="block text-[12px] font-medium text-muted-foreground">
                  Notas internas (solo administradores)
                </label>
                <textarea
                  id="admin-account-notes"
                  rows={2}
                  value={notesDraft}
                  onChange={(e) => setNotesDraft(e.target.value)}
                  className="w-full resize-none rounded-lg border border-[var(--ws-border)] bg-background/80 px-2.5 py-1.5 text-[12.5px]"
                />
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() =>
                    void runAction("Notas guardadas.", () => adminApi.setNotes(detail.id, notesDraft))
                  }
                >
                  Guardar notas
                </Button>
              </div>

              {groups.length > 0 ? (
                <div className="space-y-2 border-t border-[var(--ws-border)] pt-3">
                  <p className="text-[12px] font-medium text-muted-foreground">Grupos de prueba</p>
                  <div className="flex flex-wrap gap-1.5">
                    {groups.map((g) => {
                      const active = selectedGroups.includes(g.id);
                      return (
                        <button
                          key={g.id}
                          type="button"
                          onClick={() =>
                            setSelectedGroups((curr) =>
                              active ? curr.filter((id) => id !== g.id) : [...curr, g.id],
                            )
                          }
                          className={cn(
                            "rounded-full border px-2.5 py-1 text-[11.5px]",
                            active
                              ? "border-primary/40 bg-primary/15 text-primary"
                              : "border-[var(--ws-border)] text-muted-foreground",
                          )}
                        >
                          {g.name}
                        </button>
                      );
                    })}
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() =>
                      void runAction("Grupos actualizados.", () =>
                        adminApi.setUserGroups(detail.id, selectedGroups, "Asignación desde Admin"),
                      )
                    }
                  >
                    Guardar grupos
                  </Button>
                </div>
              ) : null}

              {me?.is_superadmin ? (
                <div className="space-y-2 border-t border-[var(--ws-border)] pt-3">
                  <p className="text-[12px] font-medium text-muted-foreground">Permisos administrativos</p>
                  <label className="flex items-center gap-2 text-[12.5px] font-medium">
                    <input
                      type="checkbox"
                      checked={superDraft}
                      onChange={(e) => setSuperDraft(e.target.checked)}
                    />
                    Superadmin (acceso total)
                  </label>
                  <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
                    {ALL_ADMIN_PERMISSIONS.map((perm) => (
                      <label key={perm.key} className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
                        <input
                          type="checkbox"
                          checked={permDraft.includes(perm.key)}
                          onChange={(e) =>
                            setPermDraft((curr) =>
                              e.target.checked
                                ? [...curr, perm.key]
                                : curr.filter((k) => k !== perm.key),
                            )
                          }
                        />
                        <span className="truncate">{perm.label}</span>
                      </label>
                    ))}
                  </div>
                  <input
                    type="text"
                    value={permReason}
                    onChange={(e) => setPermReason(e.target.value)}
                    placeholder="Motivo del cambio de permisos…"
                    className="w-full rounded-lg border border-[var(--ws-border)] bg-background/80 px-2.5 py-1.5 text-[12.5px]"
                  />
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy || permReason.trim().length < 3}
                    onClick={() =>
                      void runAction("Permisos actualizados.", async () => {
                        await adminApi.setPermissions(detail.id, {
                          is_superadmin: superDraft,
                          admin_permissions: permDraft,
                          reason: permReason.trim(),
                        });
                        setPermReason("");
                      })
                    }
                  >
                    Guardar permisos
                  </Button>
                </div>
              ) : null}

              <div className="space-y-2 border-t border-[var(--ws-border)] pt-3">
                <p className="text-[12px] font-medium text-muted-foreground">
                  Actividad operativa reciente (sin contenido privado)
                </p>
                {detail.recent_activity.length === 0 ? (
                  <p className="text-[12px] text-muted-foreground">Sin eventos recientes.</p>
                ) : (
                  <ul className="max-h-36 space-y-1 overflow-y-auto text-[11.5px]">
                    {detail.recent_activity.slice(0, 12).map((ev, idx) => (
                      <li key={`${ev.created_at}-${idx}`} className="flex justify-between gap-2 text-muted-foreground">
                        <span className="truncate">
                          {ev.event_type} · {ev.section || "other"}
                        </span>
                        <span className="shrink-0">
                          {ev.duration_seconds ? `${ev.duration_seconds}s` : ev.platform}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="space-y-2 border-t border-rose-500/25 pt-3">
                <p className="text-[12px] font-medium text-rose-600 dark:text-rose-400">
                  Eliminar cuenta definitivamente
                </p>
                <input
                  type="text"
                  value={deleteReason}
                  onChange={(e) => setDeleteReason(e.target.value)}
                  placeholder="Motivo obligatorio…"
                  className="w-full rounded-lg border border-[var(--ws-border)] bg-background/80 px-2.5 py-1.5 text-[12px]"
                />
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={deleteConfirm}
                    onChange={(e) => setDeleteConfirm(e.target.value)}
                    placeholder="Escribe ELIMINAR"
                    className="min-w-0 flex-1 rounded-lg border border-[var(--ws-border)] bg-background/80 px-2.5 py-1.5 text-[12px]"
                  />
                  <Button
                    size="sm"
                    variant="destructive"
                    disabled={
                      busy || deleteConfirm.trim() !== "ELIMINAR" || deleteReason.trim().length < 3
                    }
                    onClick={() =>
                      void runAction(
                        "Cuenta eliminada y auditada.",
                        async () => {
                          await adminApi.deleteUser(detail.id, deleteConfirm.trim(), deleteReason.trim());
                          setDetail(null);
                          setSelectedId(null);
                          setDeleteConfirm("");
                          setDeleteReason("");
                        },
                        false,
                      )
                    }
                  >
                    <Trash2 className="mr-1 h-3.5 w-3.5" /> Eliminar
                  </Button>
                </div>
              </div>
            </>
          )}
        </aside>
      </div>
    </div>
  );
}
