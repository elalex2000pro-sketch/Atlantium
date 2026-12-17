"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronDown, ClipboardCheck, FolderPlus, Kanban, List, Pencil, Trash2 } from "lucide-react";

import type { ClassPermission } from "@/lib/types";
import { useAuth } from "@/components/auth-provider";
import { usePreferences } from "@/components/preferences-provider";
import { useRealtime } from "@/components/realtime-provider";
import { classworkApi as api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { AssignmentCard } from "./assignment-card";
import { ClassSearch, ClassSearchCount, normalizeClassSearch } from "./class-search";
import type { Task, Topic, WorkState } from "./classwork-types";

const BOARD_COLUMNS: { state: WorkState; label: string; accent: string }[] = [
  { state: "pending", label: "Pendiente", accent: "border-t-slate-400/70" },
  { state: "in_progress", label: "En progreso", accent: "border-t-sky-500/70" },
  { state: "done", label: "Hecha", accent: "border-t-emerald-500/70" },
];

export function ClassworkBoard({
  classId,
  isOwner,
  permissions,
}: {
  classId: string;
  isOwner: boolean;
  permissions?: ClassPermission[];
}) {
  const { user } = useAuth();
  const { density } = usePreferences();
  const isDetailed = density === "detailed";
  const [tasks, setTasks] = useState<Task[]>([]);
  const [topics, setTopics] = useState<Topic[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [viewMode, setViewMode] = useState<"list" | "board">("list");

  const [query, setQuery] = useState("");
  const searchQuery = normalizeClassSearch(query);
  const matchingIds = useMemo(() => {
    if (!searchQuery) return null;
    const topicTitles = new Map(topics.map((topic) => [topic.id, topic.title]));
    const matching = tasks.filter((task) => {
      const fields = [
        task.title,
        task.description ?? "",
        topicTitles.get(task.topic_id ?? "") ?? "",
        ...task.attachments.map((file) => file.name),
        ...task.works.flatMap((work) => work.files.map((file) => file.name)),
      ];
      return fields.some((field) => normalizeClassSearch(field).includes(searchQuery));
    });
    return new Set(matching.map((task) => task.id));
  }, [tasks, topics, searchQuery]);

  const base = `/api/v1/classes/${classId}`;
  const load = useCallback(async () => {
    try {
      const [a, b] = await Promise.all([
        api.get<Task[]>(base + "/assignments"),
        api.get<Topic[]>(base + "/topics"),
      ]);
      setTasks(a);
      setTopics(b);
    } catch (e) {
      setError(String(e));
    }
  }, [base]);

  useEffect(() => {
    void load();
  }, [load]);

  useRealtime((e) => {
    if (e.event === "classes" && e.data?.class_id === classId) void load();
  });

  async function topic(t?: Topic) {
    const title = window.prompt("Título del tema", t?.title ?? "");
    if (!title?.trim()) return;
    const orderText = window.prompt(
      "Orden del tema",
      String(t?.order ?? topics.length),
    );
    if (orderText === null) return;
    const order = Number(orderText);
    if (!Number.isInteger(order)) {
      setError("El orden debe ser un número entero");
      return;
    }
    setBusy(true);
    try {
      await api.mutate(
        base + "/topics" + (t ? "/" + t.id : ""),
        t ? "PATCH" : "POST",
        { title, order },
      );
      await load();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  async function remove(t: Topic) {
    if (!confirm("¿Eliminar el tema? Sus tareas quedarán sin tema.")) return;
    try {
      await api.mutate(base + "/topics/" + t.id, "DELETE");
      await load();
    } catch (e) {
      setError(String(e));
    }
  }

  return (
    <section
      aria-label="Trabajo de clase"
      className={cn(
        "min-w-0",
        isDetailed ? "space-y-4" : "space-y-3",
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/50 pb-3">
        <div>
          <h2 className="flex items-center gap-2 text-base font-semibold">
            <ClipboardCheck className="h-4 w-4 text-primary" />
            Trabajo de clase
            <span className="text-xs font-normal tabular-nums text-muted-foreground">
              {tasks.length}
            </span>
          </h2>
          {isDetailed && (
            <p className="mt-0.5 text-xs text-muted-foreground">
              Organiza tareas por tema o estado y comparte avances con tus compañeros.
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Vista de trabajo de clase"
            className="inline-flex rounded-lg border border-border/60 bg-background/60 p-0.5 text-xs"
          >
            <button
              type="button"
              aria-pressed={viewMode === "list"}
              onClick={() => setViewMode("list")}
              className={cn(
                "inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition-colors",
                viewMode === "list"
                  ? "bg-primary/12 text-primary"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <List className="h-3.5 w-3.5" />
              Lista
            </button>
            <button
              type="button"
              aria-pressed={viewMode === "board"}
              onClick={() => setViewMode("board")}
              className={cn(
                "inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition-colors",
                viewMode === "board"
                  ? "bg-primary/12 text-primary"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Kanban className="h-3.5 w-3.5" />
              Tablero
            </button>
          </div>

          <button
            type="button"
            disabled={busy}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border/70 bg-background/80 px-3 text-xs font-medium transition-colors hover:border-primary/40 hover:bg-accent disabled:opacity-50"
            onClick={() => void topic()}
          >
            <FolderPlus className="h-3.5 w-3.5" />
            Nuevo tema
          </button>
        </div>
      </div>

      <ClassSearch label="Buscar tareas" value={query} onChange={setQuery} />
      {matchingIds && <ClassSearchCount count={matchingIds.size} empty="No se encontraron tareas." />}

      {error && (
        <p
          role="alert"
          className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
        >
          {error}
        </p>
      )}

      <AssignmentCard
        classId={classId}
        topics={topics}
        isOwner={isOwner} permissions={permissions}
        onChange={load}
      />

      {viewMode === "list" ? (
        <div className="space-y-3">
          {[...topics, { id: "", title: "Sin tema", order: 0, created_by: "" }].map(
            (t) => {
              const topicTasks = tasks.filter((a) => (a.topic_id ?? "") === t.id);
              const visibleCount = matchingIds
                ? topicTasks.filter((task) => matchingIds.has(task.id)).length
                : topicTasks.length;
              return (
                <details
                  key={t.id}
                  hidden={matchingIds !== null && visibleCount === 0}
                  open
                  className="group/topic border-b border-border/60 pb-3"
                >
                  <summary className="flex cursor-pointer list-none items-center gap-2 rounded-md py-1 text-sm font-semibold hover:text-primary [&::-webkit-details-marker]:hidden">
                    <ChevronDown aria-hidden="true" className="size-4 shrink-0 -rotate-90 text-muted-foreground group-open/topic:rotate-0" />
                    <span className="min-w-0 break-words">{t.title}</span>
                    <span className="text-xs font-normal tabular-nums text-muted-foreground">{visibleCount}</span>
                  </summary>
                  {t.id && (isOwner || t.created_by === user?.id) && (
                    <div className="mt-2 flex flex-wrap gap-2 text-xs">
                      <button
                        type="button"
                        onClick={() => void topic(t)}
                        className="inline-flex items-center gap-1 rounded-md border border-border/60 px-2 py-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                      >
                        <Pencil className="h-3 w-3" /> Editar tema
                      </button>
                      <button
                        type="button"
                        onClick={() => void remove(t)}
                        className="inline-flex items-center gap-1 rounded-md border border-border/60 px-2 py-1 text-muted-foreground transition-colors hover:border-destructive/30 hover:bg-destructive/10 hover:text-destructive"
                      >
                        <Trash2 className="h-3 w-3" /> Eliminar tema
                      </button>
                    </div>
                  )}
                  <div className="mt-3 space-y-2.5">
                    {topicTasks.length === 0 ? (
                      <p className="text-xs text-muted-foreground">
                        No hay tareas en este tema.
                      </p>
                    ) : (
                      topicTasks.map((task) => (
                        <AssignmentCard
                          key={task.id}
                          task={task}
                          hidden={matchingIds !== null && !matchingIds.has(task.id)}
                          classId={classId}
                          topics={topics}
                          isOwner={isOwner} permissions={permissions}
                          onChange={load}
                        />
                      ))
                    )}
                  </div>
                </details>
              );
            },
          )}
        </div>
      ) : (
        <div className="grid gap-3 xl:grid-cols-3">
          {BOARD_COLUMNS.map((col) => {
            const colTasks = tasks.filter((a) => a.my_state === col.state);
            const visibleCount = matchingIds
              ? colTasks.filter((task) => matchingIds.has(task.id)).length
              : colTasks.length;
            return (
              <div
                key={col.state}
                className={cn(
                  "flex min-w-0 flex-col gap-2.5 rounded-xl border border-border/60 border-t-2 bg-muted/35 p-3",
                  col.accent,
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-medium">
                    {col.label}
                  </h3>
                  <span className="text-xs tabular-nums text-muted-foreground">
                    {visibleCount}
                  </span>
                </div>
                {visibleCount === 0 && (
                  <p className="py-1 text-xs text-muted-foreground">
                    {matchingIds ? "Sin coincidencias." : `Sin tareas en «${col.label}».`}
                  </p>
                )}
                {colTasks.map((task) => (
                  <AssignmentCard
                    key={task.id}
                    task={task}
                    hidden={matchingIds !== null && !matchingIds.has(task.id)}
                    classId={classId}
                    topics={topics}
                    isOwner={isOwner} permissions={permissions}
                    onChange={load}
                  />
                ))}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
