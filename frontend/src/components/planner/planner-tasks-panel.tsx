"use client";

import { askCookie } from "@/lib/ai-drawer";

import type * as React from "react";
import type { Dispatch, SetStateAction } from "react";
import { Check, CheckCircle2, Clock, Loader2, Pencil, Plus, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatDueLabel } from "@/lib/task-utils";
import type { Course, Task } from "@/lib/types";
import { cn, formatMinutes } from "@/lib/utils";
import { PRIORITY_COLOR, PRIORITY_LABEL, longDate, selectClass } from "@/lib/planner";

type Props = {
  pendingSelected: number;
  setShowTaskForm: Dispatch<SetStateAction<boolean>>;
  showTaskForm: boolean;
  addTask: (event: React.FormEvent) => Promise<void>;
  taskTitle: string;
  setTaskTitle: Dispatch<SetStateAction<string>>;
  taskCourseId: string;
  setTaskCourseId: Dispatch<SetStateAction<string>>;
  courses: Course[];
  taskTime: string;
  setTaskTime: Dispatch<SetStateAction<string>>;
  taskMinutes: number;
  setTaskMinutes: Dispatch<SetStateAction<number>>;
  selectedDay: string;
  addingTask: boolean;
  selectedTasks: Task[];
  courseById: Map<string, Course>;
  busyTaskId: string | null;
  confirmDeleteId: string | null;
  completeTask: (id: string) => Promise<void>;
  setEditingTask: Dispatch<SetStateAction<Task | null>>;
  setConfirmDeleteId: Dispatch<SetStateAction<string | null>>;
  removeTask: (id: string) => Promise<void>;
};

export function PlannerTasksPanel({
  pendingSelected,
  setShowTaskForm,
  showTaskForm,
  addTask,
  taskTitle,
  setTaskTitle,
  taskCourseId,
  setTaskCourseId,
  courses,
  taskTime,
  setTaskTime,
  taskMinutes,
  setTaskMinutes,
  selectedDay,
  addingTask,
  selectedTasks,
  courseById,
  busyTaskId,
  confirmDeleteId,
  completeTask,
  setEditingTask,
  setConfirmDeleteId,
  removeTask,
}: Props) {
  return (
    <div className="border-t border-black/[0.06] pt-5 dark:border-white/[0.07]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <h3 className="text-[15px] font-semibold tracking-[-0.015em] text-foreground">
            Tareas del día
          </h3>
          <span className="rounded-[5px] bg-black/[0.045] px-1.5 py-0.5 font-mono text-[11.5px] tabular-nums text-muted-foreground dark:bg-white/[0.07]">
            {pendingSelected} pendiente{pendingSelected === 1 ? "" : "s"}
          </span>
        </div>
        <button
          type="button"
          onClick={() => setShowTaskForm((value) => !value)}
          className="inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-black/[0.08] bg-white/60 px-2.5 text-[12px] font-medium text-foreground/85 transition-colors hover:bg-black/[0.04] hover:text-foreground active:scale-[0.98] dark:border-white/[0.09] dark:bg-white/[0.03] dark:hover:bg-white/[0.07]"
        >
          {showTaskForm ? (
            <X className="h-3.5 w-3.5 text-muted-foreground" strokeWidth={1.7} />
          ) : (
            <Plus className="h-3.5 w-3.5 text-muted-foreground" strokeWidth={1.7} />
          )}
          {showTaskForm ? "Cerrar" : "Nueva"}
        </button>
      </div>

      {showTaskForm ? (
        <form
          onSubmit={addTask}
          className="ws-surface mt-3 space-y-2.5 p-3.5"
        >
          <Input
            value={taskTitle}
            onChange={(event) => setTaskTitle(event.target.value)}
            placeholder="Título de la tarea o entrega"
            maxLength={500}
            aria-label="Título de la tarea"
            className="h-8 rounded-[7px]"
          />
          <div className="grid gap-2 md:grid-cols-3">
            <select
              className={cn(selectClass, "h-8")}
              value={taskCourseId}
              onChange={(event) => setTaskCourseId(event.target.value)}
              aria-label="Asignatura"
            >
              <option value="">Sin asignatura</option>
              {courses.map((course) => (
                <option key={course.id} value={course.id}>
                  {course.name}
                </option>
              ))}
            </select>
            <Input
              type="time"
              value={taskTime}
              onChange={(event) => setTaskTime(event.target.value)}
              aria-label="Hora de entrega"
              className="h-8 rounded-[7px] tabular"
            />
            <Input
              type="number"
              min={5}
              step={5}
              value={taskMinutes}
              onChange={(event) => setTaskMinutes(Number(event.target.value))}
              aria-label="Minutos estimados"
              className="h-8 rounded-[7px] tabular"
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[11.5px] text-muted-foreground">
              Se guarda para el {longDate(selectedDay).toLowerCase()}.
            </p>
            <button
              type="submit"
              disabled={!taskTitle.trim() || addingTask}
              className="inline-flex h-8 items-center gap-1.5 rounded-[7px] bg-[#1f1f1d] px-3 text-[12px] font-medium text-white transition-colors hover:bg-[#333330] active:scale-[0.98] disabled:opacity-50 dark:bg-[#eeeeec] dark:text-[#191919] dark:hover:bg-white"
            >
              {addingTask ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Plus className="h-3.5 w-3.5" strokeWidth={1.8} />
              )}
              Añadir
            </button>
          </div>
        </form>
      ) : null}

      {selectedTasks.length === 0 ? (
        <div className="mt-3 flex items-center gap-2.5 py-2 text-[12.5px] text-muted-foreground">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" strokeWidth={1.8} />
          <span>Sin entregas para este día. Buen momento para adelantar trabajo.</span>
        </div>
      ) : (
        <div className="mt-2.5 divide-y divide-black/[0.055] border-t border-black/[0.06] dark:divide-white/[0.06] dark:border-white/[0.07]">
          {selectedTasks.map((task) => {
            const course = task.course_id ? courseById.get(task.course_id) : undefined;
            const completed = task.status === "completed";
            const busy = busyTaskId === task.id;
            const confirming = confirmDeleteId === task.id;
            const color = course?.color ?? PRIORITY_COLOR[task.priority] ?? "#8e8e93";
            return (
              <div key={task.id}>
                <div className="group flex items-start gap-2.5 rounded-[7px] px-2 py-2.5 transition-colors hover:bg-black/[0.025] dark:hover:bg-white/[0.03]">
                  <button
                    type="button"
                    data-touch-compact
                    onClick={() => void completeTask(task.id)}
                    disabled={completed || busy}
                    aria-label={completed ? "Tarea completada" : `Completar ${task.title}`}
                    title={completed ? "Completada" : "Completar tarea"}
                    className={cn(
                      "mt-0.5 flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[5px] border transition-colors",
                      completed
                        ? "border-emerald-500/60 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                        : "border-black/20 bg-white/75 text-transparent hover:border-emerald-500/75 hover:bg-emerald-500/12 hover:text-emerald-600 dark:border-white/25 dark:bg-white/[0.03] dark:hover:border-emerald-400/70 dark:hover:text-emerald-300",
                    )}
                  >
                    {busy ? (
                      <Loader2 className="h-2.5 w-2.5 animate-spin text-muted-foreground" />
                    ) : (
                      <Check className="h-3 w-3" strokeWidth={2.75} />
                    )}
                  </button>

                  <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 items-center gap-2">
                      <p className="min-w-0 text-[14px] font-medium leading-[1.35] text-foreground [overflow-wrap:anywhere]">
                        {task.title}
                      </p>
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-muted-foreground">
                      <span className="inline-flex items-center gap-1 font-mono text-[11.5px] tabular-nums">
                        <Clock className="h-3 w-3" strokeWidth={1.7} />
                        {formatDueLabel(task.due_at)}
                      </span>
                      <span aria-hidden="true" className="opacity-45">·</span>
                      <span className="tabular-nums">{formatMinutes(task.estimated_minutes)}</span>
                      {course ? (
                        <>
                          <span aria-hidden="true" className="opacity-45">·</span>
                          <span className="inline-flex min-w-0 items-center gap-1.5">
                            <span
                              className="h-1.5 w-1.5 shrink-0 rounded-full"
                              style={{ backgroundColor: color }}
                            />
                            <span className="max-w-[160px] truncate">{course.name}</span>
                          </span>
                        </>
                      ) : null}
                      <span aria-hidden="true" className="opacity-45">·</span>
                      <span
                        className={cn(
                          task.priority === "urgent"
                            ? "font-medium text-rose-600 dark:text-rose-300"
                            : "text-muted-foreground",
                        )}
                      >
                        {PRIORITY_LABEL[task.priority] ?? task.priority}
                      </span>
                    </div>
                    <button
                      type="button"
                      aria-haspopup="dialog"
                      onClick={(event) => askCookie({ kind: "tasks", id: task.id }, event.currentTarget)}
                      className="mt-1 inline-flex min-h-7 items-center rounded-[5px] text-[12px] font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      Preguntar a Cookie
                    </button>
                  </div>

                  <button
                    type="button"
                    data-touch-compact
                    onClick={() => setEditingTask(task)}
                    disabled={busy}
                    aria-label={`Editar ${task.title}`}
                    title="Editar tarea"
                    className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] text-muted-foreground transition-colors hover:bg-black/[0.05] hover:text-foreground disabled:opacity-40 dark:hover:bg-white/[0.07]"
                  >
                    <Pencil className="h-3.5 w-3.5" strokeWidth={1.7} />
                  </button>

                  <button
                    type="button"
                    data-touch-compact
                    onClick={() => setConfirmDeleteId(confirming ? null : task.id)}
                    disabled={busy}
                    aria-label={`Quitar ${task.title}`}
                    title="Quitar tarea"
                    className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] text-muted-foreground transition-colors hover:bg-rose-500/10 hover:text-rose-600 disabled:opacity-40 dark:hover:text-rose-300"
                  >
                    <Trash2 className="h-3.5 w-3.5" strokeWidth={1.7} />
                  </button>
                </div>
                {confirming ? (
                  <div className="mb-2 ml-8 flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-rose-500/20 bg-rose-500/[0.08] px-3 py-2">
                    <p className="text-[12px] font-medium text-rose-700 dark:text-rose-200">
                      ¿Quitar esta tarea?
                    </p>
                    <div className="flex items-center gap-1.5">
                      <Button
                        size="sm"
                        variant="destructive"
                        className="h-7 rounded-[6px] px-2.5 text-[11.5px]"
                        onClick={() => void removeTask(task.id)}
                        disabled={busy}
                      >
                        Quitar
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 rounded-[6px] px-2.5 text-[11.5px]"
                        onClick={() => setConfirmDeleteId(null)}
                      >
                        Cancelar
                      </Button>
                    </div>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
