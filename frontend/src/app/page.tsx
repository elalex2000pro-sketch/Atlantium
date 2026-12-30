"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  BookOpen,
  Check,
  CheckCircle2,
  ChevronRight,
  FileText,
  Loader2,
  Pencil,
} from "lucide-react";

import { useAuth } from "@/components/auth-provider";
import { GamificationCard } from "@/components/gamification-card";
import { usePreferences } from "@/components/preferences-provider";
import { Input } from "@/components/ui/input";
import { TaskDialog } from "@/components/task-dialog";
import { TaskList } from "@/components/task-list";
import { useRealtime } from "@/components/realtime-provider";
import { useDashboardPlan } from "@/hooks/use-dashboard-plan";
import { useTaskManager } from "@/hooks/use-task-manager";
import { api } from "@/lib/api";
import { readQuerySync } from "@/lib/query-cache";
import type { ContinueReadingBook } from "@/lib/local-library";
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
import { cn, formatDurationEs, formatMonthYearEs, formatRelativeDateEs } from "@/lib/utils";
import type {
  Course,
  FocusStats,
  Grade,
  GradeSummary,
  ImportantDate,
  Notebook,
  ScheduleBlock,
} from "@/lib/types";
import { AgendaTimeline } from "@/components/dashboard/agenda-timeline";
import { DashboardFocusTimer } from "@/components/dashboard/dashboard-focus-timer";
import { DashboardHero } from "@/components/dashboard/dashboard-hero";
import { WeekCalendar } from "@/components/dashboard/week-calendar";
import { UpcomingDates } from "@/components/dashboard/upcoming-dates";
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
  const [available, setAvailable] = useState<boolean | null>(() => {
    const blocks = readQuerySync<ScheduleBlock[]>("/api/v1/schedule/blocks", user?.id);
    return blocks ? blocks.some((block) => block.is_active) : null;
  });
  const [dates, setDates] = useState<ImportantDate[] | null>(() =>
    readQuerySync<ImportantDate[]>("/api/v1/important-dates", user?.id),
  );
  const [datesFailed, setDatesFailed] = useState(false);
  const [grades, setGrades] = useState<Grade[]>(() => readQuerySync<Grade[]>("/api/v1/grades", user?.id) ?? []);
  const [gradesState, setGradesState] = useState<"loading" | "ready" | "failed">(() =>
    readQuerySync<Grade[]>("/api/v1/grades", user?.id) ? "ready" : "loading",
  );
  const gradesRequest = useRef(0);
  const datesRequest = useRef(0);
  const [focusStats, setFocusStats] = useState<FocusStats | null>(() =>
    readQuerySync<FocusStats>("/api/v1/focus/stats", user?.id),
  );
  // Continuar leyendo sale de la biblioteca local (IndexedDB), no de /books.
  const [continueState, setContinueState] = useState<{
    accountId: string | null;
    book: ContinueReadingBook | null;
    hasBooks: boolean;
  }>({ accountId: null, book: null, hasBooks: false });
  const [courses, setCourses] = useState<Course[]>(() => readQuerySync<Course[]>("/api/v1/courses", user?.id) ?? []);
  const [recentNotebooks, setRecentNotebooks] = useState<Notebook[]>(() => {
    const items = readQuerySync<Notebook[]>("/api/v1/notebooks", user?.id);
    return items
      ? [...items]
          .sort((a, b) => Date.parse(b.updated_at || b.created_at || "0") - Date.parse(a.updated_at || a.created_at || "0"))
          .slice(0, 3)
      : [];
  });
  const [gradeSummary, setGradeSummary] = useState<GradeSummary | null>(() =>
    readQuerySync<GradeSummary>("/api/v1/grades/summary", user?.id),
  );
  const [gradeDrafts, setGradeDrafts] = useState<Record<string, string>>({});
  const [gradeErrors, setGradeErrors] = useState<Record<string, string>>({});
  const [savingGradeId, setSavingGradeId] = useState<string | null>(null);
  const [gradesCollapsed, setGradesCollapsed] = useState(false);
  const [gradeNotice, setGradeNotice] = useState<string | null>(null);
  const [examDialog, setExamDialog] = useState<{
    mode: "create" | "edit";
    exam: Grade | null;
  } | null>(null);
  const [creatingTask, setCreatingTask] = useState(false);
  const [taskNotice, setTaskNotice] = useState<string | null>(null);
  const [weekOffset, setWeekOffset] = useState(0);
  const [selectedDayKey, setSelectedDayKey] = useState<string | undefined>(undefined);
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
    const request = ++gradesRequest.current;
    const [gradeResult, courseResult, summaryResult] = await Promise.allSettled([
      api.grades(),
      api.courses(),
      api.gradeSummary(),
    ]);
    if (request !== gradesRequest.current) {
      return summaryResult.status === "fulfilled" ? summaryResult.value : null;
    }
    setGradesState(gradeResult.status === "fulfilled" ? "ready" : "failed");
    if (gradeResult.status === "fulfilled") setGrades(gradeResult.value);
    if (courseResult.status === "fulfilled") setCourses(courseResult.value);
    if (summaryResult.status === "fulfilled") {
      setGradeSummary(summaryResult.value);
      return summaryResult.value;
    }
    return null;
  }, []);

  const refreshDates = useCallback(async () => {
    const request = ++datesRequest.current;
    try {
      const current = await api.importantDates();
      if (request !== datesRequest.current) return;
      setDates(current);
      setDatesFailed(false);
    } catch {
      if (request === datesRequest.current) setDatesFailed(true);
    }
  }, []);

  const onPlanReady = useCallback(() => {
    void Promise.allSettled([
      api.focusStats().then(setFocusStats),
      api.notebooks().then((items) =>
        setRecentNotebooks(
          [...items]
            .sort((a, b) => Date.parse(b.updated_at || b.created_at || "0") - Date.parse(a.updated_at || a.created_at || "0"))
            .slice(0, 3),
        ),
      ),
      refreshTasks({ silent: true }),
      refreshGradeData(),
      refreshDates(),
      api.scheduleBlocks().then((blocks) => setAvailable(blocks.some((block) => block.is_active))),
    ]);
  }, [refreshDates, refreshGradeData, refreshTasks]);
  const { plan, agenda, loading, outdated, load } = useDashboardPlan(onPlanReady);

  useEffect(() => {
    if (!taskNotice) return;
    const timer = window.setTimeout(() => setTaskNotice(null), 4200);
    return () => window.clearTimeout(timer);
  }, [taskNotice]);

  // Lectura local: se consulta al montar, al cambiar de cuenta y al volver a
  // la pestaña/ventana, sin polling. Sin sesión falla cerrado y un fallo de
  // IndexedDB deja el acceso genérico a Biblioteca.
  const continueAccountId = user?.id ? String(user.id) : null;
  const continueBook =
    continueAccountId && continueState.accountId === continueAccountId
      ? continueState.book
      : null;
  const hasLocalBooks =
    Boolean(continueAccountId) && continueState.accountId === continueAccountId
      ? continueState.hasBooks
      : false;

  useEffect(() => {
    let cancelled = false;
    setContinueState({ accountId: continueAccountId, book: null, hasBooks: false });
    if (!continueAccountId) {
      return;
    }
    const refreshContinue = () => {
      import("@/lib/local-library")
        .then((library) => library.getContinueReading(continueAccountId))
        .then((result) => {
          if (cancelled) return;
          setContinueState({
            accountId: continueAccountId,
            book: result.book,
            hasBooks: result.hasBooks,
          });
        })
        .catch(() => {
          if (cancelled) return;
          setContinueState({ accountId: continueAccountId, book: null, hasBooks: false });
        });
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") refreshContinue();
    };
    refreshContinue();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("pageshow", refreshContinue);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("pageshow", refreshContinue);
    };
  }, [continueAccountId]);

  useEffect(() => {
    let currentDay = localDateKey();
    function syncDay() {
      const key = localDateKey();
      if (currentDay !== key) {
        currentDay = key;
        setWeekOffset(0);
        setSelectedDayKey(undefined);
        void load();
      }
      setTick((tick) => tick + 1);
    }
    const timer = setInterval(syncDay, 30000);
    document.addEventListener("visibilitychange", syncDay);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", syncDay);
    };
  }, [load]);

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
    if (event.event === "important_dates") {
      void refreshDates();
      return;
    }
    if (event.event === "grades" || event.event === "courses") {
      void refreshGradeData();
      return;
    }
    if (event.event === "tasks" || event.event === "schedule") {
      load();
    }
  });

  const handleComplete = useCallback(
    async (id: string) => {
      await completeTask(id);
      await load();
    },
    [completeTask, load],
  );

  const maxStudyMinutes = Math.max(1, ...(focusStats?.days ?? []).map((day) => day.minutes));
  const tasks = activeTasks;
  const nextTaskId = useMemo(() => {
    let nextDue = Infinity;
    let nextId: string | undefined;
    for (const task of tasks) {
      if (!task.due_at) continue;
      const due = Date.parse(task.due_at);
      if (due < nextDue) {
        nextDue = due;
        nextId = task.id;
      }
    }
    return nextId;
  }, [tasks]);
  const name = user?.full_name?.trim().split(/\s+/)[0] || user?.email.split("@")[0] || "estudiante";
  const now = new Date();
  const dateLabel = capitalize(
    now.toLocaleDateString("es-ES", { weekday: "long", day: "numeric", month: "long" }),
  );
  const hour = now.getHours();
  const greeting =
    hour < 6 ? "Buenas noches" : hour < 13 ? "Buenos días" : hour < 20 ? "Buenas tardes" : "Buenas noches";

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
  const selectedDateObj = new Date(`${activeDayKey}T12:00:00`);
  const middleOfWeek = new Date(weekStart);
  middleOfWeek.setDate(weekStart.getDate() + 3);
  const monthAnchor = weekDays.some((day) => day.key === activeDayKey) ? selectedDateObj : middleOfWeek;
  const calendarMonth = formatMonthYearEs(monthAnchor);
  const calendarPreview = [...todayItems, ...upcoming].slice(0, 3);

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
        [exam.id]: "Escribe una nota de 0 a 10 con un máximo de dos decimales.",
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
      const updatedAverage = courseName
        ? updatedSummary?.courses.find((item) => item.course_id === exam.course_id)?.average_percent
        : updatedSummary?.overall_average_percent;
      const confirmation = courseName ? `Nota guardada en ${courseName}.` : "Nota guardada.";
      setGradeNotice(updatedAverage == null ? confirmation
        : `${confirmation} La media ${courseName ? "de la asignatura" : "global"} es ${gradeOverTen(updatedAverage)}/10.`);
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
        "relative mx-auto w-full pb-12 pt-2 md:pb-20",
        isDefaultDashboardMargin
          ? "px-4 sm:px-6 lg:px-8"
          : "px-[min(var(--dashboard-margin),20px)] sm:px-[min(var(--dashboard-margin),28px)] lg:px-[var(--dashboard-margin)]",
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
        className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,var(--dashboard-left-fr))_minmax(min(330px,46%),var(--dashboard-right-fr))] lg:gap-5 xl:grid-cols-[minmax(0,var(--dashboard-left-fr))_minmax(min(360px,46%),var(--dashboard-right-fr))]"
      >
        {/* Columna izquierda (~60%): cabecera abierta, avisos planos, tareas con próxima entrega integrada y recursos/progreso discretos */}
        <div className="min-w-0 space-y-4 sm:space-y-5">
          <DashboardHero
            dateLabel={dateLabel}
            greeting={greeting}
            name={name}
            onCreate={() => {
              setTaskNotice(null);
              setCreatingTask(true);
            }}
            onCreateExam={() => {
              setGradeNotice(null);
              setExamDialog({ mode: "create", exam: null });
            }}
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

          <UpcomingDates
            dates={dates}
            grades={grades}
            incomplete={datesFailed || gradesState === "failed"}
            ready={gradesState === "ready" && dates !== null}
            courses={courseById}
            today={todayKey}
            detailed={isDetailed}
            onEdit={(exam) => setExamDialog({ mode: "edit", exam })}
          />

          {taskNotice && (
            <p role="status" className="flex items-center gap-2 text-sm text-foreground">
              <CheckCircle2 size={16} className="shrink-0 text-emerald-600 dark:text-emerald-400" />
              {taskNotice}
            </p>
          )}

          {gradeNotice && (
            <div
              role="status"
              aria-live="polite"
              className="flex items-start gap-2 rounded-[8px] border border-emerald-500/20 bg-emerald-500/[0.08] px-3.5 py-2.5 text-[12.5px] leading-5 text-emerald-700 dark:border-emerald-400/20 dark:text-emerald-300"
            >
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.8} />
              <span className="min-w-0 flex-1">{gradeNotice}</span>
              <button
                type="button"
                onClick={() => setGradeNotice(null)}
                aria-label="Cerrar aviso"
                className="rounded-[5px] px-1 opacity-60 transition-opacity hover:opacity-100"
              >
                ×
              </button>
            </div>
          )}

          <AnimatePresence>
            {pendingExams.length > 0 && (
              <motion.section
                key="pending-exams"
                initial={allowPanelMotion ? { opacity: 0, y: 8 } : false}
                animate={{ opacity: 1, y: 0 }}
                exit={allowPanelMotion ? { opacity: 0, y: -4 } : { opacity: 0 }}
                transition={{ duration: allowPanelMotion ? panelDuration : 0, ease: [0.22, 1, 0.36, 1] }}
                aria-labelledby="pending-exams-title"
                className="rounded-[10px] border border-amber-500/20 bg-amber-500/[0.04] px-4 py-3.5 dark:border-amber-400/18 dark:bg-amber-400/[0.04]"
              >
                <div className={cn("flex flex-wrap items-center justify-between gap-2", !gradesCollapsed && "pb-2.5")}>
                  <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
                    <h2
                      id="pending-exams-title"
                      className="text-[14px] font-semibold tracking-[-0.015em] text-foreground"
                    >
                      Acciones pendientes
                    </h2>
                    <span className="font-mono text-[11.5px] tabular-nums text-amber-700 dark:text-amber-300">
                      {pendingExams.length} sin calificar
                    </span>
                  </div>
                  <button
                    type="button"
                    className="min-h-8 rounded-md px-2 text-[13px] font-medium text-foreground/80 hover:bg-foreground/5"
                    aria-expanded={!gradesCollapsed}
                    aria-controls="pending-exams-list"
                    onClick={() => setGradesCollapsed((value) => !value)}
                  >
                    {gradesCollapsed ? "Mostrar notas pendientes" : "Anotar más tarde"}
                  </button>
                  <Link
                    href="/academics"
                    className="inline-flex h-7 items-center gap-1 rounded-[6px] px-2 text-[12px] font-medium text-muted-foreground transition-colors hover:bg-black/[0.04] hover:text-foreground dark:hover:bg-white/[0.06]"
                  >
                    Académico
                    <ChevronRight className="h-3.5 w-3.5" strokeWidth={1.7} />
                  </Link>
                </div>

                <div id="pending-exams-list" hidden={gradesCollapsed} className="max-h-80 divide-y divide-black/[0.06] overflow-y-auto border-t border-black/[0.06] dark:divide-white/[0.07] dark:border-white/[0.07]">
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
                      const color = course?.color?.trim() || "#d97706";

                      return (
                        <motion.div
                          key={exam.id}
                          initial={allowPanelMotion ? { opacity: 0, y: 6 } : false}
                          animate={{ opacity: 1, y: 0 }}
                          exit={allowPanelMotion ? { opacity: 0, y: -4 } : { opacity: 0 }}
                          transition={{
                            duration: allowPanelMotion ? panelDuration : 0,
                            delay: allowPanelMotion
                              ? Math.min(index * animationDuration(0.04, animationSpeed), animationDuration(0.16, animationSpeed))
                              : 0,
                            ease: [0.22, 1, 0.36, 1],
                          }}
                          className="min-w-0 py-3 first:pt-2.5 last:pb-0"
                        >
                          <form
                            onSubmit={(event) => void savePendingGrade(event, exam)}
                            className="flex flex-wrap items-center justify-between gap-2.5"
                          >
                            <div className="min-w-0 flex-[1_1_15rem]">
                              <div className="flex min-w-0 items-center gap-2">
                                <span
                                  className="h-2 w-2 shrink-0 rounded-full"
                                  style={{ backgroundColor: color }}
                                />
                                <p className="min-w-0 text-[13.5px] font-medium text-foreground [overflow-wrap:anywhere]">
                                  {exam.title}
                                </p>
                                <button
                                  type="button"
                                  onClick={() => setExamDialog({ mode: "edit", exam })}
                                  aria-label={`Editar ${exam.title}`}
                                  title="Editar examen"
                                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[5px] text-muted-foreground transition-colors hover:bg-black/[0.05] hover:text-foreground dark:hover:bg-white/[0.08]"
                                >
                                  <Pencil className="h-3 w-3" strokeWidth={1.7} />
                                </button>
                              </div>
                              <p className="mt-0.5 break-words text-[12px] text-muted-foreground">
                                {course?.name ?? "Sin asignatura"} · {formatExamDate(exam)}
                                {isDetailed && exam.weight !== null ? ` · peso ${exam.weight}%` : ""}
                                {isDetailed ? (
                                  <>
                                    {" · media "}
                                    <span className="font-medium tabular-nums text-foreground/80">
                                      {gradeOverTen(average)}
                                    </span>
                                    <span>/10</span>
                                  </>
                                ) : null}
                                {saving && (
                                  <span className="ml-1.5 inline-flex items-center gap-1 text-amber-700 dark:text-amber-300">
                                    <Loader2 className="h-2.5 w-2.5 animate-spin" />
                                    recalculando
                                  </span>
                                )}
                              </p>
                              {isDetailed && converted !== null && exam.max_score !== 10 ? (
                                <p className="mt-0.5 text-[11px] text-muted-foreground">
                                  Equivale a {converted} / {exam.max_score}
                                </p>
                              ) : null}
                              {error && (
                                <p
                                  role="alert"
                                  className="mt-1.5 text-[11.5px] font-medium text-rose-600 dark:text-rose-300"
                                >
                                  {error}
                                </p>
                              )}
                            </div>

                            <div className="flex shrink-0 items-center gap-2">
                              <div className="relative w-[112px]">
                                <Input
                                  type="text"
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
                                  placeholder="8,5"
                                  className="h-8 rounded-[7px] pr-8 text-[13px] tabular"
                                  aria-label={`Nota de ${exam.title}`}
                                />
                                <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 font-mono text-[11px] text-muted-foreground">
                                  /10
                                </span>
                              </div>
                              <button
                                type="submit"
                                disabled={saving || savingGradeId !== null}
                                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[7px] bg-[#1f1f1d] px-3 text-[12px] font-medium text-white transition-colors hover:bg-[#333330] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-55 dark:bg-[#eeeeec] dark:text-[#191919] dark:hover:bg-white"
                              >
                                {saving ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <Check className="h-3.5 w-3.5" strokeWidth={2.2} />
                                )}
                                {saving ? "Guardando..." : "Guardar"}
                              </button>
                            </div>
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
            className="min-w-0 space-y-4 sm:space-y-5"
          >
            <TaskList
              variant="card"
              nextTaskId={nextTaskId}
              tasks={tasks}
              historyTasks={overdueTasks}
              deliveryTasks={deliveryTasks}
              loading={tasksLoading}
              error={tasksError}
              strikeHistory={autoStrikeOverdue}
              courses={courses}
              density={density}
              animate={allowPanelMotion}
              onComplete={handleComplete}
              onDelete={async (id) => {
                await deleteTask(id);
                void load();
              }}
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

            {/* Recientes reales: última lectura PDF y cuadernos editados recientemente */}
            <section className="ws-surface overflow-hidden" aria-label="Recientes">
              <div className="flex items-center justify-between gap-2 border-b border-[var(--ws-border)] bg-black/[0.025] px-4 py-2.5 dark:bg-white/[0.035]">
                <h2 className="flex items-center gap-2 text-[13.5px] font-semibold tracking-[-0.015em] text-foreground">
                  <span className="h-2 w-2 rounded-full bg-indigo-500" aria-hidden="true" />
                  Recientes
                </h2>
                <Link
                  href="/documents"
                  className="inline-flex items-center gap-0.5 text-[12px] font-medium text-muted-foreground transition-colors hover:text-foreground"
                >
                  Ver todo
                  <ChevronRight className="h-3.5 w-3.5" strokeWidth={1.7} />
                </Link>
              </div>
              <div className="p-3.5 sm:p-4">

              {continueBook || recentNotebooks.length > 0 ? (
                <div className="grid gap-1 sm:grid-cols-2">
                  {continueBook ? (
                    <Link
                      href={`/library/${continueBook.id}`}
                      className="ws-row group flex items-center gap-2.5 px-2 py-2"
                    >
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[7px] border border-[var(--ws-border)] bg-black/[0.03] text-muted-foreground transition-colors group-hover:text-foreground dark:bg-white/[0.04]">
                        <BookOpen className="h-4 w-4" strokeWidth={1.7} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[13px] font-medium text-foreground">
                          {continueBook.title}
                        </p>
                        <p className="truncate text-[11.5px] text-muted-foreground">
                          PDF · pág. {continueBook.lastPage} · <span className="tabular-nums">{continueBook.percent}%</span>
                        </p>
                      </div>
                      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground/60 transition-colors group-hover:text-foreground" strokeWidth={1.7} />
                    </Link>
                  ) : null}

                  {recentNotebooks.slice(0, continueBook ? 3 : 4).map((notebook) => (
                    <Link
                      key={notebook.id}
                      href={`/documents?notebook=${notebook.id}`}
                      className="ws-row group flex items-center gap-2.5 px-2 py-2"
                    >
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[7px] border border-[var(--ws-border)] bg-black/[0.03] text-muted-foreground transition-colors group-hover:text-foreground dark:bg-white/[0.04]">
                        <FileText className="h-4 w-4" strokeWidth={1.7} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[13px] font-medium text-foreground">
                          {notebook.title || "Cuaderno sin título"}
                        </p>
                        <p className="truncate text-[11.5px] text-muted-foreground">
                          Cuaderno{formatRelativeDateEs(notebook.updated_at || notebook.created_at) ? ` · ${formatRelativeDateEs(notebook.updated_at || notebook.created_at)}` : ""}
                        </p>
                      </div>
                      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground/60 transition-colors group-hover:text-foreground" strokeWidth={1.7} />
                    </Link>
                  ))}
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2 py-2 text-[12.5px] text-muted-foreground">
                  <span>{hasLocalBooks ? "Abre un PDF en Biblioteca o crea un cuaderno." : "Aún no tienes lecturas ni cuadernos recientes."}</span>
                  <Link
                    href={hasLocalBooks ? "/library" : "/documents?new=notebook"}
                    className="inline-flex items-center gap-1 font-medium text-foreground/85 hover:text-primary"
                  >
                    {hasLocalBooks ? "Ir a Biblioteca" : "Crear cuaderno"}
                    <ChevronRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
              )}
              </div>
            </section>
          </motion.div>
        </div>

        {/* Columna derecha (~40%): Calendario + Agenda unificados, Pomodoro y Progreso unificado */}
        <div className="flex min-w-0 flex-col gap-4">
          <div className="ws-surface order-2 overflow-hidden lg:order-1">
            <WeekCalendar
              embedded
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

            <AgendaTimeline
              embedded
              loading={loading}
              outdated={outdated}
              available={available}
              unscheduled={plan?.unscheduled_task_ids.length ?? 0}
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
              onReplan={() => load()}
              onComplete={handleComplete}
              density={density}
              animate={allowPanelMotion}
              motionDuration={progressDuration}
            />
          </div>

          <div className="order-1 lg:order-2">
            <DashboardFocusTimer
              density={density}
              animate={allowPanelMotion}
              motionDuration={progressDuration}
              variants={itemVariants}
            />
          </div>

          <section
            aria-label="Progreso y estudio"
            className="ws-surface order-3 space-y-4 p-4 sm:p-5"
          >
            {focusStats ? (
              <section aria-label="Estadísticas de estudio">
                <h2 className="text-[14.5px] font-semibold tracking-[-0.015em] text-foreground">
                  Progreso y estudio
                </h2>
                <dl className="mt-2.5 grid grid-cols-2 gap-3">
                  <div>
                    <dt className="text-[11.5px] text-muted-foreground">Esta semana</dt>
                    <dd className="mt-0.5 text-lg font-semibold tabular-nums text-foreground">
                      {formatDurationEs(focusStats.week_minutes)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11.5px] text-muted-foreground">Racha</dt>
                    <dd className="mt-0.5 text-lg font-semibold tabular-nums text-foreground">
                      {focusStats.streak_days} {focusStats.streak_days === 1 ? "día" : "días"}
                    </dd>
                  </div>
                </dl>
                {focusStats.days.some((day) => day.minutes > 0) ? (
                  <figure className="mt-4">
                    <figcaption className="mb-2 text-[11.5px] font-medium text-muted-foreground">
                      Últimos 7 días
                    </figcaption>
                    <ul className="flex gap-2">
                      {focusStats.days.map((day) => {
                        const date = new Date(`${day.date}T12:00:00`);
                        return (
                          <li key={day.date} className="flex min-w-0 flex-1 flex-col items-center gap-1">
                            <span className="text-[10.5px] font-medium tabular-nums text-muted-foreground">{day.minutes}</span>
                            <div aria-hidden="true" className="flex h-16 w-full items-end rounded-[5px] bg-black/[0.04] dark:bg-white/[0.06]">
                              <div
                                className="w-full rounded-[5px] bg-primary"
                                style={{ height: `${(day.minutes / maxStudyMinutes) * 100}%` }}
                              />
                            </div>
                            <time dateTime={day.date} className="text-[10.5px] text-muted-foreground">
                              {date.toLocaleDateString("es-ES", { weekday: "short" })}
                            </time>
                          </li>
                        );
                      })}
                    </ul>
                  </figure>
                ) : null}
              </section>
            ) : null}

            <div className={cn(focusStats && "border-t border-[var(--ws-border)] pt-3.5")}>
              <GamificationCard
                compact
                density={density}
                animate={allowPanelMotion}
                motionDuration={progressDuration}
                variants={itemVariants}
              />
            </div>
          </section>
        </div>
      </div>

      <TaskDialog
        open={creatingTask}
        task={null}
        courses={courses}
        onClose={() => setCreatingTask(false)}
        onSaved={(saved, message) => {
          setCreatingTask(false);
          setTaskNotice(saved.due_at && Date.parse(saved.due_at) < Date.now()
            ? "Tarea creada. Está en el historial porque la entrega ya pasó."
            : message);
          void load();
        }}
      />

      {examDialog ? (
        <ExamDialog
          open
          mode={examDialog.mode}
          exam={examDialog.exam}
          courses={courses}
          defaultDate={activeDayKey}
          onClose={() => setExamDialog(null)}
          onSaved={(saved, message) => {
            setExamDialog(null);
            setGrades((current) => {
              const exists = current.some((grade) => grade.id === saved.id);
              return exists
                ? current.map((grade) => (grade.id === saved.id ? saved : grade))
                : [...current, saved];
            });
            setGradeNotice(message);
            void refreshGradeData();
          }}
          onDeleted={(id) => {
            setExamDialog(null);
            setGrades((current) => current.filter((grade) => grade.id !== id));
            setGradeNotice("Examen eliminado del calendario y de la media.");
            void refreshGradeData();
          }}
        />
      ) : null}
    </motion.div>
  );
}
