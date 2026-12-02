"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowUpRight,
  BookOpen,
  Check,
  CheckCircle2,
  Loader2,
  Pencil,
} from "lucide-react";

import { useAuth } from "@/components/auth-provider";
import { ContextPanel } from "@/components/context-panel";
import { GamificationCard } from "@/components/gamification-card";
import { usePreferences } from "@/components/preferences-provider";
import { Input } from "@/components/ui/input";
import { SyncStatus } from "@/components/sync-status";
import { TaskList } from "@/components/task-list";
import { useRealtime } from "@/components/realtime-provider";
import { useTaskManager } from "@/hooks/use-task-manager";
import { api } from "@/lib/api";
import { examDateKey, formatExamDate } from "@/lib/exams";
import {
  GRADE_CHANGE_EVENT,
  GRADE_CHANGE_STORAGE_KEY,
  notifyGradeChange,
} from "@/lib/grade-events";
import {
  APPEARANCE_DEFAULTS,
  animationDuration,
  motionAllowed,
} from "@/lib/interface-preferences";
import { cn } from "@/lib/utils";
import type {
  Book,
  Course,
  DailyAgenda,
  Grade,
  GradeSummary,
  OptimizedPlan,
} from "@/lib/types";
import { AgendaTimeline } from "@/components/dashboard/agenda-timeline";
import { DashboardFocusTimer } from "@/components/dashboard/dashboard-focus-timer";
import { DashboardHero } from "@/components/dashboard/dashboard-hero";
import { WeekCalendar } from "@/components/dashboard/week-calendar";
import {
  capitalize,
  createDashboardItem,
  createDashboardStagger,
  gradeOverTen,
  groupByDay,
  localDateKey,
  minutesBetween,
  parseGradeInput,
} from "@/lib/dashboard";

const ExamDialog = dynamic(
  () =>
    import("@/components/exam-dialog").then((module) => ({
      default: module.ExamDialog,
    })),
  { ssr: false, loading: () => null },
);

export default function DashboardPage() {
  const { user } = useAuth();
  const {
    autoStrikeOverdue,
    density,
    dashboardMargin,
    dashboardColumnRatio,
    dashboardMaxWidth,
    animationLevel,
    systemReducedMotion,
    effectivePerformanceProfile,
    panelMotion,
    navigationMotion,
    animationSpeed,
  } = usePreferences();
  const [plan, setPlan] = useState<OptimizedPlan | null>(null);
  const [agenda, setAgenda] = useState<DailyAgenda | null>(null);
  const [books, setBooks] = useState<Book[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [grades, setGrades] = useState<Grade[]>([]);
  const [gradeSummary, setGradeSummary] = useState<GradeSummary | null>(null);
  const [gradeDrafts, setGradeDrafts] = useState<Record<string, string>>({});
  const [gradeErrors, setGradeErrors] = useState<Record<string, string>>({});
  const [savingGradeId, setSavingGradeId] = useState<string | null>(null);
  const [gradeNotice, setGradeNotice] = useState<string | null>(null);
  const [editingExam, setEditingExam] = useState<Grade | null>(null);
  const [weekOffset, setWeekOffset] = useState(0);
  const [selectedDayKey, setSelectedDayKey] = useState<string | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [, setTick] = useState(0);

  const allowEntryMotion = motionAllowed(
    animationLevel,
    systemReducedMotion,
    effectivePerformanceProfile,
    navigationMotion,
  );
  const allowPanelMotion = motionAllowed(
    animationLevel,
    systemReducedMotion,
    effectivePerformanceProfile,
    panelMotion,
  );
  const staggerVariants = useMemo(
    () => createDashboardStagger(allowEntryMotion, animationSpeed),
    [allowEntryMotion, animationSpeed],
  );
  const itemVariants = useMemo(
    () => createDashboardItem(allowEntryMotion, animationSpeed),
    [allowEntryMotion, animationSpeed],
  );
  const panelDuration = animationDuration(0.24, animationSpeed);
  const progressDuration = animationDuration(0.32, animationSpeed);
  const isDetailed = density === "detailed";

  const {
    activeTasks,
    overdueTasks,
    deliveryTasks,
    loading: tasksLoading,
    error: tasksError,
    refresh: refreshTasks,
    completeTask,
    deleteTask,
    declareDelivery,
    undoDelivery,
  } = useTaskManager({ autoLoad: false });

  const refreshGradeData = useCallback(async (): Promise<GradeSummary | null> => {
    const [gradeResult, courseResult, summaryResult] = await Promise.allSettled([
      api.grades(),
      api.courses(),
      api.gradeSummary(),
    ]);
    if (gradeResult.status === "fulfilled") setGrades(gradeResult.value);
    if (courseResult.status === "fulfilled") setCourses(courseResult.value);
    if (summaryResult.status === "fulfilled") {
      setGradeSummary(summaryResult.value);
      return summaryResult.value;
    }
    return null;
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      // Datos críticos para pintar el plan de hoy. El resto se carga después.
      await Promise.all([
        api.optimizedPlan().then(setPlan),
        api.today().then(setAgenda),
      ]);
    } catch (error) {
      console.error(error);
    } finally {
      setLoading(false);
    }

    // Biblioteca, tareas y notas no bloquean el primer pintado. Se piden en
    // tiempo ocioso para que el plan de hoy y la agenda ganen la carrera.
    const runDeferred = () => {
      void Promise.allSettled([
        api.books().then(setBooks).catch(() => setBooks([])),
        refreshTasks({ silent: true }).catch(() => undefined),
        refreshGradeData().catch(() => undefined),
      ]);
    };
    const idleWindow = window as Window & {
      requestIdleCallback?: (
        callback: () => void,
        options?: { timeout: number },
      ) => number;
    };
    if (idleWindow.requestIdleCallback) {
      idleWindow.requestIdleCallback(runDeferred, { timeout: 1500 });
    } else {
      window.setTimeout(runDeferred, 250);
    }
  }, [refreshGradeData, refreshTasks]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const timer = setInterval(() => setTick((tick) => tick + 1), 30000);
    return () => clearInterval(timer);
  }, []);

  // Las notas pueden cambiar desde Académico o el planificador. Se recargan
  // también sin WebSocket (modo local o varias pestañas abiertas).
  useEffect(() => {
    const handleGradeChange = () => {
      void refreshGradeData();
    };
    const handleStorage = (event: StorageEvent) => {
      if (event.key === GRADE_CHANGE_STORAGE_KEY) handleGradeChange();
    };
    window.addEventListener(GRADE_CHANGE_EVENT, handleGradeChange);
    window.addEventListener("storage", handleStorage);
    return () => {
      window.removeEventListener(GRADE_CHANGE_EVENT, handleGradeChange);
      window.removeEventListener("storage", handleStorage);
    };
  }, [refreshGradeData]);

  useRealtime((event) => {
    if (event.event === "grades") {
      void refreshGradeData();
      return;
    }
    if (event.event === "tasks" || event.event === "schedule") {
      load();
    }
  });

  const handleComplete = useCallback(
    async (id: string) => {
      try {
        await completeTask(id);
        await load();
      } catch (error) {
        console.error(error);
      }
    },
    [completeTask, load],
  );

  const tasks = activeTasks;
  const name = user?.full_name?.trim().split(/\s+/)[0] || user?.email.split("@")[0] || "estudiante";
  const now = new Date();
  const dateLabel = capitalize(
    now.toLocaleDateString("es-ES", { weekday: "long", day: "numeric", month: "long" }),
  );
  const hour = now.getHours();
  const greeting =
    hour < 6 ? "Buenas noches" : hour < 13 ? "Buenos días" : hour < 20 ? "Buenas tardes" : "Buenas noches";

  const continueBook =
    books
      .filter((book) => book.status === "ready" && book.last_opened_at)
      .sort((a, b) => {
        const aTime = a.last_opened_at ? Date.parse(a.last_opened_at) : 0;
        const bTime = b.last_opened_at ? Date.parse(b.last_opened_at) : 0;
        return bTime - aTime;
      })[0] ?? null;

  const todayKey = localDateKey();
  const activeDayKey =
    selectedDayKey && selectedDayKey >= todayKey ? selectedDayKey : todayKey;
  const isSelectedToday = activeDayKey === todayKey;

  const todayItems = [...(agenda?.items ?? [])].sort(
    (a, b) => new Date(a.start_at).getTime() - new Date(b.start_at).getTime(),
  );
  const endOfToday = new Date();
  endOfToday.setHours(23, 59, 59, 999);
  const upcoming = (plan?.scheduled ?? [])
    .filter((item) => {
      const start = new Date(item.start_at);
      return start.getTime() > endOfToday.getTime() && localDateKey(start) !== activeDayKey;
    })
    .sort((a, b) => new Date(a.start_at).getTime() - new Date(b.start_at).getTime());
  const upcomingPreview = upcoming.slice(0, 10);
  const upcomingGroups = groupByDay(upcomingPreview);
  const hasMoreUpcoming = upcoming.length > upcomingPreview.length;

  const totalMinutes = agenda?.total_minutes ?? 0;
  const planProgress = Math.round(agenda?.progress_percent ?? 0);
  const urgentCount = tasks.filter((task) => task.priority === "urgent").length;

  const weekStart = new Date(now);
  weekStart.setHours(12, 0, 0, 0);
  weekStart.setDate(weekStart.getDate() - ((weekStart.getDay() + 6) % 7) + weekOffset * 7);
  const weekDays = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(weekStart);
    date.setDate(weekStart.getDate() + index);
    const key = localDateKey(date);
    return {
      key,
      weekday: date.toLocaleDateString("es-ES", { weekday: "short" }).replace(".", ""),
      day: date.getDate(),
      isToday: key === todayKey,
      isPast: key < todayKey,
    };
  });
  const calendarMonth = capitalize(
    weekStart.toLocaleDateString("es-ES", { month: "long", year: "numeric" }),
  );
  const calendarPreview = [...todayItems, ...upcoming].slice(0, 3);

  const selectedDateObj = new Date(`${activeDayKey}T12:00:00`);
  const selectedDateLabel = isSelectedToday
    ? dateLabel
    : capitalize(
        selectedDateObj.toLocaleDateString("es-ES", {
          weekday: "long",
          day: "numeric",
          month: "long",
        }),
      );
  const selectedDayItems = isSelectedToday
    ? todayItems
    : (plan?.scheduled ?? [])
        .filter((item) => localDateKey(new Date(item.start_at)) === activeDayKey)
        .sort((a, b) => new Date(a.start_at).getTime() - new Date(b.start_at).getTime());
  const selectedDayBlocks = selectedDayItems.length;
  const selectedDayMinutes = isSelectedToday
    ? totalMinutes
    : selectedDayItems.reduce(
        (sum, item) => sum + minutesBetween(item.start_at, item.end_at),
        0,
      );
  const selectedAgendaHeading = isSelectedToday
    ? "Agenda de hoy"
    : selectedDateLabel;
  const selectedHasDay = selectedDayItems.length > 0;
  const selectedHasAnything = selectedHasDay || upcoming.length > 0;

  const courseById = useMemo(
    () => new Map(courses.map((course) => [course.id, course])),
    [courses],
  );
  const summaryByCourse = useMemo(() => {
    const map = new Map<string, GradeSummary["courses"][number]>();
    for (const item of gradeSummary?.courses ?? []) {
      if (item.course_id) map.set(item.course_id, item);
    }
    return map;
  }, [gradeSummary]);

  const pendingExams = useMemo(
    () =>
      grades
        .filter(
          (grade) =>
            grade.is_exam &&
            grade.score === null &&
            (examDateKey(grade) ?? "9999-12-31") < todayKey,
        )
        .sort((a, b) => {
          const aDate = examDateKey(a) ?? "9999-12-31";
          const bDate = examDateKey(b) ?? "9999-12-31";
          return aDate.localeCompare(bDate) || a.title.localeCompare(b.title, "es");
        }),
    [grades, todayKey],
  );

  const nextExamDays = useMemo(() => {
    const upcomingKeys = grades
      .filter((grade) => grade.is_exam && grade.score === null)
      .map((grade) => examDateKey(grade))
      .filter((key): key is string => Boolean(key && key >= todayKey))
      .sort();
    if (!upcomingKeys.length) return null;
    const todayDate = new Date(`${todayKey}T12:00:00`);
    const nextDate = new Date(`${upcomingKeys[0]}T12:00:00`);
    return Math.round((nextDate.getTime() - todayDate.getTime()) / 86400000);
  }, [grades, todayKey]);

  const averageGrade = gradeOverTen(gradeSummary?.overall_average_percent);

  const markedDayKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const item of agenda?.items ?? []) keys.add(localDateKey(new Date(item.start_at)));
    for (const item of plan?.scheduled ?? []) keys.add(localDateKey(new Date(item.start_at)));
    return keys;
  }, [agenda?.items, plan?.scheduled]);

  async function savePendingGrade(event: React.FormEvent, exam: Grade) {
    event.preventDefault();
    if (savingGradeId) return;

    const value = parseGradeInput(gradeDrafts[exam.id] ?? "");
    if (value === null) {
      setGradeErrors((current) => ({
        ...current,
        [exam.id]: "Introduce una nota entre 0 y 10.",
      }));
      return;
    }
    if (value < 0 || value > 10) {
      setGradeErrors((current) => ({
        ...current,
        [exam.id]: "La nota debe estar entre 0 y 10.",
      }));
      return;
    }

    // El examen puede estar sobre 10, 20 o 100. La nota que escribe el usuario
    // siempre es sobre 10 y se convierte a la escala real antes de guardar.
    const score = Math.round((value / 10) * exam.max_score * 100) / 100;
    if (!Number.isFinite(score) || score > exam.max_score) {
      setGradeErrors((current) => ({
        ...current,
        [exam.id]: "La nota no se puede convertir a la escala del examen.",
      }));
      return;
    }

    setSavingGradeId(exam.id);
    setGradeErrors((current) => {
      const next = { ...current };
      delete next[exam.id];
      return next;
    });

    try {
      await api.updateGrade(exam.id, { score });
      notifyGradeChange();
      const updatedSummary = await refreshGradeData();
      setGradeDrafts((current) => {
        const next = { ...current };
        delete next[exam.id];
        return next;
      });
      const courseName = exam.course_id ? courseById.get(exam.course_id)?.name : null;
      const updatedAverage =
        updatedSummary?.courses.find((item) => item.course_id === exam.course_id)
          ?.average_percent ?? null;
      setGradeNotice(
        `Nota guardada${courseName ? ` en ${courseName}` : ""}. Media${
          courseName ? ` de ${courseName}` : " global"
        }: ${gradeOverTen(updatedAverage)}/10.`,
      );
    } catch (error) {
      setGradeErrors((current) => ({
        ...current,
        [exam.id]:
          error instanceof Error ? error.message : "No se pudo guardar la nota.",
      }));
    } finally {
      setSavingGradeId(null);
    }
  }

  const rightColumnRatio = 100 - dashboardColumnRatio;
  const isDefaultDashboardMargin = dashboardMargin === APPEARANCE_DEFAULTS.dashboardMargin;
  const dashboardContainerStyle: React.CSSProperties | undefined =
    dashboardMaxWidth !== "full" || !isDefaultDashboardMargin
      ? ({
          ...(dashboardMaxWidth !== "full" ? { maxWidth: `${dashboardMaxWidth}px` } : {}),
          ...(!isDefaultDashboardMargin ? { "--dashboard-margin": `${dashboardMargin}px` } : {}),
        } as React.CSSProperties)
      : undefined;

  return (
    <motion.div
      variants={staggerVariants}
      data-dashboard-layout="fixed"
      data-dashboard-density={density}
      data-dashboard-margin={dashboardMargin}
      data-dashboard-ratio={`${dashboardColumnRatio}/${rightColumnRatio}`}
      data-dashboard-max-width={dashboardMaxWidth}
      style={dashboardContainerStyle}
      className={cn(
        "relative mx-auto w-full pb-12 pt-1 md:pb-24",
        isDefaultDashboardMargin
          ? "px-4 sm:px-6 lg:px-8"
          : "px-[min(var(--dashboard-margin),24px)] sm:px-[min(var(--dashboard-margin),32px)] lg:px-[var(--dashboard-margin)]",
      )}
    >
      <div
        data-dashboard-columns
        style={
          {
            "--dashboard-left-fr": `${dashboardColumnRatio}fr`,
            "--dashboard-right-fr": `${rightColumnRatio}fr`,
          } as React.CSSProperties
        }
        className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,var(--dashboard-left-fr))_minmax(min(340px,48%),var(--dashboard-right-fr))] xl:gap-5 xl:grid-cols-[minmax(0,var(--dashboard-left-fr))_minmax(min(380px,48%),var(--dashboard-right-fr))]"
      >
        {/* Columna izquierda (~60%): horizonte diario, acciones pendientes, tareas y dúo lectura/progreso */}
        <div className="min-w-0 space-y-4">
          <DashboardHero
            dateLabel={dateLabel}
            greeting={greeting}
            name={name}
            taskCount={tasks.length}
            planProgress={planProgress}
            urgentCount={urgentCount}
            todayItems={todayItems}
            totalMinutes={totalMinutes}
            averageGrade={averageGrade}
            nextExamDays={nextExamDays}
            density={density}
            animate={allowPanelMotion}
            motionDuration={progressDuration}
            variants={itemVariants}
          />

          {gradeNotice && (
            <div
              role="status"
              aria-live="polite"
              className="flex items-start gap-2 rounded-2xl border border-emerald-500/25 bg-emerald-500/10 px-4 py-3 text-[12px] leading-5 text-emerald-700 dark:border-emerald-400/20 dark:text-emerald-300"
            >
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              <span className="min-w-0 flex-1">{gradeNotice}</span>
              <button
                type="button"
                onClick={() => setGradeNotice(null)}
                aria-label="Cerrar aviso"
                className="rounded-lg p-0.5 opacity-60 transition-opacity hover:opacity-100"
              >
                ×
              </button>
            </div>
          )}

          <AnimatePresence>
            {pendingExams.length > 0 && (
              <motion.section
                key="pending-exams"
                initial={allowPanelMotion ? { opacity: 0, y: 10 } : false}
                animate={{ opacity: 1, y: 0 }}
                exit={allowPanelMotion ? { opacity: 0, y: -6 } : { opacity: 0 }}
                transition={{ duration: allowPanelMotion ? panelDuration : 0, ease: "easeOut" }}
                aria-labelledby="pending-exams-title"
                className="app-glass overflow-hidden rounded-2xl p-4 sm:p-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <h2
                      id="pending-exams-title"
                      className="text-[15px] font-semibold tracking-[-0.015em] text-slate-900 dark:text-white"
                    >
                      Acciones pendientes
                    </h2>
                    {isDetailed ? (
                      <p className="mt-0.5 text-[11.5px] text-slate-500 dark:text-white/45">
                        Exámenes pasados sin calificación. Introduce la nota sobre 10 para actualizar la media.
                      </p>
                    ) : null}
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="rounded-md bg-amber-500/15 px-2 py-0.5 text-[10.5px] font-semibold text-amber-700 dark:text-amber-300">
                      {pendingExams.length} pendiente{pendingExams.length === 1 ? "" : "s"}
                    </span>
                    <Link
                      href="/academics"
                      className="flex h-7 items-center gap-1 rounded-lg px-2 text-[11.5px] font-medium text-slate-500 transition-colors hover:bg-black/[0.04] hover:text-slate-900 dark:text-white/50 dark:hover:bg-white/[0.06] dark:hover:text-white"
                    >
                      Académico
                      <ArrowUpRight className="h-3 w-3" />
                    </Link>
                  </div>
                </div>

                <div className="mt-3.5 grid gap-3 xl:grid-cols-2">
                  <AnimatePresence>
                    {pendingExams.map((exam, index) => {
                      const course = exam.course_id ? courseById.get(exam.course_id) : undefined;
                      const average = exam.course_id
                        ? (summaryByCourse.get(exam.course_id)?.average_percent ?? null)
                        : null;
                      const saving = savingGradeId === exam.id;
                      const error = gradeErrors[exam.id];
                      const draftValue = parseGradeInput(gradeDrafts[exam.id] ?? "");
                      const converted =
                        draftValue !== null && draftValue >= 0 && draftValue <= 10
                          ? Math.round((draftValue / 10) * exam.max_score * 100) / 100
                          : null;
                      const color = course?.color?.trim() || "#f59e0b";

                      return (
                        <motion.div
                          key={exam.id}
                          initial={allowPanelMotion ? { opacity: 0, y: 10 } : false}
                          animate={{ opacity: 1, y: 0 }}
                          exit={allowPanelMotion ? { opacity: 0, y: -6 } : { opacity: 0 }}
                          transition={{
                            duration: allowPanelMotion ? panelDuration : 0,
                            delay: allowPanelMotion
                              ? Math.min(index * animationDuration(0.04, animationSpeed), animationDuration(0.2, animationSpeed))
                              : 0,
                            ease: "easeOut",
                          }}
                          className="min-w-0"
                        >
                          <form
                            onSubmit={(event) => void savePendingGrade(event, exam)}
                            className="rounded-xl border border-black/[0.07] bg-black/[0.02] p-3.5 dark:border-white/[0.08] dark:bg-white/[0.03]"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="flex min-w-0 items-center gap-2">
                                  <span
                                    className="h-2 w-2 shrink-0 rounded-full"
                                    style={{ backgroundColor: color }}
                                  />
                                  <p className="truncate text-[13px] font-semibold text-slate-900 dark:text-white/90">
                                    {exam.title}
                                  </p>
                                </div>
                                <p className="mt-1 truncate text-[11px] text-slate-500 dark:text-white/45">
                                  {course?.name ?? "Sin asignatura"} · {formatExamDate(exam)}
                                  {isDetailed && exam.weight !== null ? ` · peso ${exam.weight}%` : ""}
                                </p>
                                {isDetailed ? (
                                  <p className="mt-0.5 text-[11px] text-slate-500 dark:text-white/45">
                                    Media actual:{" "}
                                    <span className="font-semibold tabular-nums text-slate-700 dark:text-white/75">
                                      {gradeOverTen(average)}
                                    </span>
                                    <span className="text-slate-400 dark:text-white/30">/10</span>
                                    {saving && (
                                      <span className="ml-1.5 inline-flex items-center gap-1 text-amber-600 dark:text-amber-300">
                                        <Loader2 className="h-2.5 w-2.5 animate-spin" />
                                        recalculando
                                      </span>
                                    )}
                                  </p>
                                ) : null}
                              </div>
                              <div className="flex shrink-0 items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => setEditingExam(exam)}
                                  aria-label={`Editar ${exam.title}`}
                                  title="Editar examen"
                                  className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-black/[0.05] hover:text-slate-800 dark:text-white/40 dark:hover:bg-white/[0.08] dark:hover:text-white"
                                >
                                  <Pencil className="h-3.5 w-3.5" />
                                </button>
                                <span className="rounded-md bg-black/[0.05] px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-slate-600 dark:bg-white/[0.08] dark:text-white/60">
                                  /{exam.max_score}
                                </span>
                              </div>
                            </div>

                            <div className="mt-3 flex flex-wrap items-end gap-2">
                              <label className="min-w-[110px] flex-1">
                                <span className="text-[10.5px] font-medium text-slate-500 dark:text-white/45">
                                  Nota sobre 10
                                </span>
                                <div className="relative mt-1">
                                  <Input
                                    type="number"
                                    min={0}
                                    max={10}
                                    step="0.01"
                                    inputMode="decimal"
                                    value={gradeDrafts[exam.id] ?? ""}
                                    onChange={(event) => {
                                      const value = event.target.value;
                                      setGradeDrafts((current) => ({ ...current, [exam.id]: value }));
                                      setGradeErrors((current) => {
                                        if (!current[exam.id]) return current;
                                        const next = { ...current };
                                        delete next[exam.id];
                                        return next;
                                      });
                                    }}
                                    placeholder="8.5"
                                    className="h-9 rounded-lg pr-10 tabular"
                                    aria-label={`Nota de ${exam.title}`}
                                  />
                                  <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[11px] font-medium text-slate-400 dark:text-white/35">
                                    /10
                                  </span>
                                </div>
                              </label>
                              <button
                                type="submit"
                                disabled={saving || savingGradeId !== null}
                                className="flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-amber-600 px-3 text-[12px] font-semibold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-55"
                              >
                                {saving ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <Check className="h-3.5 w-3.5" strokeWidth={2.4} />
                                )}
                                {saving ? "Guardando..." : "Guardar"}
                              </button>
                            </div>

                            {isDetailed ? (
                              <p className="mt-1.5 text-[10px] leading-4 text-slate-500 dark:text-white/35">
                                {converted !== null
                                  ? `Se guardará ${converted} / ${exam.max_score} y la media se recalculará.`
                                  : `Se convierte a la escala de ${exam.max_score} y la media se recalcula al guardar.`}
                              </p>
                            ) : null}

                            {error && (
                              <p
                                role="alert"
                                className="mt-2 rounded-lg border border-rose-300/50 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-700 dark:border-rose-400/20 dark:text-rose-200"
                              >
                                {error}
                              </p>
                            )}
                          </form>
                        </motion.div>
                      );
                    })}
                  </AnimatePresence>
                </div>
              </motion.section>
            )}
          </AnimatePresence>

          <motion.div
            variants={itemVariants}
            data-panel-id="tasks"
            className="min-w-0 space-y-4"
          >
            <TaskList
              tasks={tasks}
              historyTasks={overdueTasks}
              deliveryTasks={deliveryTasks}
              loading={tasksLoading}
              error={tasksError}
              strikeHistory={autoStrikeOverdue}
              courses={courses}
              density={density}
              animate={allowPanelMotion}
              onComplete={completeTask}
              onDelete={deleteTask}
              onDeclareDelivery={async (id, body) => {
                await declareDelivery(id, body);
                void load();
              }}
              onUndoDelivery={async (id) => {
                await undoDelivery(id);
                void load();
              }}
              onTaskUpdated={() => void load()}
            />

            {/* Dúo inferior equilibrado: Continuar leyendo + Progreso XP */}
            <div className="grid gap-4 sm:grid-cols-2">
              {continueBook ? (
                <Link
                  href={`/library/${continueBook.id}`}
                  className="app-glass group flex items-center gap-3 rounded-[14px] px-4 py-3.5 transition-colors hover:bg-white/80 dark:hover:bg-white/[0.06]"
                >
                  <span
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-white"
                    style={{ backgroundColor: continueBook.cover_color || "#0066FF" }}
                  >
                    <BookOpen className="h-4 w-4" strokeWidth={1.8} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-semibold text-slate-900 dark:text-slate-100">
                      {continueBook.title}
                    </p>
                    <p className="mt-0.5 truncate text-[11.5px] text-slate-500 dark:text-slate-400">
                      {continueBook.current_section_title ||
                        `Sección ${continueBook.current_section_index + 1}`}{" "}
                      · {Math.round(continueBook.progress_percent)}%
                    </p>
                    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-900/[0.07] dark:bg-white/[0.09]">
                      <div
                        className="h-full rounded-full bg-primary"
                        style={{
                          width: `${Math.max(2, Math.min(100, continueBook.progress_percent))}%`,
                          transition: allowPanelMotion ? `width ${progressDuration}s ease-out` : "none",
                        }}
                      />
                    </div>
                  </div>
                  <ArrowUpRight className="h-4 w-4 shrink-0 text-slate-400 transition-colors group-hover:text-slate-700 dark:text-slate-400 dark:group-hover:text-white" />
                </Link>
              ) : (
                <Link
                  href="/library"
                  className="app-glass group flex items-center gap-3 rounded-[14px] px-4 py-3.5 transition-colors hover:bg-white/80 dark:hover:bg-white/[0.06]"
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                    <BookOpen className="h-4 w-4" strokeWidth={1.8} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-[13px] font-semibold text-slate-900 dark:text-slate-100">
                      {books.length > 0 ? "Continuar leyendo" : "Biblioteca"}
                    </p>
                    {isDetailed ? (
                      <p className="mt-0.5 truncate text-[11.5px] text-slate-500 dark:text-slate-400">
                        {books.length > 0
                          ? "Abre un libro para guardar progreso."
                          : "Sube un PDF, EPUB o DOCX."}
                      </p>
                    ) : null}
                  </div>
                  <ArrowUpRight className="h-4 w-4 shrink-0 text-slate-400 transition-colors group-hover:text-slate-700 dark:text-slate-400 dark:group-hover:text-white" />
                </Link>
              )}

              <GamificationCard
                compact
                density={density}
                animate={allowPanelMotion}
                motionDuration={progressDuration}
                variants={itemVariants}
              />
            </div>

            <div className="px-1">
              <SyncStatus onSynced={load} />
            </div>
          </motion.div>
        </div>

        {/* Columna derecha (~40%): Calendario, Temporizador compacto, Agenda y Próxima tarea */}
        <div className="min-w-0 space-y-4">
          <WeekCalendar
            month={calendarMonth}
            days={weekDays}
            items={calendarPreview}
            markedDayKeys={markedDayKeys}
            selectedDayKey={activeDayKey}
            onSelectDay={setSelectedDayKey}
            onShiftWeek={(delta) => setWeekOffset((value) => value + delta)}
            density={density}
            animate={allowPanelMotion}
            motionDuration={panelDuration}
            variants={itemVariants}
          />

          <DashboardFocusTimer
            density={density}
            animate={allowPanelMotion}
            motionDuration={progressDuration}
            variants={itemVariants}
          />

          <AgendaTimeline
            loading={loading}
            dateLabel={selectedDateLabel}
            heading={selectedAgendaHeading}
            isSelectedToday={isSelectedToday}
            planProgress={isSelectedToday ? planProgress : 0}
            totalBlocks={selectedDayBlocks}
            totalMinutes={selectedDayMinutes}
            hasAnything={selectedHasAnything}
            hasToday={selectedHasDay}
            todayItems={selectedDayItems}
            upcomingGroups={upcomingGroups}
            hasMoreUpcoming={hasMoreUpcoming}
            onReplan={() => void load()}
            onComplete={(taskId) => void handleComplete(taskId)}
            density={density}
            animate={allowPanelMotion}
            motionDuration={progressDuration}
          />

          <ContextPanel
            dashboard
            embedded
            hideTimer
            density={density}
            animate={allowPanelMotion}
            motionDuration={panelDuration}
          />
        </div>
      </div>

      {editingExam ? (
        <ExamDialog
          open
          mode="edit"
          exam={editingExam}
          courses={courses}
          defaultDate={todayKey}
          onClose={() => setEditingExam(null)}
          onSaved={(_exam, message) => {
            setEditingExam(null);
            setGradeNotice(message);
          }}
          onDeleted={() => {
            setEditingExam(null);
            setGradeNotice("Examen eliminado del calendario y de la media.");
          }}
        />
      ) : null}
    </motion.div>
  );
}
