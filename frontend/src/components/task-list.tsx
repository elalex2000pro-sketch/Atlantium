"use client";

import { memo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  FileSpreadsheet,
  History,
  Loader2,
  Pencil,
  Tag,
  Trash2,
} from "lucide-react";

import { TaskDialog } from "@/components/task-dialog";
import { TaskSnoozeControls } from "@/components/task-snooze-controls";
import { snoozeLabel } from "@/lib/task-snooze";
import { TaskDeliveries } from "@/components/task-deliveries";
import { TaskDeliveryControls, type TaskDeliveryActions } from "@/components/task-delivery-controls";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { capitalize } from "@/lib/dashboard";
import { formatDueLabel } from "@/lib/task-utils";
import type { Course, Task } from "@/lib/types";
import { cn, formatMinutes } from "@/lib/utils";

const SOURCE_LABEL: Record<string, string> = {
  moodle: "Moodle",
  classroom: "Classroom",
  google_classroom: "Classroom",
  manual: "Manual",
};

const PRIORITY_LABEL: Record<string, string> = {
  urgent: "Urgente",
  long_project: "Proyecto",
  short_task: "Tarea corta",
};

const PRIORITY_COLOR: Record<string, string> = {
  urgent: "#ff453a",
  long_project: "#bf5af2",
  short_task: "#0a84ff",
};

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return "No se pudo actualizar la tarea.";
}

function formatFullDue(iso: string | null): string {
  if (!iso) return "Sin fecha límite";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Sin fecha límite";
  return capitalize(
    date.toLocaleString("es-ES", {
      weekday: "long",
      day: "numeric",
      month: "long",
      hour: "2-digit",
      minute: "2-digit",
    }),
  );
}

type TaskAction = "complete" | "delete";

interface TaskListProps extends TaskDeliveryActions {
  /** Tareas activas: ya filtradas por vencimiento y exclusiones. */
  tasks: Task[];
  deliveryTasks: Task[];
  /** Tareas vencidas, visibles solo al desplegar el historial. */
  historyTasks?: Task[];
  loading?: boolean;
  error?: string | null;
  /** Solo afecta al historial; la lista activa nunca muestra tachados. */
  strikeHistory?: boolean;
  /** Asignaturas disponibles para reasignar una tarea al editarla. */
  courses?: Course[];
  onComplete: (id: string) => Promise<void> | void;
  onDelete: (id: string) => Promise<void> | void;
  /** Se llama después de guardar una edición para refrescar la lista. */
  onTaskUpdated?: (task: Task) => Promise<void> | void;
  density?: "essential" | "detailed";
  animate?: boolean;
  variant?: "card" | "workspace";
  nextTaskId?: string;
  className?: string;
}

function TaskListComponent({
  tasks,
  deliveryTasks,
  historyTasks = [],
  loading = false,
  error = null,
  strikeHistory = false,
  courses = [],
  onComplete,
  onDelete,
  onTaskUpdated,
  onDeclareDelivery,
  onUndoDelivery,
  density = "detailed",
  animate = true,
  variant = "card",
  nextTaskId,
  className,
}: TaskListProps) {
  const isDetailed = density === "detailed";
  const isWorkspace = variant === "workspace";
  const [showHistory, setShowHistory] = useState(false);
  const [view, setView] = useState<"pending" | "deliveries">("pending");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [busy, setBusy] = useState<{ id: string; action: TaskAction } | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const courseById = new Map(courses.map((course) => [course.id, course]));

  async function runAction(action: TaskAction, id: string) {
    if (busy) return;
    setBusy({ id, action });
    setActionError(null);
    try {
      if (action === "complete") {
        await onComplete(id);
      } else {
        await onDelete(id);
        setConfirmDeleteId(null);
        setExpandedId((value) => (value === id ? null : value));
      }
    } catch (cause) {
      setActionError(errorMessage(cause));
    } finally {
      setBusy(null);
    }
  }

  async function exportExcel() {
    if (exporting) return;
    setExporting(true);
    setActionError(null);
    try {
      await api.exportTasksExcel();
    } catch (cause) {
      setActionError(errorMessage(cause));
    } finally {
      setExporting(false);
    }
  }

  function renderTask(task: Task, rowVariant: "active" | "history") {
    const busyHere = busy?.id === task.id;
    const confirming = confirmDeleteId === task.id;
    const expanded = expandedId === task.id;
    const isHistory = rowVariant === "history";
    const color = PRIORITY_COLOR[task.priority] ?? "#8e8e93";
    const course = task.course_id ? courseById.get(task.course_id) : undefined;

    return (
      <div
        key={task.id}
        role="article"
        data-material={"task:"+task.id}
        aria-label={task.title}
        data-next-task={task.id === nextTaskId && !isHistory ? "" : undefined}
        className={cn(
          "group/row transition-colors",
          expanded
            ? "rounded-[8px] bg-black/[0.03] dark:bg-white/[0.04]"
            : "rounded-[8px] hover:bg-black/[0.025] dark:hover:bg-white/[0.03]",
        )}
      >
        <div className="flex items-center gap-2.5 px-2 py-3">
          <button
            type="button"
            aria-label={
              isHistory ? `Completar ${task.title} desde el historial` : `Completar ${task.title}`
            }
            title="Marcar como completada"
            onClick={() => void runAction("complete", task.id)}
            disabled={busyHere}
            className="group/check -ml-1.5 flex h-8 w-8 shrink-0 touch-manipulation items-center justify-center rounded-[7px] transition-transform active:scale-95 disabled:opacity-40"
          >
            <span className="flex h-[18px] w-[18px] items-center justify-center rounded-full border-[1.5px] border-black/25 bg-white/75 text-transparent transition-colors group-hover/check:border-emerald-500/75 group-hover/check:bg-emerald-500/12 group-hover/check:text-emerald-600 dark:border-white/25 dark:bg-white/[0.03] dark:group-hover/check:border-emerald-400/70 dark:group-hover/check:text-emerald-300">
              {busyHere && busy?.action === "complete" ? (
                <Loader2 className="h-2.5 w-2.5 animate-spin text-muted-foreground" />
              ) : (
                <Check className="h-3 w-3" strokeWidth={2.75} />
              )}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setExpandedId(expanded ? null : task.id);
              if (expanded) setConfirmDeleteId(null);
            }}
            aria-expanded={expanded}
            className="flex min-w-0 flex-1 items-center gap-3 text-left"
          >
            <span className="min-w-0 flex-1">
              <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
                <span
                  className={cn(
                    "min-w-0 text-[14px] sm:text-[15px] font-medium leading-[1.35] [overflow-wrap:anywhere]",
                    isHistory
                      ? cn(
                          "text-muted-foreground",
                          strikeHistory && "line-through opacity-60",
                        )
                      : "text-foreground",
                  )}
                >
                  {task.title}
                  {snoozeLabel(task) && <span className="block text-[11.5px] font-normal text-primary">{snoozeLabel(task)}</span>}
                </span>
                {task.id === nextTaskId && !isHistory && (
                  <span className="rounded-[5px] bg-primary/10 px-1.5 py-0.5 text-[11px] font-medium text-primary">
                    Próxima tarea
                  </span>
                )}
                {isHistory && (
                  <span className="shrink-0 rounded-[5px] bg-rose-500/12 px-1.5 py-0.5 text-[10.5px] font-medium text-rose-600 dark:text-rose-300">
                    Vencida
                  </span>
                )}
              </span>
              <span className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[12px] text-muted-foreground">
                {course ? (
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span
                      className="h-1.5 w-1.5 shrink-0 rounded-full"
                      style={{ backgroundColor: course.color ?? color }}
                    />
                    <span className="truncate">{course.name}</span>
                  </span>
                ) : (
                  <span className="flex items-center gap-1.5">
                    <span
                      className="h-1.5 w-1.5 shrink-0 rounded-full"
                      style={{ backgroundColor: color }}
                    />
                    <span>{PRIORITY_LABEL[task.priority] ?? task.priority}</span>
                  </span>
                )}
                {isDetailed ? (
                  <>
                    <span aria-hidden="true" className="opacity-45">·</span>
                    <span className="shrink-0 tabular-nums">{formatMinutes(task.estimated_minutes)}</span>
                  </>
                ) : null}
                <span aria-hidden="true" className="opacity-45 xl:hidden">·</span>
                <span
                  className={cn(
                    "shrink-0 font-mono text-[11.5px] tabular-nums xl:hidden",
                    task.priority === "urgent" && !isHistory
                      ? "font-medium text-rose-600 dark:text-rose-300"
                      : "text-muted-foreground",
                  )}
                >
                  {formatDueLabel(task.due_at)}
                </span>
              </span>
            </span>

            <span
              className={cn(
                "hidden shrink-0 font-mono text-[11.5px] tabular-nums xl:inline-flex",
                task.priority === "urgent" && !isHistory
                  ? "rounded-[5px] bg-rose-500/10 px-1.5 py-0.5 font-medium text-rose-700 dark:bg-rose-500/15 dark:text-rose-300"
                  : "text-muted-foreground",
              )}
            >
              {formatDueLabel(task.due_at)}
            </span>

            <ChevronDown
              className={cn(
                "h-3.5 w-3.5 shrink-0 text-muted-foreground/70 transition-transform duration-200",
                expanded && "rotate-180",
              )}
            />
          </button>

          <button
            type="button"
            aria-label={`Editar ${task.title}`}
            title="Editar tarea"
            onClick={() => setEditingTask(task)}
            disabled={busyHere}
            className="hidden h-7 w-7 shrink-0 items-center justify-center rounded-[6px] text-muted-foreground opacity-0 transition-[opacity,background-color,color] hover:bg-black/[0.05] hover:text-foreground hover:opacity-100 focus-visible:opacity-100 disabled:opacity-40 xl:flex xl:group-hover/row:opacity-100 dark:hover:bg-white/[0.07]"
          >
            <Pencil className="h-3.5 w-3.5" strokeWidth={1.7} />
          </button>

          <button
            type="button"
            aria-label={`Eliminar ${task.title}`}
            title="Eliminar tarea"
            onClick={() => {
              setExpandedId(task.id);
              setConfirmDeleteId(confirming ? null : task.id);
            }}
            disabled={busyHere}
            className="hidden h-7 w-7 shrink-0 items-center justify-center rounded-[6px] text-muted-foreground opacity-0 transition-[opacity,background-color,color] hover:bg-rose-500/10 hover:text-rose-600 hover:opacity-100 focus-visible:opacity-100 disabled:opacity-40 xl:flex xl:group-hover/row:opacity-100 dark:hover:text-rose-300"
          >
            {busyHere && busy?.action === "delete" ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <Trash2 className="h-3.5 w-3.5" strokeWidth={1.7} />
            )}
          </button>
        </div>

        <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            key={`details-${task.id}`}
            initial={animate ? { opacity: 0, height: 0 } : false}
            animate={{ opacity: 1, height: "auto" }}
            exit={animate ? { opacity: 0, height: 0 } : { opacity: 0 }}
            transition={{ duration: animate ? 0.2 : 0, ease: [0.22, 1, 0.36, 1] }}
            className="overflow-hidden"
          >
          <div className="ml-[30px] space-y-3 pb-3 pr-2">
            <div className="rounded-xl border border-slate-900/[0.06] bg-white/35 p-3 dark:border-white/[0.07] dark:bg-white/[0.03]">
              <p className="whitespace-pre-wrap text-[13px] leading-5 text-foreground/80 [overflow-wrap:anywhere]">
                {task.description?.trim() || "Sin notas añadidas. Abre «Editar» para escribir detalles."}
              </p>
              <dl className="mt-3 grid gap-x-4 gap-y-2 text-[10.5px] md:grid-cols-2">
                <div className="flex items-start gap-1.5">
                  <CalendarDays className="mt-px h-3.5 w-3.5 shrink-0 text-slate-400 dark:text-white/30" />
                  <div className="min-w-0">
                    <dt className="text-slate-400 dark:text-white/30">Entrega</dt>
                    <dd className="mt-0.5 text-slate-600 dark:text-white/60">
                      {formatFullDue(task.due_at)}
                    </dd>
                  </div>
                </div>
                <div className="flex items-start gap-1.5">
                  <Clock className="mt-px h-3.5 w-3.5 shrink-0 text-slate-400 dark:text-white/30" />
                  <div>
                    <dt className="text-slate-400 dark:text-white/30">Dedicación estimada</dt>
                    <dd className="mt-0.5 text-slate-600 dark:text-white/60">
                      {formatMinutes(task.estimated_minutes)}
                    </dd>
                  </div>
                </div>
                <div className="flex items-start gap-1.5">
                  <Tag className="mt-px h-3.5 w-3.5 shrink-0 text-slate-400 dark:text-white/30" />
                  <div>
                    <dt className="text-slate-400 dark:text-white/30">Prioridad y origen</dt>
                    <dd className="mt-0.5 text-slate-600 dark:text-white/60">
                      {PRIORITY_LABEL[task.priority] ?? task.priority} ·{" "}
                      {SOURCE_LABEL[task.source] ?? task.source}
                    </dd>
                  </div>
                </div>
                <div className="flex items-start gap-1.5">
                  <span
                    className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: course?.color ?? color }}
                  />
                  <div>
                    <dt className="text-slate-400 dark:text-white/30">Asignatura</dt>
                    <dd className="mt-0.5 text-slate-600 dark:text-white/60">
                      {course?.name ?? "Sin asignatura"}
                    </dd>
                  </div>
                </div>
              </dl>
            </div>

            {!task.parent_task_id && <TaskDeliveryControls task={task} onDeclareDelivery={onDeclareDelivery} onUndoDelivery={onUndoDelivery} />}
            <TaskSnoozeControls task={task} onSaved={(saved) => void onTaskUpdated?.(saved)} />

            {confirming ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200/70 bg-rose-50/70 px-3 py-2 dark:border-rose-400/20 dark:bg-rose-500/10">
                <p className="text-[11px] font-medium text-rose-700 dark:text-rose-200">
                  ¿Eliminar esta tarea de la lista?
                </p>
                <div className="flex items-center gap-1">
                  <Button
                    size="sm"
                    variant="destructive"
                    className="h-7 px-2 text-[11px]"
                    onClick={() => void runAction("delete", task.id)}
                    disabled={busyHere}
                  >
                    Eliminar
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 px-2 text-[11px]"
                    onClick={() => setConfirmDeleteId(null)}
                  >
                    Cancelar
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  size="sm"
                  variant="secondary"
                  className="h-7 px-2.5 text-[11px]"
                  onClick={() => void runAction("complete", task.id)}
                  disabled={busyHere}
                >
                  {busyHere && busy?.action === "complete" ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Check className="h-3 w-3" />
                  )}
                  {isHistory ? "Completar también" : "Completar"}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2.5 text-[11px]"
                  onClick={() => setEditingTask(task)}
                  disabled={busyHere}
                >
                  <Pencil className="h-3 w-3" /> Editar
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2.5 text-[11px] text-rose-600 hover:bg-rose-500/10 hover:text-rose-600 dark:text-rose-300 dark:hover:text-rose-200"
                  onClick={() => setConfirmDeleteId(task.id)}
                  disabled={busyHere}
                >
                  <Trash2 className="h-3 w-3" /> Eliminar
                </Button>
              </div>
            )}
          </div>
          </motion.div>
        )}
        </AnimatePresence>
      </div>
    );
  }

  const hasTasks = tasks.length > 0;
  const hasHistory = historyTasks.length > 0;
  const visibleError = actionError ?? error;

  return (
    <section
      className={cn(
        isWorkspace ? "flex flex-col" : "ws-surface p-4 sm:p-5",
        className,
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2.5 pb-3">
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="text-[18px] font-semibold tracking-[-0.03em] sm:text-[20px] text-foreground">
            Tareas pendientes
          </h2>
          <span className="rounded-[5px] bg-black/[0.045] px-1.5 py-0.5 font-mono text-[11.5px] tabular-nums text-muted-foreground dark:bg-white/[0.07]">
            {tasks.length}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <div
            role="tablist"
            aria-label="Vista de tareas"
            className="inline-flex items-center rounded-[7px] bg-black/[0.04] p-0.5 dark:bg-white/[0.06]"
            onKeyDown={(event) => {
              if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
              event.preventDefault();
              const next =
                event.key === "Home"
                  ? "pending"
                  : event.key === "End"
                    ? "deliveries"
                    : view === "pending"
                      ? "deliveries"
                      : "pending";
              setView(next);
              document.getElementById(next === "pending" ? "tasks-pending-tab" : "tasks-deliveries-tab")?.focus();
            }}
          >
            {(
              [
                { id: "tasks-pending-tab", key: "pending", label: "Pendientes" },
                { id: "tasks-deliveries-tab", key: "deliveries", label: "Entregas" },
              ] as const
            ).map((tab) => {
              const selected = view === tab.key;
              return (
                <button
                  key={tab.key}
                  id={tab.id}
                  type="button"
                  role="tab"
                  tabIndex={selected ? 0 : -1}
                  aria-selected={selected}
                  aria-controls="tasks-panel"
                  onClick={() => setView(tab.key)}
                  className={cn(
                    "relative rounded-[5px] px-2.5 py-1 text-[12px] font-medium transition-colors",
                    selected
                      ? "text-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {selected ? (
                    animate ? (
                      <motion.span
                        layoutId="dashboard-tasks-tab-indicator"
                        transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                        aria-hidden="true"
                        className="absolute inset-0 rounded-[5px] bg-white shadow-sm ring-1 ring-black/[0.05] dark:bg-white/[0.12] dark:ring-white/[0.08]"
                      />
                    ) : (
                      <span
                        aria-hidden="true"
                        className="absolute inset-0 rounded-[5px] bg-white shadow-sm ring-1 ring-black/[0.05] dark:bg-white/[0.12] dark:ring-white/[0.08]"
                      />
                    )
                  ) : null}
                  <span className="relative z-10">{tab.label}</span>
                </button>
              );
            })}
          </div>

          <div className="ml-0.5 border-l border-[var(--ws-border)] pl-1.5">
            <button
              type="button"
              title="Exportar todas las tareas a Excel"
              aria-label="Descargar todas las tareas en Excel"
              onClick={() => void exportExcel()}
              disabled={exporting}
              className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-[6px] px-2 text-[12px] font-medium text-muted-foreground transition-colors hover:bg-black/[0.045] hover:text-foreground disabled:opacity-50 dark:hover:bg-white/[0.06]"
            >
              {exporting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <FileSpreadsheet className="h-3.5 w-3.5" strokeWidth={1.7} />
              )}
              <span className="hidden sm:inline">Excel</span>
            </button>
          </div>
        </div>
      </div>


      {visibleError && (
        <p
          role="alert"
          className="mt-2 rounded-[8px] border border-rose-200/70 bg-rose-50/70 px-3 py-2 text-[12px] text-rose-700 dark:border-rose-400/20 dark:bg-rose-500/10 dark:text-rose-200"
        >
          {visibleError}
        </p>
      )}

      <div id="tasks-panel" role="tabpanel" aria-labelledby={view === "pending" ? "tasks-pending-tab" : "tasks-deliveries-tab"}>
      {view === "deliveries" ? <TaskDeliveries tasks={deliveryTasks} courses={courses} onDeclareDelivery={onDeclareDelivery} onUndoDelivery={onUndoDelivery} /> : <>
      <div className="divide-y divide-black/[0.055] border-t border-[var(--ws-border)] dark:divide-white/[0.06]">
        {loading && !hasTasks && !hasHistory && (
          <div data-entry-pending className="space-y-1.5 py-2">
            {[0, 1, 2, 3].map((item) => (
              <div key={item} className="flex animate-pulse items-center gap-2.5 py-2">
                <span className="h-4 w-4 rounded-[4px] bg-black/[0.06] dark:bg-white/[0.07]" />
                <span className="h-3 flex-1 rounded-full bg-black/[0.05] dark:bg-white/[0.06]" />
              </div>
            ))}
          </div>
        )}

        {!loading && !hasTasks && !error && (
          <div className="flex items-center gap-2.5 py-5 text-muted-foreground">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-muted-foreground/75" strokeWidth={1.75} />
            <p className="text-[13px]">
              <span className="font-medium text-foreground/90">Todo al día.</span>{" "}
              {hasHistory
                ? "Puedes consultar las vencidas en el historial."
                : deliveryTasks.length ? "Sin tareas pendientes ahora." : "Sin tareas pendientes."}
            </p>
          </div>
        )}

        {tasks.map((task) => renderTask(task, "active"))}
      </div>

      {hasHistory && (
        <div className="mt-2 border-t border-black/[0.06] pt-2 dark:border-white/[0.07]">
          <button
            type="button"
            onClick={() => setShowHistory((value) => !value)}
            aria-expanded={showHistory}
            className="flex w-full items-center justify-between gap-2 rounded-[7px] px-2 py-1.5 text-left transition-colors hover:bg-black/[0.03] dark:hover:bg-white/[0.035]"
          >
            <span className="flex min-w-0 items-center gap-2 text-[12px] font-medium text-muted-foreground">
              <History className="h-3.5 w-3.5 shrink-0" strokeWidth={1.7} />
              Historial / Vencidas
              <span className="rounded-[5px] bg-black/[0.045] px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-muted-foreground dark:bg-white/[0.07]">
                {historyTasks.length}
              </span>
            </span>
            <ChevronDown
              className={cn(
                "h-3.5 w-3.5 shrink-0 text-muted-foreground/70 transition-transform duration-200",
                showHistory && "rotate-180",
              )}
            />
          </button>

          {showHistory && (
            <div className="mt-1 space-y-0.5 opacity-95">
              <p className="px-2 pb-1 text-[11.5px] text-muted-foreground">
                No cuentan como pendientes. Puedes editarlas, completarlas o eliminarlas.
              </p>
              {historyTasks.map((task) => renderTask(task, "history"))}
            </div>
          )}
        </div>
      )}

      </>}
      </div>

      <TaskDialog
        open={Boolean(editingTask)}
        task={editingTask}
        courses={courses}
        onClose={() => setEditingTask(null)}
        onSaved={(saved) => {
          setEditingTask(null);
          setActionError(null);
          void onTaskUpdated?.(saved);
        }}
      />
    </section>
  );
}

/**
 * La lista se memoiza: el dashboard cambia de pestaña y de estado con
 * frecuencia, pero las tareas solo deben repintarse cuando cambian sus props.
 */
export const TaskList = memo(TaskListComponent);
TaskList.displayName = "TaskList";
