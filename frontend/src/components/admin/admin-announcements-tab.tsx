"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Loader2, Megaphone, Plus, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  adminApi,
  type AdminAnnouncement,
  type AnnouncementKind,
  type AnnouncementSeverity,
  type AnnouncementStatus,
} from "@/lib/admin-api";

const STATUS_LABELS: Record<AnnouncementStatus, string> = {
  draft: "Borrador",
  published: "Publicado",
  paused: "Pausado",
  retired: "Retirado",
};

export function AdminAnnouncementsTab() {
  const [items, setItems] = useState<AdminAnnouncement[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [kind, setKind] = useState<AnnouncementKind>("announcement");
  const [severity, setSeverity] = useState<AnnouncementSeverity>("info");
  const [status, setStatus] = useState<AnnouncementStatus>("published");
  const [href, setHref] = useState("");
  const [appVersion, setAppVersion] = useState("");
  const [targetGroups, setTargetGroups] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setItems(await adminApi.announcements());
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudieron cargar los comunicados.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleCreate(event: FormEvent) {
    event.preventDefault();
    if (title.trim().length < 3 || body.trim().length < 3) {
      setError("Completa el título y el mensaje del comunicado.");
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await adminApi.createAnnouncement({
        title: title.trim(),
        body: body.trim(),
        kind,
        severity,
        status,
        href: href.trim() || null,
        app_version: appVersion.trim() || null,
        target_groups: targetGroups
          .split(",")
          .map((g) => g.trim())
          .filter(Boolean),
      });
      setTitle("");
      setBody("");
      setHref("");
      setAppVersion("");
      setTargetGroups("");
      setNotice("Comunicado guardado.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo crear el comunicado.");
    } finally {
      setBusy(false);
    }
  }

  async function handleStatus(id: string, nextStatus: AnnouncementStatus) {
    try {
      await adminApi.updateAnnouncement(id, { status: nextStatus });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo actualizar el estado.");
    }
  }

  async function handleDelete(id: string) {
    try {
      await adminApi.deleteAnnouncement(id);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo eliminar el comunicado.");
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

      <div className="grid gap-4 lg:grid-cols-[1fr_1.1fr]">
        <form
          onSubmit={handleCreate}
          className="ws-surface space-y-3 rounded-2xl border border-[var(--ws-border)] p-5"
        >
          <h2 className="flex items-center gap-2 text-[15px] font-semibold">
            <Megaphone className="h-4 w-4 text-primary" /> Publicar comunicado o novedad
          </h2>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Título visible en la campana"
            className="w-full rounded-xl border border-[var(--ws-border)] bg-background/80 px-3 py-2 text-[13px]"
          />
          <textarea
            rows={4}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Mensaje para los estudiantes…"
            className="w-full resize-none rounded-xl border border-[var(--ws-border)] bg-background/80 px-3 py-2 text-[13px]"
          />
          <div className="grid grid-cols-3 gap-2">
            <select
              aria-label="Tipo"
              value={kind}
              onChange={(e) => setKind(e.target.value as AnnouncementKind)}
              className="rounded-lg border border-[var(--ws-border)] bg-background/80 px-2 py-1.5 text-[12px]"
            >
              <option value="announcement">Comunicado</option>
              <option value="release">Nueva versión</option>
              <option value="maintenance">Mantenimiento</option>
            </select>
            <select
              aria-label="Tono"
              value={severity}
              onChange={(e) => setSeverity(e.target.value as AnnouncementSeverity)}
              className="rounded-lg border border-[var(--ws-border)] bg-background/80 px-2 py-1.5 text-[12px]"
            >
              <option value="info">Info</option>
              <option value="warning">Aviso</option>
              <option value="success">Mejora</option>
            </select>
            <select
              aria-label="Estado"
              value={status}
              onChange={(e) => setStatus(e.target.value as AnnouncementStatus)}
              className="rounded-lg border border-[var(--ws-border)] bg-background/80 px-2 py-1.5 text-[12px]"
            >
              {(Object.keys(STATUS_LABELS) as AnnouncementStatus[]).map((st) => (
                <option key={st} value={st}>
                  {STATUS_LABELS[st]}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <input
              type="text"
              value={href}
              onChange={(e) => setHref(e.target.value)}
              placeholder="Enlace opcional (ej. /academics)"
              className="rounded-lg border border-[var(--ws-border)] bg-background/80 px-2.5 py-1.5 text-[12.5px]"
            />
            <input
              type="text"
              value={appVersion}
              onChange={(e) => setAppVersion(e.target.value)}
              placeholder="Versión (ej. 1.9.0)"
              className="rounded-lg border border-[var(--ws-border)] bg-background/80 px-2.5 py-1.5 text-[12.5px]"
            />
          </div>
          <input
            type="text"
            value={targetGroups}
            onChange={(e) => setTargetGroups(e.target.value)}
            placeholder="Grupos objetivo separados por coma (vacío = todos)"
            className="w-full rounded-lg border border-[var(--ws-border)] bg-background/80 px-2.5 py-1.5 text-[12.5px]"
          />
          <Button type="submit" size="sm" disabled={busy}>
            {busy ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Plus className="mr-1.5 h-3.5 w-3.5" />}
            Guardar comunicado
          </Button>
        </form>

        <section className="ws-surface space-y-2 rounded-2xl border border-[var(--ws-border)] p-4">
          <h2 className="text-[15px] font-semibold">Historial de comunicados</h2>
          {loading ? (
            <p className="py-4 text-[13px] text-muted-foreground">Cargando…</p>
          ) : items.length === 0 ? (
            <p className="py-4 text-[13px] text-muted-foreground">Aún no hay comunicados.</p>
          ) : (
            <ul className="space-y-2">
              {items.map((ann) => (
                <li
                  key={ann.id}
                  className="space-y-1.5 rounded-xl border border-[var(--ws-border)] bg-black/[0.015] p-3 dark:bg-white/[0.02]"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-medium text-foreground">{ann.title}</p>
                      <p className="text-[11.5px] text-muted-foreground">
                        {ann.kind} · {ann.read_count} lecturas
                        {ann.app_version ? ` · v${ann.app_version}` : ""}
                      </p>
                    </div>
                    <div className="flex items-center gap-1">
                      <select
                        aria-label={`Estado de ${ann.title}`}
                        value={ann.status}
                        onChange={(e) => void handleStatus(ann.id, e.target.value as AnnouncementStatus)}
                        className="rounded-lg border border-[var(--ws-border)] bg-background/80 px-2 py-1 text-[11.5px]"
                      >
                        {(Object.keys(STATUS_LABELS) as AnnouncementStatus[]).map((st) => (
                          <option key={st} value={st}>
                            {STATUS_LABELS[st]}
                          </option>
                        ))}
                      </select>
                      <Button variant="ghost" size="sm" onClick={() => void handleDelete(ann.id)}>
                        <Trash2 className="h-3.5 w-3.5 text-rose-500" />
                      </Button>
                    </div>
                  </div>
                  <p className="line-clamp-2 text-[12.5px] text-muted-foreground">{ann.body}</p>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
