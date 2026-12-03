"use client";

import type * as React from "react";
import type { Dispatch, SetStateAction } from "react";
import { PlannerTasksPanel } from "@/components/planner/planner-tasks-panel";
import { CalendarClock, Clock, Flag, Loader2, MapPin, Pencil, Plus, Trash2, Users } from "lucide-react";
import { ExamCard } from "@/components/exam-card";
import { type ExamDialogMode } from "@/components/exam-dialog";
import { Button } from "@/components/ui/button";
import type { Course, Grade, ImportantDate, Task, TimetableEntry } from "@/lib/types";
import { cn, formatMinutes } from "@/lib/utils";
import { courseColor, durationMinutes, examCountdown, formatEventRange, subjectName, subjectSubtitle, timeLabel, timeToMinutes, type EnrichedClassEvent, type PlannerDetailItem } from "@/lib/planner";
import { MonthEmpty } from "@/components/planner/month-empty";

type Props = {
  selectedDay: string;
  todayKey: string;
  density: "essential" | "detailed";
  onOpenDetail: (item: PlannerDetailItem, trigger?: HTMLElement | null) => void;
  isWeekend: boolean;
  loading: boolean;
  selectedClasses: TimetableEntry[];
  selectedExams: Grade[];
  courseById: Map<string, Course>;
  isToday: boolean;
  nowMinutes: number;
  selectedClassId: string | null;
  confirmDeleteClassId: string | null;
  setSelectedClassId: Dispatch<SetStateAction<string | null>>;
  setConfirmDeleteClassId: Dispatch<SetStateAction<string | null>>;
  startEditClass: (entry: TimetableEntry) => void;
  deletingClassId: string | null;
  removeClass: (id: string) => Promise<void>;
  openCreateExam: () => void;
  deletingExamId: string | null;
  openExamDialog: (mode: ExamDialogMode, exam: Grade) => void;
  removeExam: (exam: Grade) => Promise<void>;
  selectedImportantDates: ImportantDate[];
  selectedEvents: EnrichedClassEvent[];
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
  addingTask: boolean;
  selectedTasks: Task[];
  busyTaskId: string | null;
  confirmDeleteId: string | null;
  completeTask: (id: string) => Promise<void>;
  setEditingTask: Dispatch<SetStateAction<Task | null>>;
  setConfirmDeleteId: Dispatch<SetStateAction<string | null>>;
  removeTask: (id: string) => Promise<void>;
};

export function PlannerDayView({
  selectedDay,
  todayKey,
  density,
  onOpenDetail,
  isWeekend,
  loading,
  selectedClasses,
  selectedExams,
  courseById,
  isToday,
  nowMinutes,
  selectedClassId,
  confirmDeleteClassId,
  setSelectedClassId,
  setConfirmDeleteClassId,
  startEditClass,
  deletingClassId,
  removeClass,
  openCreateExam,
  deletingExamId,
  openExamDialog,
  removeExam,
  selectedImportantDates,
  selectedEvents,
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
  addingTask,
  selectedTasks,
  busyTaskId,
  confirmDeleteId,
  completeTask,
  setEditingTask,
  setConfirmDeleteId,
  removeTask,
}: Props) {
  const isDetailed = density === "detailed";
  const hasAnyOtherActivity =
    selectedExams.length > 0 || selectedEvents.length > 0 || selectedImportantDates.length > 0;

  return (
    <div key={selectedDay} className="mt-5 space-y-6">
      {/* Horario de clases del día sobre lienzo abierto */}
      <div>
        {isWeekend && selectedClasses.length === 0 ? (
          <MonthEmpty weekend />
        ) : loading ? (
          <div className="space-y-2.5">
            {[0, 1, 2].map((item) => (
              <div key={item} className="flex animate-pulse items-center gap-3 py-2">
                <span className="h-3 w-11 rounded-full bg-black/[0.06] dark:bg-white/[0.07]" />
                <span className="h-8 w-[3px] rounded-full bg-black/[0.08] dark:bg-white/[0.09]" />
                <span className="h-4 flex-1 rounded-full bg-black/[0.05] dark:bg-white/[0.06]" />
              </div>
            ))}
          </div>
        ) : selectedClasses.length === 0 ? (
          hasAnyOtherActivity ? (
            <div className="flex items-center gap-2 py-1 text-[12.5px] text-muted-foreground">
              <CalendarClock className="h-4 w-4 shrink-0 text-muted-foreground/80" strokeWidth={1.7} />
              <span>
                Sin clases lectivas este día
                {selectedExams.length > 0
                  ? ` · ${selectedExams.length} ${selectedExams.length === 1 ? "examen" : "exámenes"}`
                  : ""}
                {selectedEvents.length > 0
                  ? ` · ${selectedEvents.length} ${selectedEvents.length === 1 ? "evento de aula" : "eventos de aula"}`
                  : ""}
              </span>
            </div>
          ) : (
            <MonthEmpty weekend={false} />
          )
        ) : (
          <div className="divide-y divide-black/[0.055] dark:divide-white/[0.06]">
            {selectedClasses.map((entry) => {
              const course = entry.course_id ? courseById.get(entry.course_id) : undefined;
              const color = courseColor(entry, course);
              const name = subjectName(entry, course);
              const subtitle = subjectSubtitle(entry, course);
              const current =
                isToday &&
                nowMinutes >= timeToMinutes(entry.start_time) &&
                nowMinutes <= timeToMinutes(entry.end_time);
              const selected = selectedClassId === entry.id;
              const confirming = confirmDeleteClassId === entry.id;
              const duration = formatMinutes(durationMinutes(entry.start_time, entry.end_time));

              return (
                <div
                  key={entry.id}
                  onClick={() => {
                    setSelectedClassId(selected ? null : entry.id);
                    setConfirmDeleteClassId(null);
                  }}
                  className={cn(
                    "group relative flex cursor-pointer items-start gap-3 rounded-[8px] px-2 py-2.5 transition-colors",
                    current || selected
                      ? "bg-black/[0.035] dark:bg-white/[0.05]"
                      : "hover:bg-black/[0.025] dark:hover:bg-white/[0.03]",
                  )}
                >
                  <div className="w-[44px] shrink-0 pt-0.5 text-right font-mono tabular-nums">
                    <p
                      className={cn(
                        "text-[12px] font-medium",
                        current ? "text-foreground" : "text-muted-foreground",
                      )}
                    >
                      {timeLabel(entry.start_time)}
                    </p>
                    {isDetailed ? (
                      <p className="mt-0.5 text-[10.5px] text-muted-foreground/75">
                        {timeLabel(entry.end_time)}
                      </p>
                    ) : null}
                  </div>

                  <div className="relative flex w-2 shrink-0 justify-center self-stretch">
                    <span
                      className="my-0.5 w-[3px] rounded-full"
                      style={{ backgroundColor: color }}
                    />
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                        <p
                          title={name}
                          className="min-w-0 text-[14px] font-medium leading-[1.35] text-foreground [overflow-wrap:anywhere]"
                        >
                          {name}
                        </p>
                        {current ? (
                          <span className="shrink-0 rounded-[5px] bg-emerald-500/12 px-1.5 py-0.5 text-[10.5px] font-medium text-emerald-700 dark:text-emerald-300">
                            Ahora
                          </span>
                        ) : null}
                      </div>

                      <div
                        className="flex shrink-0 items-center gap-1"
                        onClick={(event) => event.stopPropagation()}
                      >
                        <span className="hidden rounded-[5px] bg-black/[0.045] px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-muted-foreground dark:bg-white/[0.07] sm:inline-flex">
                          {duration}
                        </span>
                        <button
                          type="button"
                          data-touch-compact
                          onClick={() => startEditClass(entry)}
                          aria-label={`Editar ${name}`}
                          title="Editar asignatura"
                          className="flex h-7 w-7 items-center justify-center rounded-[6px] text-muted-foreground opacity-100 transition-colors hover:bg-black/[0.05] hover:text-foreground disabled:opacity-40 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100 dark:hover:bg-white/[0.07]"
                        >
                          <Pencil className="h-3.5 w-3.5" strokeWidth={1.7} />
                        </button>
                        <button
                          type="button"
                          data-touch-compact
                          onClick={() => setConfirmDeleteClassId(confirming ? null : entry.id)}
                          disabled={deletingClassId === entry.id}
                          aria-label={`Quitar ${name}`}
                          title="Quitar clase"
                          className="flex h-7 w-7 items-center justify-center rounded-[6px] text-muted-foreground opacity-100 transition-colors hover:bg-rose-500/10 hover:text-rose-600 disabled:opacity-40 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100 dark:hover:text-rose-300"
                        >
                          {deletingClassId === entry.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Trash2 className="h-3.5 w-3.5" strokeWidth={1.7} />
                          )}
                        </button>
                      </div>
                    </div>

                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-muted-foreground">
                      {subtitle ? (
                        <>
                          <span className="text-foreground/80">{subtitle}</span>
                          <span aria-hidden="true" className="opacity-45">·</span>
                        </>
                      ) : null}
                      <span className="inline-flex items-center gap-1 font-mono text-[11.5px] tabular-nums">
                        <Clock className="h-3 w-3" strokeWidth={1.7} />
                        {timeLabel(entry.start_time)}–{timeLabel(entry.end_time)}
                      </span>
                      <span className="font-mono text-[11.5px] tabular-nums sm:hidden">
                        · {duration}
                      </span>
                      {entry.location ? (
                        <>
                          <span aria-hidden="true" className="opacity-45">·</span>
                          <span className="inline-flex items-center gap-1">
                            <MapPin className="h-3 w-3" strokeWidth={1.7} />
                            {entry.location}
                          </span>
                        </>
                      ) : null}
                    </div>

                    {selected && !confirming ? (
                      <div
                        className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-black/[0.06] pt-2 dark:border-white/[0.07]"
                        onClick={(event) => event.stopPropagation()}
                      >
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-7 rounded-[6px] px-2 text-[11.5px]"
                          onClick={() => startEditClass(entry)}
                        >
                          <Pencil className="h-3.5 w-3.5" strokeWidth={1.7} /> Editar
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-7 rounded-[6px] px-2 text-[11.5px] text-rose-600 hover:bg-rose-500/10 hover:text-rose-600 dark:text-rose-300 dark:hover:text-rose-200"
                          onClick={() => setConfirmDeleteClassId(entry.id)}
                        >
                          <Trash2 className="h-3.5 w-3.5" strokeWidth={1.7} /> Eliminar
                        </Button>
                      </div>
                    ) : null}

                    {confirming ? (
                      <div
                        className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-rose-500/20 bg-rose-500/[0.08] px-3 py-2"
                        onClick={(event) => event.stopPropagation()}
                      >
                        <p className="text-[12px] font-medium text-rose-700 dark:text-rose-200">
                          ¿Eliminar esta asignatura del horario?
                        </p>
                        <div className="flex items-center gap-1.5">
                          <Button
                            type="button"
                            size="sm"
                            variant="destructive"
                            className="h-7 rounded-[6px] px-2.5 text-[11.5px]"
                            onClick={() => void removeClass(entry.id)}
                            disabled={deletingClassId === entry.id}
                          >
                            Eliminar
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="h-7 rounded-[6px] px-2.5 text-[11.5px]"
                            onClick={() => setConfirmDeleteClassId(null)}
                          >
                            Cancelar
                          </Button>
                        </div>
                      </div>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Exámenes del día */}
      <div className="border-t border-black/[0.06] pt-5 dark:border-white/[0.07]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <h3 className="text-[15px] font-semibold tracking-[-0.015em] text-foreground">
              Exámenes del día
            </h3>
            <span className="rounded-[5px] bg-black/[0.045] px-1.5 py-0.5 font-mono text-[11.5px] tabular-nums text-muted-foreground dark:bg-white/[0.07]">
              {selectedExams.length}
            </span>
            {examCountdown(selectedDay, todayKey) && selectedExams.length > 0 ? (
              <span className="rounded-[5px] bg-rose-500/12 px-1.5 py-0.5 font-mono text-[11px] font-medium tabular-nums text-rose-700 dark:text-rose-300">
                {examCountdown(selectedDay, todayKey)?.label}
              </span>
            ) : null}
          </div>
          <button
            type="button"
            onClick={openCreateExam}
            className="inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-black/[0.08] bg-white/60 px-2.5 text-[12px] font-medium text-foreground/85 transition-colors hover:bg-black/[0.04] hover:text-foreground active:scale-[0.98] dark:border-white/[0.09] dark:bg-white/[0.03] dark:hover:bg-white/[0.07]"
          >
            <Plus className="h-3.5 w-3.5 text-muted-foreground" strokeWidth={1.7} />
            Añadir examen
          </button>
        </div>

        {selectedExams.length === 0 ? (
          <p className="mt-3 text-[12.5px] text-muted-foreground">
            {isDetailed
              ? "Sin exámenes este día. Pulsa «Añadir examen» para vincularlo a una asignatura."
              : "Sin exámenes este día."}
          </p>
        ) : (
          <div className="mt-3 space-y-2">
            {selectedExams.map((exam) => (
              <ExamCard
                key={exam.id}
                exam={exam}
                course={exam.course_id ? courseById.get(exam.course_id) : undefined}
                busy={deletingExamId === exam.id}
                onEdit={() => openExamDialog("edit", exam)}
                onGrade={() => openExamDialog("grade", exam)}
                onDelete={() => removeExam(exam)}
              />
            ))}
          </div>
        )}
      </div>

      {/* Fechas importantes */}
      {selectedImportantDates.length > 0 ? (
        <div className="border-t border-black/[0.06] pt-5 dark:border-white/[0.07]">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h3 className="text-[15px] font-semibold tracking-[-0.015em] text-foreground">
                Fechas importantes
              </h3>
              <span className="rounded-[5px] bg-black/[0.045] px-1.5 py-0.5 font-mono text-[11.5px] tabular-nums text-muted-foreground dark:bg-white/[0.07]">
                {selectedImportantDates.length}
              </span>
            </div>
          </div>
          <div className="mt-2.5 divide-y divide-black/[0.055] dark:divide-white/[0.06]">
            {selectedImportantDates.map((event) => (
              <button
                key={event.id}
                type="button"
                onClick={(e) => onOpenDetail({ kind: "important", event }, e.currentTarget)}
                className="ws-row flex w-full items-start gap-2.5 px-2 py-2.5 text-left"
              >
                <Flag className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-300" strokeWidth={1.7} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13.5px] font-medium text-foreground">
                    {event.title}
                  </p>
                  {isDetailed && event.notes ? (
                    <p className="mt-0.5 truncate text-[12px] text-muted-foreground">
                      {event.notes}
                    </p>
                  ) : null}
                </div>
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {/* Eventos de clase (Aulas) */}
      {selectedEvents.length > 0 ? (
        <div className="border-t border-black/[0.06] pt-5 dark:border-white/[0.07]">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h3 className="text-[15px] font-semibold tracking-[-0.015em] text-foreground">
                Eventos de clase
              </h3>
              <span className="rounded-[5px] bg-black/[0.045] px-1.5 py-0.5 font-mono text-[11.5px] tabular-nums text-muted-foreground dark:bg-white/[0.07]">
                {selectedEvents.length}
              </span>
            </div>
          </div>
          <div className="mt-2.5 divide-y divide-black/[0.055] dark:divide-white/[0.06]">
            {selectedEvents.map((event) => (
              <button
                key={event.id}
                type="button"
                onClick={(e) => onOpenDetail({ kind: "class_event", event }, e.currentTarget)}
                className="ws-row flex w-full items-start gap-2.5 px-2 py-2.5 text-left"
              >
                <Users
                  className={cn(
                    "mt-0.5 h-4 w-4 shrink-0",
                    event.is_exam ? "text-rose-600 dark:text-rose-300" : "text-muted-foreground",
                  )}
                  strokeWidth={1.7}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 items-center gap-2">
                    <p className="truncate text-[13.5px] font-medium text-foreground">
                      {event.title}
                    </p>
                    {event.is_exam ? (
                      <span className="shrink-0 rounded-[5px] bg-rose-500/12 px-1.5 py-0.5 text-[10.5px] font-medium text-rose-700 dark:text-rose-300">
                        Examen
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-0.5 truncate text-[12px] text-muted-foreground">
                    {isDetailed && event.class_name ? `${event.class_name} · ` : ""}
                    <span className="font-mono tabular-nums">{formatEventRange(event)}</span>
                    {isDetailed && event.location ? ` · ${event.location}` : ""}
                  </p>
                </div>
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {/* Tareas del día seleccionado */}
      <PlannerTasksPanel
        pendingSelected={pendingSelected}
        setShowTaskForm={setShowTaskForm}
        showTaskForm={showTaskForm}
        addTask={addTask}
        taskTitle={taskTitle}
        setTaskTitle={setTaskTitle}
        taskCourseId={taskCourseId}
        setTaskCourseId={setTaskCourseId}
        courses={courses}
        taskTime={taskTime}
        setTaskTime={setTaskTime}
        taskMinutes={taskMinutes}
        setTaskMinutes={setTaskMinutes}
        selectedDay={selectedDay}
        addingTask={addingTask}
        selectedTasks={selectedTasks}
        courseById={courseById}
        busyTaskId={busyTaskId}
        confirmDeleteId={confirmDeleteId}
        completeTask={completeTask}
        setEditingTask={setEditingTask}
        setConfirmDeleteId={setConfirmDeleteId}
        removeTask={removeTask}
      />
    </div>
  );
}
