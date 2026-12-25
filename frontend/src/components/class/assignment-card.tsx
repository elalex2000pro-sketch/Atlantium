"use client";

import { useCallback, useEffect, useState } from "react";
import { Paperclip, Pencil, Trash2 } from "lucide-react";

import type { ClassPermission } from "@/lib/types";
import { useAuth } from "@/components/auth-provider";
import { api as mainApi, classworkApi as api } from "@/lib/api";
import { cn } from "@/lib/utils";
import type { Comment, Task, Topic, WorkState } from "./classwork-types";
import { PersonalWork } from "./personal-work";

const STATE_BADGES: Record<WorkState, { label: string; className: string }> = {
  pending: {
    label: "Pendiente",
    className: "border-border/60 bg-muted/50 text-muted-foreground",
  },
  in_progress: {
    label: "En progreso",
    className: "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300",
  },
  done: {
    label: "Hecha",
    className: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  },
};

export function AssignmentCard({
  task,
  hidden,
  classId,
  topics,
  isOwner,
  permissions,
  onChange,
}: {
  task?: Task;
  hidden?: boolean;
  classId: string;
  topics: Topic[];
  isOwner: boolean;
  permissions?: ClassPermission[];
  onChange: () => Promise<void>;
}) {
  const { user } = useAuth();
  const fullAccess = !task || isOwner || task.created_by === user?.id;
  const editContent = fullAccess || permissions?.includes("assignments");
  const editDate = fullAccess || permissions?.includes("deadlines");
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [comments, setComments] = useState<Comment[]>([]);
  const [text, setText] = useState("");
  const [files, setFiles] = useState<{ id: string; filename: string }[]>([]);

  const base = `/api/v1/classes/${classId}/assignments`;
  const path = base + (task ? "/" + task.id : "");

  const loadComments = useCallback(
    () =>
      task
        ? api
            .get<Comment[]>(path + "/comments")
            .then(setComments)
            .catch((e) => setError(String(e)))
        : Promise.resolve(),
    [path, task],
  );

  useEffect(() => {
    void loadComments();
  }, [loadComments, task]);

  useEffect(() => {
    if (editing && editContent)
      void mainApi
        .classFiles(classId)
        .then(setFiles)
        .catch((e) => setError(String(e)));
  }, [editing, classId, editContent]);

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setError("");
    try {
      await api.mutate(path, task ? "PATCH" : "POST", {
        ...(editContent && {
          title: form.get("title"),
          description: form.get("description"),
          topic_id: form.get("topic_id") || null,
          ...(files.length > 0 && { attachment_ids: form.getAll("attachments") }),
        }),
        ...(editDate && {
          due_at: form.get("due_at")
            ? new Date(String(form.get("due_at"))).toISOString()
            : null,
        }),
      });
      setEditing(false);
      await onChange();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!confirm("¿Eliminar esta tarea?")) return;
    try {
      await api.mutate(path, "DELETE");
      await onChange();
    } catch (e) {
      setError(String(e));
    }
  }

  async function comment(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api.mutate(path + "/comments", "POST", { content: text });
      setText("");
      await loadComments();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  const overdue =
    task?.due_at &&
    new Date(task.due_at) < new Date() &&
    task.my_state !== "done";

  const stateBadge = task ? STATE_BADGES[task.my_state] : null;

  return (
    <article hidden={hidden} className="rounded-xl border border-border/60 bg-background/60 p-3.5 transition-colors hover:border-border">
      {error && (
        <p
          role="alert"
          className="mb-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-1.5 text-xs text-destructive"
        >
          {error}
        </p>
      )}
      {!task && !editing && (
        <button
          type="button"
          onClick={() => setEditing(true)}
          className="inline-flex h-8 items-center rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90"
        >
          + Nueva tarea
        </button>
      )}
      {task && (
        <details>
          <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 text-sm font-semibold">
            <span className="min-w-0 break-words">{task.title}</span>
            <span className="flex shrink-0 flex-wrap items-center gap-1.5">
              {stateBadge && (
                <span
                  className={cn(
                    "rounded-md border px-1.5 py-0.5 text-[11px] font-medium",
                    stateBadge.className,
                  )}
                >
                  {stateBadge.label}
                </span>
              )}
              {overdue && (
                <span className="rounded-md bg-rose-500/15 px-1.5 py-0.5 text-[11px] font-medium text-rose-700 dark:text-rose-300">
                  Con retraso
                </span>
              )}
            </span>
          </summary>

          {task.description && (
            <p className="mt-2.5 whitespace-pre-wrap text-sm leading-relaxed text-foreground/90">
              {task.description}
            </p>
          )}
          <p className="mt-2 text-xs text-muted-foreground">
            {task.due_at
              ? `Fecha límite: ${new Date(task.due_at).toLocaleString("es-ES")}`
              : "Sin fecha límite"}
          </p>

          {task.attachments.length > 0 && (
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {task.attachments.map((f) => (
                <button
                  type="button"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border/60 bg-background/70 px-2.5 py-1 text-xs font-medium text-foreground transition-colors hover:border-primary/40 hover:text-primary"
                  key={f.id}
                  onClick={() =>
                    void api
                      .download(`/api/v1/files/${f.id}/download`, f.name)
                      .catch((e) => setError(String(e)))
                  }
                >
                  <Paperclip className="h-3 w-3 text-muted-foreground" />
                  {f.name}
                </button>
              ))}
            </div>
          )}

          <p className="mt-3 text-xs font-medium text-muted-foreground">
            {task.completed_count} de {task.total_members} han terminado
          </p>
          {task.working && task.working.length > 0 && (
            <div className="mt-2 space-y-1">
              <p className="text-[11px] font-medium text-sky-700 dark:text-sky-300">
                Haciéndola contigo ({task.in_progress_count ?? task.working.length})
              </p>
              <div className="flex flex-wrap gap-1.5">
                {task.working.map((p) => (
                  <span
                    key={`working-${p.id}`}
                    title={`${p.name} está trabajando en esta tarea`}
                    className="inline-flex items-center gap-1 rounded-full border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-xs text-sky-800 dark:text-sky-200"
                  >
                    <span
                      aria-hidden="true"
                      className="flex h-4 w-4 items-center justify-center rounded-full bg-sky-500/20 text-[10px] font-semibold text-sky-700 dark:text-sky-200"
                    >
                      {p.name.slice(0, 1).toUpperCase()}
                    </span>
                    @{p.username}
                  </span>
                ))}
              </div>
            </div>
          )}
          {task.finished.length > 0 && (
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {task.finished.map((p) => (
                <span
                  key={p.id}
                  title={p.name}
                  className="inline-flex items-center gap-1 rounded-full border border-border/60 bg-background/70 px-2 py-0.5 text-xs"
                >
                  <span
                    aria-hidden="true"
                    className="flex h-4 w-4 items-center justify-center rounded-full bg-primary/15 text-[10px] font-semibold text-primary"
                  >
                    {p.name.slice(0, 1).toUpperCase()}
                  </span>
                  @{p.username}
                </span>
              ))}
            </div>
          )}

          {(editContent || editDate) && (
            <div className="mt-3 flex flex-wrap gap-2 text-xs">
              <button
                type="button"
                onClick={() => setEditing(true)}
                className="inline-flex items-center gap-1 rounded-lg border border-border/60 px-2.5 py-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                <Pencil className="h-3 w-3" /> {editContent ? "Editar tarea" : "Editar entrega"}
              </button>
              {fullAccess && <button
                type="button"
                onClick={() => void remove()}
                className="inline-flex items-center gap-1 rounded-lg border border-border/60 px-2.5 py-1 text-muted-foreground transition-colors hover:border-destructive/30 hover:bg-destructive/10 hover:text-destructive"
              >
                <Trash2 className="h-3 w-3" /> Eliminar tarea
              </button>}
            </div>
          )}

          <PersonalWork task={task} classId={classId} onChange={onChange} />

          <div className="mt-4 border-t border-border/50 pt-3">
            <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Comentarios
            </h4>
            {comments.map((c) => (
              <div
                key={c.id}
                className="mt-2 rounded-lg border border-border/40 bg-background/50 px-3 py-2 text-sm"
              >
                <p className="text-xs text-muted-foreground">
                  @{c.author.username} · {new Date(c.created_at).toLocaleString("es-ES")}
                </p>
                <p className="mt-0.5 whitespace-pre-wrap">{c.content}</p>
              </div>
            ))}
            <form onSubmit={comment} className="mt-2 flex gap-2">
              <input
                aria-label="Comentario"
                required
                maxLength={4000}
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="Añade un comentario sobre esta tarea…"
                className="h-9 min-w-0 flex-1 rounded-lg border border-border/70 bg-background/60 px-3 text-xs outline-none focus:border-primary/50"
              />
              <button
                type="submit"
                disabled={busy || !text.trim()}
                className="inline-flex h-9 shrink-0 items-center rounded-lg border border-border/70 bg-background/80 px-3 text-xs font-medium transition-colors hover:bg-accent disabled:opacity-50"
              >
                Comentar
              </button>
            </form>
          </div>
        </details>
      )}

      {editing && (editDate || editContent) && (
        <form onSubmit={save} className="mt-3 space-y-3 rounded-lg border border-border/60 bg-background/50 p-3">
          {editContent && <>
            <input
              name="title"
              aria-label="Título de la tarea"
              placeholder="Título de la tarea"
              defaultValue={task?.title}
              required
              maxLength={300}
              className="h-9 w-full rounded-lg border border-border/70 bg-background px-3 text-sm outline-none focus:border-primary/50"
            />
            <textarea
              name="description"
              aria-label="Descripción"
              placeholder="Descripción o indicaciones (opcional)"
              defaultValue={task?.description ?? ""}
              maxLength={4000}
              rows={3}
              className="w-full rounded-lg border border-border/70 bg-background px-3 py-2 text-sm outline-none focus:border-primary/50"
            />
          </>}
          <div className="flex flex-wrap gap-2">
            {editDate && <input
              type="datetime-local"
              name="due_at"
              aria-label="Fecha límite"
              className="h-9 rounded-lg border border-border/70 bg-background px-2.5 text-xs outline-none focus:border-primary/50"
              defaultValue={
                task?.due_at
                  ? new Date(
                      new Date(task.due_at).getTime() -
                        new Date(task.due_at).getTimezoneOffset() * 60000,
                    )
                      .toISOString()
                      .slice(0, 16)
                  : ""
              }
            />}
            {editContent && <select
              name="topic_id"
              aria-label="Tema"
              defaultValue={task?.topic_id ?? ""}
              className="h-9 rounded-lg border border-border/70 bg-background px-2.5 text-xs outline-none focus:border-primary/50"
            >
              <option value="">Sin tema</option>
              {topics.map((t) => (
                <option value={t.id} key={t.id}>
                  {t.title}
                </option>
              ))}
            </select>}
          </div>
          {editContent && files.length > 0 && (
            <fieldset className="space-y-1 rounded-lg border border-border/50 p-2.5">
              <legend className="px-1 text-xs font-medium text-muted-foreground">
                Adjuntos de los archivos de la clase
              </legend>
              {files.map((f) => (
                <label className="flex items-center gap-2 text-xs" key={f.id}>
                  <input
                    type="checkbox"
                    name="attachments"
                    value={f.id}
                    defaultChecked={task?.attachments.some((a) => a.id === f.id)}
                  />
                  <span className="truncate">{f.filename}</span>
                </label>
              ))}
            </fieldset>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="submit"
              disabled={busy}
              className="inline-flex h-8 items-center rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              Guardar tarea
            </button>
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="inline-flex h-8 items-center rounded-lg px-3 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              Cancelar
            </button>
          </div>
        </form>
      )}
    </article>
  );
}
