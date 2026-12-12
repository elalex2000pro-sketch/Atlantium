"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  CalendarDays,
  Check,
  Clock,
  Flag,
  Loader2,
  MapPin,
  Pencil,
  Trash2,
  Users,
  X,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  DAYS_LONG,
  PRIORITY_COLOR,
  PRIORITY_LABEL,
  courseColor,
  dayKey,
  errorMessage,
  formatEventRange,
  longDate,
  subjectName,
  timeLabel,
  type PlannerDetailItem,
} from "@/lib/planner";
import { lockBodyScroll } from "@/lib/scroll-lock";
import { formatDueLabel } from "@/lib/task-utils";
import type { Course, Task, TimetableEntry } from "@/lib/types";
import { formatMinutes } from "@/lib/utils";

type Props = {
  item: PlannerDetailItem | null;
  triggerRef?: RefObject<HTMLElement | null>;
  courseById: Map<string, Course>;
  allowMotion: boolean;
  motionDuration: number;
  busyTaskId: string | null;
  deletingImportantId: string | null;
  updatingImportantId?: string | null;
  deletingClassId: string | null;
  onClose: () => void;
  onCompleteTask: (id: string) => Promise<void>;
  onEditTask: (task: Task) => void;
  onDeleteTask: (id: string) => Promise<void>;
  onUpdateImportantDate: (
    id: string,
    body: { title?: string; date?: string; notes?: string | null },
  ) => Promise<void>;
  onDeleteImportantDate: (id: string) => Promise<void>;
  onEditClass: (entry: TimetableEntry) => void;
  onDeleteClass: (id: string) => Promise<void>;
};

export function PlannerEventDetailDialog({
  item,
  triggerRef,
  courseById,
  allowMotion,
  motionDuration,
  busyTaskId,
  deletingImportantId,
  updatingImportantId,
  deletingClassId,
  onClose,
  onCompleteTask,
  onEditTask,
  onDeleteTask,
  onUpdateImportantDate,
  onDeleteImportantDate,
  onEditClass,
  onDeleteClass,
}: Props) {
  const dialogRef = useRef<HTMLElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const wasOpenRef = useRef(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [editingImportant, setEditingImportant] = useState(false);
  const [editTitle, setEditTitle] = useState("");
  const [editDate, setEditDate] = useState("");
  const [editNotes, setEditNotes] = useState("");
  const [editError, setEditError] = useState<string | null>(null);

  useEffect(() => {
    setConfirmDelete(false);
    setEditingImportant(false);
    setEditError(null);
  }, [item]);

  useEffect(() => {
    if (!item) {
      if (wasOpenRef.current) {
        wasOpenRef.current = false;
        triggerRef?.current?.focus({ preventScroll: true });
      }
      return;
    }

    wasOpenRef.current = true;
    const releaseScroll = lockBodyScroll();
    const frame = window.requestAnimationFrame(() => {
      closeButtonRef.current?.focus({ preventScroll: true });
    });

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== "Tab" || !dialogRef.current) return;
      const items = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(
          'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((el) => el.getClientRects().length > 0);
      const first = items[0];
      const last = items.at(-1);
      if (!first || !last) return;
      if (
        event.shiftKey
          ? document.activeElement === first || document.activeElement === dialogRef.current
          : document.activeElement === last
      ) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("keydown", onKeyDown);
      releaseScroll();
    };
  }, [item, onClose, triggerRef]);

  return (
    <AnimatePresence>
      {item ? (
        <motion.div
          key="planner-detail-backdrop"
          initial={allowMotion ? { opacity: 0 } : false}
          animate={{ opacity: 1 }}
          exit={allowMotion ? { opacity: 0 } : { opacity: 0 }}
          transition={{ duration: allowMotion ? motionDuration * 0.85 : 0 }}
          onClick={onClose}
          className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/35 p-3 pb-[calc(var(--mobile-nav-offset)+0.75rem)] backdrop-blur-sm sm:p-4 sm:pb-4"
        >
          <motion.section
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="planner-detail-title"
            tabIndex={-1}
            initial={allowMotion ? { opacity: 0, y: 12, scale: 0.98 } : false}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={allowMotion ? { opacity: 0, y: 8, scale: 0.98 } : { opacity: 0 }}
            transition={{ duration: allowMotion ? motionDuration : 0, ease: [0.22, 1, 0.36, 1] }}
            onClick={(event) => event.stopPropagation()}
            className="ws-surface max-h-[85dvh] w-full max-w-[calc(100vw-1.5rem)] overflow-y-auto !bg-white/95 p-5 shadow-lg outline-none dark:!bg-[#202020]/95 sm:max-w-md"
          >
            {item.kind === "task" && (() => {
              const { task } = item;
              const course = task.course_id ? courseById.get(task.course_id) : undefined;
              const completed = task.status === "completed";
              const busy = busyTaskId === task.id;
              const accent = course?.color?.trim() || PRIORITY_COLOR[task.priority] || "#0066FF";
              const dateLabel = dayKey(task.due_at);

              return (
                <>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <span
                        className="inline-flex items-center gap-1.5 rounded-[5px] px-2 py-0.5 text-[11px] font-medium"
                        style={{
                          backgroundColor: `color-mix(in srgb, ${accent} 12%, transparent)`,
                          color: accent,
                        }}
                      >
                        <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: accent }} />
                        {course?.name ?? (PRIORITY_LABEL[task.priority] ?? "Tarea")}
                      </span>
                      <h2
                        id="planner-detail-title"
                        className="mt-2 text-[17px] font-semibold leading-snug text-[#1f1f1d] [overflow-wrap:anywhere] dark:text-[#eeeeec]"
                      >
                        {task.title}
                      </h2>
                    </div>
                    <Button
                      ref={closeButtonRef}
                      type="button"
                      variant="ghost"
                      size="icon"
                      data-touch-compact=""
                      onClick={onClose}
                      aria-label="Cerrar detalle"
                      className="h-8 w-8 shrink-0 rounded-[7px]"
                    >
                      <X className="h-4 w-4" />
                    </Button>
                  </div>

                  <div className="mt-3 space-y-2 rounded-[8px] border border-[var(--ws-border)] bg-black/[0.02] p-3 text-[12px] text-[#787774] dark:bg-white/[0.03] dark:text-[#8f8e8a]">
                    {dateLabel && (
                      <p className="flex items-center gap-2">
                        <CalendarDays className="h-3.5 w-3.5 shrink-0 opacity-75" />
                        <span>{longDate(dateLabel)}</span>
                      </p>
                    )}
                    <p className="flex items-center gap-2 font-mono text-[11.5px] tabular-nums">
                      <Clock className="h-3.5 w-3.5 shrink-0 opacity-75" />
                      <span>
                        {formatDueLabel(task.due_at)} · {formatMinutes(task.estimated_minutes)}
                      </span>
                    </p>
                    {task.description && (
                      <p className="border-t border-[var(--ws-border)] pt-2 text-[12px] leading-relaxed text-[#1f1f1d]/80 dark:text-[#eeeeec]/80">
                        {task.description}
                      </p>
                    )}
                  </div>

                  {confirmDelete ? (
                    <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-rose-500/25 bg-rose-500/10 px-3 py-2.5">
                      <p className="text-[12px] font-medium text-rose-700 dark:text-rose-200">
                        ¿Quitar esta tarea?
                      </p>
                      <div className="flex items-center gap-1.5">
                        <Button
                          size="sm"
                          variant="destructive"
                          className="h-8 rounded-[7px] text-[12px]"
                          disabled={busy}
                          onClick={async () => {
                            await onDeleteTask(task.id);
                            onClose();
                          }}
                        >
                          Quitar
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-8 rounded-[7px] text-[12px]"
                          onClick={() => setConfirmDelete(false)}
                        >
                          Cancelar
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Button
                          type="button"
                          size="sm"
                          className="h-8 rounded-[7px] bg-[#1f1f1d] px-3 text-[12px] font-medium text-[#fcfbfa] hover:bg-[#32322f] dark:bg-[#eeeeec] dark:text-[#1f1f1d] dark:hover:bg-[#d8d8d4]"
                          disabled={completed || busy}
                          onClick={async () => {
                            await onCompleteTask(task.id);
                            onClose();
                          }}
                        >
                          {busy ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Check className="h-3.5 w-3.5" />
                          )}
                          {completed ? "Completada" : "Completar"}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-8 rounded-[7px] border-[var(--ws-border)] text-[12px]"
                          onClick={() => {
                            onClose();
                            onEditTask(task);
                          }}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                          Editar
                        </Button>
                      </div>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        data-touch-compact=""
                        aria-label={`Quitar ${task.title}`}
                        onClick={() => setConfirmDelete(true)}
                        className="h-8 w-8 rounded-[7px] text-rose-600 hover:bg-rose-500/10 dark:text-rose-300"
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  )}
                </>
              );
            })()}

            {item.kind === "important" && (() => {
              const { event } = item;
              const saving = updatingImportantId === event.id;
              const busy = deletingImportantId === event.id || saving;
              return (
                <>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <span className="inline-flex items-center gap-1.5 rounded-[5px] bg-amber-500/12 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:bg-amber-400/15 dark:text-amber-300">
                        <Flag className="h-3 w-3" />
                        Fecha importante
                      </span>
                      <h2
                        id="planner-detail-title"
                        className="mt-2 text-[17px] font-semibold leading-snug text-[#1f1f1d] [overflow-wrap:anywhere] dark:text-[#eeeeec]"
                      >
                        {event.title}
                      </h2>
                    </div>
                    <Button
                      ref={closeButtonRef}
                      type="button"
                      variant="ghost"
                      size="icon"
                      data-touch-compact=""
                      onClick={onClose}
                      aria-label="Cerrar detalle"
                      className="h-8 w-8 shrink-0 rounded-[7px]"
                    >
                      <X className="h-4 w-4" />
                    </Button>
                  </div>

                  {editingImportant ? (
                    <form
                      noValidate
                      className="mt-3 space-y-3"
                      onSubmit={async (submitEvent) => {
                        submitEvent.preventDefault();
                        if (saving) return;
                        const trimmedTitle = editTitle.trim();
                        if (!trimmedTitle) {
                          setEditError("El título es obligatorio.");
                          return;
                        }
                        if (!editDate) {
                          setEditError("La fecha es obligatoria.");
                          return;
                        }
                        setEditError(null);
                        const trimmedNotes = editNotes.trim();
                        try {
                          await onUpdateImportantDate(event.id, {
                            title: trimmedTitle,
                            date: editDate,
                            notes: trimmedNotes ? trimmedNotes : null,
                          });
                          setEditingImportant(false);
                        } catch (error) {
                          setEditError(errorMessage(error));
                        }
                      }}
                    >
                      <div className="space-y-1.5">
                        <Label htmlFor="important-detail-title">Título</Label>
                        <Input
                          id="important-detail-title"
                          value={editTitle}
                          onChange={(e) => setEditTitle(e.target.value)}
                          placeholder="Matrícula, defensa, aviso..."
                          maxLength={300}
                          disabled={saving}
                          required
                        />
                      </div>

                      <div className="space-y-1.5">
                        <Label htmlFor="important-detail-date">Fecha</Label>
                        <Input
                          id="important-detail-date"
                          type="date"
                          value={editDate}
                          onChange={(e) => setEditDate(e.target.value)}
                          disabled={saving}
                          required
                          className="tabular"
                        />
                      </div>

                      <div className="space-y-1.5">
                        <Label htmlFor="important-detail-notes">Notas</Label>
                        <Input
                          id="important-detail-notes"
                          value={editNotes}
                          onChange={(e) => setEditNotes(e.target.value)}
                          placeholder="Opcional"
                          maxLength={500}
                          disabled={saving}
                        />
                      </div>

                      {editError && (
                        <p
                          role="alert"
                          className="rounded-[7px] border border-rose-500/25 bg-rose-500/10 px-2.5 py-1.5 text-[12px] text-rose-700 dark:text-rose-200"
                        >
                          {editError}
                        </p>
                      )}

                      <div className="flex items-center justify-end gap-2 pt-1">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={saving}
                          className="h-8 rounded-[7px] text-[12px]"
                          onClick={() => {
                            setEditingImportant(false);
                            setEditError(null);
                          }}
                        >
                          Cancelar
                        </Button>
                        <Button
                          type="submit"
                          size="sm"
                          disabled={saving}
                          className="h-8 rounded-[7px] bg-[#1f1f1d] px-3 text-[12px] font-medium text-[#fcfbfa] hover:bg-[#32322f] dark:bg-[#eeeeec] dark:text-[#1f1f1d] dark:hover:bg-[#d8d8d4]"
                        >
                          {saving ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Check className="h-3.5 w-3.5" />
                          )}
                          Guardar cambios
                        </Button>
                      </div>
                    </form>
                  ) : (
                    <>
                      <div className="mt-3 space-y-2 rounded-[8px] border border-[var(--ws-border)] bg-black/[0.02] p-3 text-[12px] text-[#787774] dark:bg-white/[0.03] dark:text-[#8f8e8a]">
                        <p className="flex items-center gap-2">
                          <CalendarDays className="h-3.5 w-3.5 shrink-0 opacity-75" />
                          <span>{longDate(event.date.slice(0, 10))}</span>
                        </p>
                        {event.notes && (
                          <p className="border-t border-[var(--ws-border)] pt-2 leading-relaxed text-[#1f1f1d]/80 dark:text-[#eeeeec]/80">
                            {event.notes}
                          </p>
                        )}
                      </div>

                      {confirmDelete ? (
                        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-rose-500/25 bg-rose-500/10 px-3 py-2.5">
                          <p className="text-[12px] font-medium text-rose-700 dark:text-rose-200">
                            ¿Eliminar esta fecha importante?
                          </p>
                          <div className="flex items-center gap-1.5">
                            <Button
                              size="sm"
                              variant="destructive"
                              className="h-8 rounded-[7px] text-[12px]"
                              disabled={busy}
                              onClick={async () => {
                                await onDeleteImportantDate(event.id);
                                onClose();
                              }}
                            >
                              Eliminar
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-8 rounded-[7px] text-[12px]"
                              onClick={() => setConfirmDelete(false)}
                            >
                              Cancelar
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={busy}
                            className="h-8 rounded-[7px] border-[var(--ws-border)] text-[12px]"
                            onClick={() => {
                              setEditTitle(event.title);
                              setEditDate(event.date.slice(0, 10));
                              setEditNotes(event.notes ?? "");
                              setEditError(null);
                              setConfirmDelete(false);
                              setEditingImportant(true);
                            }}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                            Editar
                          </Button>
                          <div className="flex items-center gap-2">
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              disabled={busy}
                              onClick={() => setConfirmDelete(true)}
                              className="h-8 rounded-[7px] text-[12px] text-rose-600 hover:bg-rose-500/10 dark:text-rose-300"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              Eliminar
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="h-8 rounded-[7px] border-[var(--ws-border)] text-[12px]"
                              onClick={onClose}
                            >
                              Cerrar
                            </Button>
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </>
              );
            })()}

            {item.kind === "class_event" && (() => {
              const { event } = item;
              const dateLabel = dayKey(event.start_at);
              return (
                <>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <span className="inline-flex items-center gap-1.5 rounded-[5px] bg-cyan-500/12 px-2 py-0.5 text-[11px] font-medium text-cyan-700 dark:bg-cyan-400/15 dark:text-cyan-300">
                        <Users className="h-3 w-3" />
                        {event.is_exam ? "Examen de aula" : "Evento de aula"}
                      </span>
                      <h2
                        id="planner-detail-title"
                        className="mt-2 text-[17px] font-semibold leading-snug text-[#1f1f1d] dark:text-[#eeeeec]"
                      >
                        {event.title}
                      </h2>
                    </div>
                    <Button
                      ref={closeButtonRef}
                      type="button"
                      variant="ghost"
                      size="icon"
                      data-touch-compact=""
                      onClick={onClose}
                      aria-label="Cerrar detalle"
                      className="h-8 w-8 shrink-0 rounded-[7px]"
                    >
                      <X className="h-4 w-4" />
                    </Button>
                  </div>

                  <div className="mt-3 space-y-2 rounded-[8px] border border-[var(--ws-border)] bg-black/[0.02] p-3 text-[12px] text-[#787774] dark:bg-white/[0.03] dark:text-[#8f8e8a]">
                    {event.class_name && (
                      <p className="flex items-center gap-2">
                        <Users className="h-3.5 w-3.5 shrink-0 opacity-75" />
                        <span>{event.class_name}</span>
                      </p>
                    )}
                    {dateLabel && (
                      <p className="flex items-center gap-2">
                        <CalendarDays className="h-3.5 w-3.5 shrink-0 opacity-75" />
                        <span>
                          {longDate(dateLabel)} · {formatEventRange(event)}
                        </span>
                      </p>
                    )}
                    {event.location && (
                      <p className="flex items-center gap-2">
                        <MapPin className="h-3.5 w-3.5 shrink-0 opacity-75" />
                        <span>{event.location}</span>
                      </p>
                    )}
                    {event.description && (
                      <p className="border-t border-[var(--ws-border)] pt-2 leading-relaxed text-[#1f1f1d]/80 dark:text-[#eeeeec]/80">
                        {event.description}
                      </p>
                    )}
                  </div>

                  <div className="mt-4 flex justify-end">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-8 rounded-[7px] border-[var(--ws-border)] text-[12px]"
                      onClick={onClose}
                    >
                      Cerrar
                    </Button>
                  </div>
                </>
              );
            })()}

            {item.kind === "timetable" && (() => {
              const { entry } = item;
              const course = entry.course_id ? courseById.get(entry.course_id) : undefined;
              const color = courseColor(entry, course);
              const name = subjectName(entry, course);
              const busy = deletingClassId === entry.id;

              return (
                <>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <span
                        className="inline-flex items-center gap-1.5 rounded-[5px] px-2 py-0.5 text-[11px] font-medium"
                        style={{
                          backgroundColor: `color-mix(in srgb, ${color} 12%, transparent)`,
                          color,
                        }}
                      >
                        Clase del horario
                      </span>
                      <h2
                        id="planner-detail-title"
                        className="mt-2 text-[17px] font-semibold leading-snug text-[#1f1f1d] dark:text-[#eeeeec]"
                      >
                        {name}
                      </h2>
                    </div>
                    <Button
                      ref={closeButtonRef}
                      type="button"
                      variant="ghost"
                      size="icon"
                      data-touch-compact=""
                      onClick={onClose}
                      aria-label="Cerrar detalle"
                      className="h-8 w-8 shrink-0 rounded-[7px]"
                    >
                      <X className="h-4 w-4" />
                    </Button>
                  </div>

                  <div className="mt-3 space-y-2 rounded-[8px] border border-[var(--ws-border)] bg-black/[0.02] p-3 text-[12px] text-[#787774] dark:bg-white/[0.03] dark:text-[#8f8e8a]">
                    <p className="flex items-center gap-2 font-mono text-[11.5px] tabular-nums">
                      <CalendarDays className="h-3.5 w-3.5 shrink-0 opacity-75" />
                      <span>
                        {DAYS_LONG[entry.day_of_week] ?? "Clase"} · {timeLabel(entry.start_time)}–
                        {timeLabel(entry.end_time)}
                      </span>
                    </p>
                    {entry.location && (
                      <p className="flex items-center gap-2">
                        <MapPin className="h-3.5 w-3.5 shrink-0 opacity-75" />
                        <span>{entry.location}</span>
                      </p>
                    )}
                  </div>

                  {confirmDelete ? (
                    <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-rose-500/25 bg-rose-500/10 px-3 py-2.5">
                      <p className="text-[12px] font-medium text-rose-700 dark:text-rose-200">
                        ¿Eliminar esta franja del horario?
                      </p>
                      <div className="flex items-center gap-1.5">
                        <Button
                          size="sm"
                          variant="destructive"
                          className="h-8 rounded-[7px] text-[12px]"
                          disabled={busy}
                          onClick={async () => {
                            await onDeleteClass(entry.id);
                            onClose();
                          }}
                        >
                          Eliminar
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-8 rounded-[7px] text-[12px]"
                          onClick={() => setConfirmDelete(false)}
                        >
                          Cancelar
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-8 rounded-[7px] border-[var(--ws-border)] text-[12px]"
                        onClick={() => {
                          onClose();
                          onEditClass(entry);
                        }}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        Editar en Horario
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => setConfirmDelete(true)}
                        className="h-8 rounded-[7px] text-[12px] text-rose-600 hover:bg-rose-500/10 dark:text-rose-300"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Quitar
                      </Button>
                    </div>
                  )}
                </>
              );
            })()}
          </motion.section>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
