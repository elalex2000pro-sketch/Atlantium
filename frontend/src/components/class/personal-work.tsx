"use client";

import { useState } from "react";
import { Paperclip } from "lucide-react";

import { useAuth } from "@/components/auth-provider";
import { classworkApi as api } from "@/lib/api";
import type { Task, WorkState } from "./classwork-types";

export function PersonalWork({
  task,
  classId,
  onChange,
}: {
  task: Task;
  classId: string;
  onChange: () => Promise<void>;
}) {
  const { user } = useAuth();
  const mine = task.works.find((w) => w.user.id === user?.id);
  const [state, setState] = useState<WorkState>(task.my_state);
  const [note, setNote] = useState(mine?.note ?? "");
  const [shared, setShared] = useState(mine?.shared ?? false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const base = `/api/v1/classes/${classId}/assignments/${task.id}/work`;

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const file = new FormData(form).get("file") as File;
    setBusy(true);
    setError("");
    try {
      if (file?.size) await api.upload(base + "/files", file);
      await api.mutate(base, "PUT", { state, note, shared });
      form.reset();
      await onChange();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mt-4 rounded-xl border border-border/60 bg-background/50 p-3.5">
      <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        Mi trabajo
      </h4>
      <p className="mt-1 text-xs text-muted-foreground">
        Tus archivos y tu nota personal son privados hasta que decidas compartirlos.
      </p>
      {error && (
        <p
          role="alert"
          className="mt-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-1.5 text-xs text-destructive"
        >
          {error}
        </p>
      )}
      <form onSubmit={save} className="mt-3 space-y-2.5">
        <div className="flex flex-wrap items-center gap-3">
          <select
            aria-label="Mi estado"
            value={state}
            onChange={(e) => setState(e.target.value as WorkState)}
            className="h-9 rounded-lg border border-border/70 bg-background px-2.5 text-xs outline-none focus:border-primary/50"
          >
            <option value="pending">Pendiente</option>
            <option value="in_progress">En progreso</option>
            <option value="done">Hecha</option>
          </select>
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
            <input
              role="switch"
              type="checkbox"
              checked={shared}
              onChange={(e) => setShared(e.target.checked)}
            />
            Compartir con la clase
          </label>
        </div>

        <textarea
          aria-label="Nota personal"
          placeholder="Nota personal (por ejemplo, la nota que sacaste)"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={4000}
          rows={2}
          className="block w-full rounded-lg border border-border/70 bg-background px-3 py-2 text-sm outline-none focus:border-primary/50"
        />

        <div className="flex flex-wrap items-center justify-between gap-2">
          <input
            name="file"
            type="file"
            aria-label="Adjuntar mi trabajo"
            className="block max-w-full text-xs text-muted-foreground file:mr-2 file:rounded-md file:border file:border-border/70 file:bg-background file:px-2.5 file:py-1 file:text-xs file:font-medium file:text-foreground"
          />
          <button
            type="submit"
            disabled={busy}
            className="inline-flex h-8 shrink-0 items-center rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            Guardar mi trabajo
          </button>
        </div>
      </form>

      {task.works.length > 0 && (
        <div className="mt-3 space-y-2 border-t border-border/50 pt-3">
          {task.works.map((w) => (
            <div
              className="rounded-lg border border-border/40 bg-background/60 p-2.5 text-sm"
              key={w.user.id}
            >
              <p className="text-xs font-medium">
                {w.user.id === user?.id ? "Mi trabajo" : "@" + w.user.username} ·{" "}
                <span className="font-normal text-muted-foreground">
                  {w.shared ? "Compartido" : "Privado"}
                </span>
              </p>
              {w.note && <p className="mt-1 whitespace-pre-wrap text-sm">{w.note}</p>}
              {w.files.length > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {w.files.map((f) => (
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 rounded-md border border-border/60 bg-background px-2 py-0.5 text-xs transition-colors hover:border-primary/40 hover:text-primary"
                      key={f.id}
                      onClick={() =>
                        void api
                          .download(base + "/files/" + f.id, f.name)
                          .catch((e) => setError(String(e)))
                      }
                    >
                      <Paperclip className="h-3 w-3 text-muted-foreground" />
                      {f.name} ({f.size} B)
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
