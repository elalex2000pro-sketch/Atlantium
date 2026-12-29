"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileText,
  Filter,
  GraduationCap,
  PanelRight,
  RefreshCw,
  RotateCcw,
} from "lucide-react";

import { useAuth } from "@/components/auth-provider";
import { ExamDialog, type ExamDialogMode } from "@/components/exam-dialog";
import { PlannerDayView } from "@/components/planner/planner-day-view";
import { PlannerEventDetailDialog } from "@/components/planner/planner-event-detail-dialog";
import { PlannerHeader } from "@/components/planner/planner-header";
import { PlannerMonthView, type MonthCellData } from "@/components/planner/planner-month-view";
import { PlannerOverview } from "@/components/planner/planner-overview";
import {
  PlannerQuickEventForm,
  type QuickEventType,
} from "@/components/planner/planner-quick-event-form";
import { PlannerTimetableTools } from "@/components/planner/planner-timetable-tools";
import { PlannerWeekView } from "@/components/planner/planner-week-view";
import { usePreferences } from "@/components/preferences-provider";
import { useRealtime } from "@/components/realtime-provider";
import { TaskDialog } from "@/components/task-dialog";
import { Button } from "@/components/ui/button";
import { SelectMenu } from "@/components/ui/select-menu";
import { useTaskManager } from "@/hooks/use-task-manager";
import { ApiError, api } from "@/lib/api";
import { readQuerySync } from "@/lib/query-cache";
import {
  TIMETABLE_CACHE_EVENT,
  buildOfficialTimetableInputs,
  buildTimetableSnapshots,
  hydrateTimetableCourses,
  loadTimetableCache,
  saveTimetableCache,
  sortTimetableEntries,
  timetableCacheKey,
} from "@/lib/custom-timetable";
import { examDateKey, sortExams } from "@/lib/exams";
import {
  GRADE_CHANGE_EVENT,
  GRADE_CHANGE_STORAGE_KEY,
  notifyGradeChange,
} from "@/lib/grade-events";
import { animationDuration, motionAllowed } from "@/lib/interface-preferences";
import {
  DAYS_LONG,
  DEFAULT_PLANNER_FILTERS,
  countActiveFilters,
  dayKey,
  errorMessage,
  keyOf,
  longDate,
  pad,
  parseKey,
  readSavedPlannerView,
  savePlannerView,
  subjectName,
  taskDueAt,
  timeToMinutes,
  weekdayIndex,
  type EnrichedClassEvent,
  type Notice,
  type PlannerDetailItem,
  type PlannerFilters,
  type PlannerSection,
  type PlannerSourceFilter,
  type PlannerViewMode,
} from "@/lib/planner";
import type { Course, Grade, ImportantDate, Task, TaskPriority, TimetableEntry } from "@/lib/types";
import { cn, formatDurationEs, formatMonthYearEs } from "@/lib/utils";

const VIEW_MODES: { id: PlannerViewMode; label: string }[] = [
  { id: "month", label: "Mes" },
  { id: "week", label: "Semana" },
  { id: "day", label: "Día" },
];

const SOURCE_OPTIONS: { id: PlannerSourceFilter; label: string }[] = [
  { id: "all", label: "Todos" },
  { id: "personal", label: "Personal" },
  { id: "classes", label: "Aulas" },
];

export function PlannerView({ defaultOpenTools = false }: { defaultOpenTools?: boolean }) {
  const { user } = useAuth();
  const {
    density,
    animationLevel,
    systemReducedMotion,
    effectivePerformanceProfile,
    navigationMotion,
    panelMotion,
    animationSpeed,
  } = usePreferences();

  const allowNavMotion = motionAllowed(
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
  const navDuration = animationDuration(0.24, animationSpeed);
  const panelDuration = animationDuration(0.22, animationSpeed);

  const today = useMemo(() => new Date(), []);
  const [now, setNow] = useState(() => new Date());
  const todayKey = keyOf(now.getFullYear(), now.getMonth(), now.getDate());

  const [cursor, setCursor] = useState(() => new Date(today.getFullYear(), today.getMonth(), 1));
  const [selectedDay, setSelectedDay] = useState(todayKey);
  const [activeSection, setActiveSection] = useState<PlannerSection>(
    defaultOpenTools ? "timetable" : "calendar",
  );
  const [viewMode, setViewMode] = useState<PlannerViewMode>("week");
  const hydratedUserRef = useRef<string | null>(null);

  useEffect(() => {
    if (!user?.id || hydratedUserRef.current === user.id) return;
    hydratedUserRef.current = user.id;
    const saved = readSavedPlannerView(user.id);
    if (saved) setViewMode(saved);
  }, [user?.id]);

  const changeViewMode = useCallback(
    (next: PlannerViewMode) => {
      setViewMode(next);
      if (user?.id) savePlannerView(user.id, next);
    },
    [user?.id],
  );

  const [agendaOpen, setAgendaOpen] = useState(false);
  const agendaTriggerRef = useRef<HTMLButtonElement>(null);
  const agendaRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const agenda = agendaRef.current;
    if (!agendaOpen || !agenda) return;

    agenda.focus({ preventScroll: true });
    agenda.scrollIntoView({
      block: getComputedStyle(agenda).position === "sticky" ? "nearest" : "start",
    });
  }, [agendaOpen]);

  function closeAgenda() {
    setAgendaOpen(false);
    agendaTriggerRef.current?.focus();
  }

  const [filters, setFilters] = useState<PlannerFilters>(DEFAULT_PLANNER_FILTERS);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filtersContainerRef = useRef<HTMLDivElement>(null);

  const [courses, setCourses] = useState<Course[]>(() => readQuerySync<Course[]>("/api/v1/courses", user?.id) ?? []);
  const [entries, setEntries] = useState<TimetableEntry[]>(() => {
    const cachedEntries = user?.id ? loadTimetableCache(user.id) : null;
    const cachedCourses = readQuerySync<Course[]>("/api/v1/courses", user?.id);
    return cachedEntries && cachedCourses
      ? hydrateTimetableCourses(cachedEntries, cachedCourses)
      : (cachedEntries ?? []);
  });
  const [events, setEvents] = useState<EnrichedClassEvent[]>([]);
  const [grades, setGrades] = useState<Grade[]>(() => readQuerySync<Grade[]>("/api/v1/grades", user?.id) ?? []);
  const [importantDates, setImportantDates] = useState<ImportantDate[]>(
    () => readQuerySync<ImportantDate[]>("/api/v1/important-dates", user?.id) ?? [],
  );
  const [loading, setLoading] = useState(
    () =>
      !(
        readQuerySync<Course[]>("/api/v1/courses", user?.id) ||
        readQuerySync<Grade[]>("/api/v1/grades", user?.id) ||
        readQuerySync<ImportantDate[]>("/api/v1/important-dates", user?.id) ||
        (user?.id ? loadTimetableCache(user.id) : null)
      ),
  );
  const [notice, setNotice] = useState<Notice | null>(null);
  const [examDialog, setExamDialog] = useState<{
    mode: ExamDialogMode;
    exam: Grade | null;
  } | null>(null);
  const [deletingExamId, setDeletingExamId] = useState<string | null>(null);
  const [detailItem, setDetailItem] = useState<PlannerDetailItem | null>(null);
  const detailTriggerRef = useRef<HTMLElement | null>(null);

  const {
    activeTasks,
    refresh: refreshTasks,
    includeCreatedTask,
    completeTask: completeManagedTask,
    deleteTask: deleteManagedTask,
  } = useTaskManager({ autoLoad: false });
  const tasks = activeTasks;

  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [showTaskForm, setShowTaskForm] = useState(false);
  const [taskTitle, setTaskTitle] = useState("");
  const [taskCourseId, setTaskCourseId] = useState("");
  const [taskMinutes, setTaskMinutes] = useState(60);
  const [taskTime, setTaskTime] = useState("23:59");
  const [addingTask, setAddingTask] = useState(false);
  const [editingTask, setEditingTask] = useState<Task | null>(null);

  useEffect(() => {
    if (loading || !user) return;
    const url = new URL(window.location.href);
    const id = url.searchParams.get("task");
    if (!id) return;
    url.searchParams.delete("task");
    window.history.replaceState(window.history.state, "", url);
    const task = tasks.find((item) => item.id === id && item.user_id === user.id);
    if (task) setEditingTask(task);
    else setNotice({ tone: "error", text: "La tarea ya no está disponible en el planificador." });
  }, [loading, tasks, user]);

  const [classCourseId, setClassCourseId] = useState("");
  const [classTitle, setClassTitle] = useState("");
  const [classDay, setClassDay] = useState(() => weekdayIndex(today));
  const [classStart, setClassStart] = useState("08:15");
  const [classEnd, setClassEnd] = useState("09:15");
  const [classLocation, setClassLocation] = useState("");
  const [savingClass, setSavingClass] = useState(false);
  const [deletingClassId, setDeletingClassId] = useState<string | null>(null);
  const [editingClassId, setEditingClassId] = useState<string | null>(null);
  const [selectedClassId, setSelectedClassId] = useState<string | null>(null);
  const [confirmDeleteClassId, setConfirmDeleteClassId] = useState<string | null>(null);
  const [focusClassForm, setFocusClassForm] = useState(0);
  const classFormRef = useRef<HTMLFormElement>(null);
  const entriesRef = useRef<TimetableEntry[]>([]);

  const [importFile, setImportFile] = useState<File | null>(null);
  const [importing, setImporting] = useState(false);
  const [replace, setReplace] = useState(false);
  const [restoringOfficial, setRestoringOfficial] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const currentUserId = user?.id ?? null;
  const activeUserIdRef = useRef<string | null>(currentUserId);
  activeUserIdRef.current = currentUserId;
  const loadSeqRef = useRef(0);
  const timetableSeqRef = useRef(0);
  const editingBaselineUpdatedAtRef = useRef<string | null>(null);
  const coursesRef = useRef<Course[]>([]);
  coursesRef.current = courses;
  const [loadedTimetableOwnerId, setLoadedTimetableOwnerId] = useState<string | null>(null);

  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const quickAddTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [quickType, setQuickType] = useState<QuickEventType>("exam");
  const [quickTitle, setQuickTitle] = useState("");
  const [quickDate, setQuickDate] = useState(todayKey);
  const [quickCourseId, setQuickCourseId] = useState("");
  const [quickTime, setQuickTime] = useState("18:00");
  const [quickMinutes, setQuickMinutes] = useState("60");
  const [quickPriority, setQuickPriority] = useState<TaskPriority | "">("");
  const [quickError, setQuickError] = useState<string | null>(null);
  const [quickNotes, setQuickNotes] = useState("");
  const [quickBusy, setQuickBusy] = useState(false);
  const [deletingImportantId, setDeletingImportantId] = useState<string | null>(null);
  const [updatingImportantId, setUpdatingImportantId] = useState<string | null>(null);
  const quickTitleRef = useRef<HTMLInputElement>(null);

  const isOffline = () =>
    typeof navigator !== "undefined" && navigator.onLine === false;

  // Mantiene el estado y la caché de solo lectura sincronizados para la cuenta activa.
  const applyEntries = useCallback(
    (
      next: TimetableEntry[],
      options: { ownerId: string; persistCache?: boolean; notifyCache?: boolean },
    ) => {
      if (activeUserIdRef.current !== options.ownerId) return;
      const sorted = sortTimetableEntries(next);
      entriesRef.current = sorted;
      setEntries(sorted);
      setLoadedTimetableOwnerId(options.ownerId);
      if (options.persistCache) {
        saveTimetableCache(options.ownerId, sorted, options.notifyCache ?? true);
      }
    },
    [],
  );

  const refreshTimetableOnly = useCallback(async (): Promise<TimetableEntry[] | null> => {
    const requestUserId = activeUserIdRef.current;
    const seq = ++timetableSeqRef.current;
    if (!requestUserId) return null;
    try {
      const fresh = await api.timetable();
      if (activeUserIdRef.current !== requestUserId || timetableSeqRef.current !== seq) {
        return null;
      }
      const hydrated = hydrateTimetableCourses(fresh, coursesRef.current);
      applyEntries(hydrated, {
        ownerId: requestUserId,
        persistCache: true,
        notifyCache: false,
      });
      return hydrated;
    } catch {
      if (activeUserIdRef.current !== requestUserId || timetableSeqRef.current !== seq) {
        return null;
      }
      const cached = loadTimetableCache(requestUserId);
      if (cached) {
        applyEntries(hydrateTimetableCourses(cached, coursesRef.current), {
          ownerId: requestUserId,
          persistCache: false,
        });
      }
      return null;
    }
  }, [applyEntries]);

  const load = useCallback(
    async (silent = false) => {
      const requestUserId = activeUserIdRef.current;
      const seq = ++loadSeqRef.current;
      const timetableSeq = ++timetableSeqRef.current;
      if (!requestUserId) {
        entriesRef.current = [];
        setEntries([]);
        setCourses([]);
        setEvents([]);
        setGrades([]);
        setImportantDates([]);
        setLoadedTimetableOwnerId(null);
        if (!silent) setLoading(false);
        return;
      }

      const hasLocalData = Boolean(
        readQuerySync<Course[]>("/api/v1/courses", requestUserId) ||
        readQuerySync<Grade[]>("/api/v1/grades", requestUserId) ||
        loadTimetableCache(requestUserId),
      );
      if (!silent && !hasLocalData) setLoading(true);
      try {
        const timetablePromise = api
          .timetable()
          .then((items) => ({ items, fromServer: true as const }))
          .catch(() => ({
            items: loadTimetableCache(requestUserId) ?? ([] as TimetableEntry[]),
            fromServer: false as const,
          }));

        const [, courseList, timetableResult, classList, gradeList, importantList] =
          await Promise.all([
            refreshTasks({ silent: true }),
            api.courses(),
            timetablePromise,
            api.classes().catch(() => []),
            // Si falla la red se conservan los examenes ya cargados.
            api.grades().catch(() => null),
            api.importantDates().catch(() => [] as ImportantDate[]),
          ]);

        if (activeUserIdRef.current !== requestUserId || loadSeqRef.current !== seq) {
          return;
        }

        setCourses(courseList);
        if (Array.isArray(gradeList)) setGrades(gradeList);
        if (Array.isArray(importantList)) setImportantDates(importantList);
        if (timetableSeqRef.current === timetableSeq) {
          const hydrated = hydrateTimetableCourses(timetableResult.items, courseList);
          applyEntries(hydrated, {
            ownerId: requestUserId,
            persistCache: timetableResult.fromServer,
            notifyCache: false,
          });
        }

        if (classList.length === 0) {
          setEvents([]);
        } else {
          const results = await Promise.allSettled(
            classList.map(async (sharedClass) => {
              const classEvents = await api.classEvents(sharedClass.id);
              return classEvents.map((event) => ({
                ...event,
                class_name: sharedClass.name,
              }));
            }),
          );
          if (activeUserIdRef.current !== requestUserId || loadSeqRef.current !== seq) {
            return;
          }
          setEvents(
            results.flatMap((result) => (result.status === "fulfilled" ? result.value : [])),
          );
        }
      } catch (error) {
        if (activeUserIdRef.current !== requestUserId || loadSeqRef.current !== seq) {
          return;
        }
        const cached = loadTimetableCache(requestUserId);
        if (cached && timetableSeqRef.current === timetableSeq) {
          applyEntries(hydrateTimetableCourses(cached, coursesRef.current), {
            ownerId: requestUserId,
            persistCache: false,
          });
        }
        setNotice({ tone: "error", text: errorMessage(error) });
      } finally {
        if (!silent && activeUserIdRef.current === requestUserId && loadSeqRef.current === seq) {
          setLoading(false);
        }
      }
    },
    [refreshTasks, applyEntries],
  );

  const refreshGrades = useCallback(async () => {
    const requestUserId = activeUserIdRef.current;
    if (!requestUserId) return;
    try {
      const gradeList = await api.grades();
      if (activeUserIdRef.current !== requestUserId) return;
      if (Array.isArray(gradeList)) setGrades(gradeList);
    } catch {
      // Si falla la red se conserva la ultima lista conocida.
    }
  }, []);

  // Al cambiar de cuenta o cerrar sesión, limpia de inmediato el estado del horario
  // y cancela cualquier edición pendiente para evitar fugas entre sesiones.
  useEffect(() => {
    entriesRef.current = [];
    setEntries([]);
    setLoadedTimetableOwnerId(null);
    setEditingClassId(null);
    editingBaselineUpdatedAtRef.current = null;
    setSelectedClassId(null);
    setConfirmDeleteClassId(null);
    setDeletingClassId(null);
    setSavingClass(false);
    setImporting(false);
    setRestoringOfficial(false);
    load().catch(() => undefined);
  }, [currentUserId, load]);

  useEffect(() => {
    if (!filtersOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest?.("[data-select-menu-portal='true']")) return;
      if (
        filtersContainerRef.current &&
        !filtersContainerRef.current.contains(event.target as Node)
      ) {
        setFiltersOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setFiltersOpen(false);
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [filtersOpen]);

  // Cambios de notas hechos en Academico, en otra pestaña o desde el propio
  // formulario de examen: el calendario se actualiza sin recargar la pagina.
  useEffect(() => {
    const handleGradeChange = () => {
      void refreshGrades();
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
  }, [refreshGrades]);

  useEffect(() => {
    if (focusClassForm === 0) return;
    classFormRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [focusClassForm]);

  // Al recuperar la conexión o recibir cambios en otra pestaña de la misma cuenta,
  // refresca el horario desde la API.
  useEffect(() => {
    const cacheKey = timetableCacheKey(currentUserId);
    const handleCacheEvent = (event: Event) => {
      const detail = (event as CustomEvent<{ accountId?: string }>).detail;
      if (!currentUserId || (detail?.accountId && detail.accountId !== currentUserId)) return;
      const stored = loadTimetableCache(currentUserId);
      if (stored) {
        applyEntries(hydrateTimetableCourses(stored, coursesRef.current), {
          ownerId: currentUserId,
          persistCache: false,
        });
      }
    };
    const handleStorage = (event: StorageEvent) => {
      if (cacheKey && event.key === cacheKey) {
        void refreshTimetableOnly();
      }
    };
    const handleOnline = () => {
      if (activeUserIdRef.current) void refreshTimetableOnly();
    };
    window.addEventListener(TIMETABLE_CACHE_EVENT, handleCacheEvent);
    window.addEventListener("storage", handleStorage);
    window.addEventListener("online", handleOnline);
    return () => {
      window.removeEventListener(TIMETABLE_CACHE_EVENT, handleCacheEvent);
      window.removeEventListener("storage", handleStorage);
      window.removeEventListener("online", handleOnline);
    };
  }, [currentUserId, applyEntries, refreshTimetableOnly]);

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);

  useRealtime((event) => {
    if (event.event === "grades") {
      void refreshGrades();
      return;
    }
    if (event.event === "timetable") {
      void refreshTimetableOnly();
      return;
    }
    if (
      event.event === "reconnected" ||
      event.event === "tasks" ||
      event.event === "courses" ||
      event.event === "classes" ||
      event.event === "class_events" ||
      event.event === "important_dates"
    ) {
      load(true).catch(() => undefined);
    }
  });

  const courseById = useMemo(() => {
    const map = new Map<string, Course>();
    for (const course of courses) map.set(course.id, course);
    return map;
  }, [courses]);

  const exams = useMemo(() => grades.filter((grade) => grade.is_exam), [grades]);

  // Filtrado coherente entre calendario, agenda lateral y resumen semanal.
  const filteredTasks = useMemo(() => {
    if (filters.source === "classes") return [];
    if (!filters.courseId) return tasks;
    return tasks.filter((task) => task.course_id === filters.courseId);
  }, [tasks, filters.source, filters.courseId]);

  const filteredExams = useMemo(() => {
    if (filters.source === "classes") return [];
    if (!filters.courseId) return exams;
    return exams.filter((exam) => exam.course_id === filters.courseId);
  }, [exams, filters.source, filters.courseId]);

  const filteredImportantDates = useMemo(() => {
    if (filters.source === "classes" || filters.courseId) return [];
    return importantDates;
  }, [importantDates, filters.source, filters.courseId]);

  const filteredEvents = useMemo(() => {
    if (filters.source === "personal" || filters.courseId) return [];
    return events;
  }, [events, filters.source, filters.courseId]);

  const visibleEntries = useMemo(
    () => (currentUserId && loadedTimetableOwnerId === currentUserId ? entries : []),
    [currentUserId, loadedTimetableOwnerId, entries],
  );

  const filteredEntries = useMemo(() => {
    if (filters.source === "classes") return [];
    if (!filters.courseId) return visibleEntries;
    return visibleEntries.filter((entry) => entry.course_id === filters.courseId);
  }, [visibleEntries, filters.source, filters.courseId]);

  const tasksByDay = useMemo(() => {
    const map = new Map<string, Task[]>();
    for (const task of filteredTasks) {
      const key = dayKey(task.due_at);
      if (!key) continue;
      const bucket = map.get(key) ?? [];
      bucket.push(task);
      map.set(key, bucket);
    }
    return map;
  }, [filteredTasks]);

  const eventsByDay = useMemo(() => {
    const map = new Map<string, EnrichedClassEvent[]>();
    for (const event of filteredEvents) {
      const key = dayKey(event.start_at);
      if (!key) continue;
      const bucket = map.get(key) ?? [];
      bucket.push(event);
      map.set(key, bucket);
    }
    return map;
  }, [filteredEvents]);

  const examsByDay = useMemo(() => {
    const map = new Map<string, Grade[]>();
    for (const exam of filteredExams) {
      const key = examDateKey(exam);
      if (!key) continue;
      const bucket = map.get(key) ?? [];
      bucket.push(exam);
      map.set(key, bucket);
    }
    return map;
  }, [filteredExams]);

  // Exámenes que aún no han pasado, del más cercano al más lejano.
  const upcomingExams = useMemo(
    () =>
      sortExams(filteredExams)
        .filter((exam) => {
          const key = examDateKey(exam);
          return Boolean(key) && (key as string) >= todayKey;
        })
        .slice(0, 6),
    [filteredExams, todayKey],
  );

  const importantByDay = useMemo(() => {
    const map = new Map<string, ImportantDate[]>();
    for (const event of filteredImportantDates) {
      const key = event.date.slice(0, 10);
      const bucket = map.get(key) ?? [];
      bucket.push(event);
      map.set(key, bucket);
    }
    return map;
  }, [filteredImportantDates]);

  const selectedDate = parseKey(selectedDay) ?? today;
  const selectedWeekday = weekdayIndex(selectedDate);
  const isWeekend = selectedWeekday >= 5;
  const isToday = selectedDay === todayKey;

  const weekStart = useMemo(() => {
    const base = parseKey(selectedDay) ?? today;
    const start = new Date(base.getFullYear(), base.getMonth(), base.getDate());
    start.setDate(start.getDate() - weekdayIndex(base));
    return start;
  }, [selectedDay, today]);

  const weekDays = useMemo(
    () =>
      Array.from({ length: 7 }, (_, position) => {
        const date = new Date(weekStart);
        date.setDate(weekStart.getDate() + position);
        return {
          date,
          key: keyOf(date.getFullYear(), date.getMonth(), date.getDate()),
          weekday: position,
        };
      }),
    [weekStart],
  );

  const visibleWeekDays = useMemo(
    () => (filters.hideWeekends ? weekDays.slice(0, 5) : weekDays),
    [weekDays, filters.hideWeekends],
  );

  const weekLabel = useMemo(() => {
    const first = visibleWeekDays[0]?.date;
    const last = visibleWeekDays[visibleWeekDays.length - 1]?.date;
    if (!first || !last) return "";
    const format = (date: Date, withMonth: boolean) =>
      new Intl.DateTimeFormat("es-ES", {
        day: "numeric",
        ...(withMonth ? { month: "short" } : {}),
      }).format(date);
    return `${format(first, first.getMonth() !== last.getMonth())} – ${format(last, true)} ${last.getFullYear()}`;
  }, [visibleWeekDays]);

  const visibleWeekKeys = useMemo(
    () => new Set(visibleWeekDays.map((day) => day.key)),
    [visibleWeekDays],
  );

  const weekExamCount = useMemo(() => {
    const personal = filteredExams.filter((exam) => {
      const key = examDateKey(exam);
      return key ? visibleWeekKeys.has(key) : false;
    }).length;
    const classExams = filteredEvents.filter((event) => {
      if (!event.is_exam) return false;
      const key = dayKey(event.start_at);
      return key ? visibleWeekKeys.has(key) : false;
    }).length;
    return personal + classExams;
  }, [filteredExams, filteredEvents, visibleWeekKeys]);

  const weekTasks = useMemo(
    () =>
      filteredTasks.filter((task) => {
        const key = dayKey(task.due_at);
        return key ? visibleWeekKeys.has(key) : false;
      }),
    [filteredTasks, visibleWeekKeys],
  );

  const weekEstimatedMinutes = useMemo(
    () =>
      weekTasks.reduce(
        (total, task) => total + (task.estimated_minutes > 0 ? task.estimated_minutes : 0),
        0,
      ),
    [weekTasks],
  );

  const weekOtherEventsCount = useMemo(() => {
    const important = filteredImportantDates.filter((event) =>
      visibleWeekKeys.has(event.date.slice(0, 10)),
    ).length;
    const classNonExam = filteredEvents.filter((event) => {
      if (event.is_exam) return false;
      const key = dayKey(event.start_at);
      return key ? visibleWeekKeys.has(key) : false;
    }).length;
    return important + classNonExam;
  }, [filteredImportantDates, filteredEvents, visibleWeekKeys]);

  const selectedClasses = useMemo(
    () =>
      filteredEntries
        .filter((entry) => entry.day_of_week === selectedWeekday)
        .sort((a, b) => timeToMinutes(a.start_time) - timeToMinutes(b.start_time)),
    [filteredEntries, selectedWeekday],
  );

  const selectedTasks = useMemo(() => {
    const list = tasksByDay.get(selectedDay) ?? [];
    return [...list].sort((a, b) => {
      const aDue = a.due_at ? new Date(a.due_at).getTime() : Number.POSITIVE_INFINITY;
      const bDue = b.due_at ? new Date(b.due_at).getTime() : Number.POSITIVE_INFINITY;
      return aDue - bDue;
    });
  }, [selectedDay, tasksByDay]);

  const selectedEvents = useMemo(() => {
    const list = eventsByDay.get(selectedDay) ?? [];
    return [...list].sort(
      (a, b) => new Date(a.start_at).getTime() - new Date(b.start_at).getTime(),
    );
  }, [eventsByDay, selectedDay]);

  const selectedExams = useMemo(
    () => sortExams(examsByDay.get(selectedDay) ?? []),
    [examsByDay, selectedDay],
  );

  const selectedImportantDates = useMemo(
    () => importantByDay.get(selectedDay) ?? [],
    [importantByDay, selectedDay],
  );

  const pendingSelected = selectedTasks.length;

  const monthCells = useMemo<MonthCellData[]>(() => {
    const year = cursor.getFullYear();
    const month = cursor.getMonth();
    const first = new Date(year, month, 1);
    const lead = (first.getDay() + 6) % 7;
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const total = Math.ceil((lead + daysInMonth) / 7) * 7;
    const cells: MonthCellData[] = [];
    for (let index = 0; index < total; index += 1) {
      const offsetDay = index - lead + 1;
      const date = new Date(year, month, offsetDay);
      const inCurrentMonth = date.getMonth() === month && date.getFullYear() === year;
      cells.push({
        day: date.getDate(),
        key: keyOf(date.getFullYear(), date.getMonth(), date.getDate()),
        inCurrentMonth,
      });
    }
    return cells;
  }, [cursor]);

  const monthPending = useMemo(() => {
    const prefix = `${cursor.getFullYear()}-${pad(cursor.getMonth() + 1)}`;
    return filteredTasks.filter(
      (task) => task.due_at && dayKey(task.due_at)?.startsWith(prefix),
    ).length;
  }, [cursor, filteredTasks]);

  const monthExamCount = useMemo(() => {
    const prefix = `${cursor.getFullYear()}-${pad(cursor.getMonth() + 1)}`;
    const personal = filteredExams.filter((exam) => examDateKey(exam)?.startsWith(prefix)).length;
    const classExams = filteredEvents.filter(
      (event) => event.is_exam && dayKey(event.start_at)?.startsWith(prefix),
    ).length;
    return personal + classExams;
  }, [cursor, filteredExams, filteredEvents]);

  const monthPendingExamCount = useMemo(() => {
    const prefix = `${cursor.getFullYear()}-${pad(cursor.getMonth() + 1)}`;
    return filteredExams.filter((exam) => {
      const key = examDateKey(exam);
      return exam.score === null && key?.startsWith(prefix) && key < todayKey;
    }).length;
  }, [cursor, filteredExams, todayKey]);

  const monthImportantCount = useMemo(() => {
    const prefix = `${cursor.getFullYear()}-${pad(cursor.getMonth() + 1)}`;
    const important = filteredImportantDates.filter((event) =>
      event.date.startsWith(prefix),
    ).length;
    const classNonExam = filteredEvents.filter(
      (event) => !event.is_exam && dayKey(event.start_at)?.startsWith(prefix),
    ).length;
    return important + classNonExam;
  }, [cursor, filteredImportantDates, filteredEvents]);

  function selectDay(key: string) {
    setSelectedDay(key);
    setQuickDate(key);
    setConfirmDeleteId(null);
    setSelectedClassId(null);
    setConfirmDeleteClassId(null);
    const date = parseKey(key);
    if (date) setClassDay(weekdayIndex(date));
  }

  function openDayFromMonth(key: string) {
    selectDay(key);
    changeViewMode("day");
  }

  function changeMonth(delta: number) {
    const next = new Date(cursor.getFullYear(), cursor.getMonth() + delta, 1);
    setCursor(next);
    const nextKey = keyOf(next.getFullYear(), next.getMonth(), 1);
    const current = parseKey(selectedDay);
    if (
      !current ||
      current.getFullYear() !== next.getFullYear() ||
      current.getMonth() !== next.getMonth()
    ) {
      setSelectedDay(nextKey);
      setQuickDate(nextKey);
      setClassDay(weekdayIndex(next));
    }
    setConfirmDeleteId(null);
    setSelectedClassId(null);
    setConfirmDeleteClassId(null);
  }

  function changePeriod(delta: number) {
    if (viewMode === "month") {
      changeMonth(delta);
      return;
    }
    const base = parseKey(selectedDay) ?? today;
    const next = new Date(base.getFullYear(), base.getMonth(), base.getDate());
    next.setDate(next.getDate() + delta * (viewMode === "week" ? 7 : 1));
    selectDay(keyOf(next.getFullYear(), next.getMonth(), next.getDate()));
    setCursor(new Date(next.getFullYear(), next.getMonth(), 1));
  }

  function goToday() {
    setCursor(new Date(now.getFullYear(), now.getMonth(), 1));
    setSelectedDay(todayKey);
    setQuickDate(todayKey);
    setClassDay(weekdayIndex(now));
    setConfirmDeleteId(null);
    setSelectedClassId(null);
    setConfirmDeleteClassId(null);
  }

  function toggleQuickAdd(trigger?: HTMLButtonElement | null) {
    if (trigger) quickAddTriggerRef.current = trigger;
    setQuickError(null);
    setQuickAddOpen((current) => !current);
  }

  const openDetail = useCallback((item: PlannerDetailItem, trigger?: HTMLElement | null) => {
    if (trigger) detailTriggerRef.current = trigger;
    setDetailItem(item);
  }, []);

  async function addQuickEvent(event: React.FormEvent) {
    event.preventDefault();
    if (!quickTitle.trim() || quickBusy || !currentUserId) return;
    const date = parseKey(quickDate);
    if (!date || keyOf(date.getFullYear(), date.getMonth(), date.getDate()) !== quickDate) {
      setQuickError("Elige una fecha válida para el evento.");
      return;
    }

    setQuickBusy(true);
    setQuickError(null);
    setNotice(null);
    try {
      const title = quickTitle.trim();
      const notes = quickNotes.trim() || null;

      if (quickType === "exam") {
        const created = await api.createGrade({
          title,
          course_id: quickCourseId || null,
          graded_at: quickDate,
          notes,
          is_exam: true,
          score: null,
          max_score: 10,
        });
        if (activeUserIdRef.current !== currentUserId) return;
        setGrades((current) =>
          current.some((grade) => grade.id === created.id) ? current : [...current, created],
        );
        notifyGradeChange();
      } else if (quickType === "task") {
        const created = await api.createTask({
          title,
          description: notes ?? undefined,
          due_at: taskDueAt(quickDate, quickTime),
          estimated_minutes: Number(quickMinutes),
          priority: quickPriority || undefined,
          course_id: quickCourseId || undefined,
        });
        if (activeUserIdRef.current !== currentUserId) return;
        includeCreatedTask(created);
        setQuickMinutes("60");
        setQuickPriority("");
      } else {
        const created = await api.createImportantDate({
          title,
          date: quickDate,
          notes,
        });
        if (activeUserIdRef.current !== currentUserId) return;
        setImportantDates((current) =>
          current.some((item) => item.id === created.id)
            ? current
            : [...current, created].sort((a, b) => a.date.localeCompare(b.date)),
        );
      }

      setCursor(new Date(date.getFullYear(), date.getMonth(), 1));
      setSelectedDay(quickDate);
      setQuickTitle("");
      setQuickNotes("");
      setQuickAddOpen(false);
      setNotice({
        tone: "success",
        text:
          quickType === "exam"
            ? `Examen añadido al ${longDate(quickDate).toLowerCase()} (sin nota todavía).`
            : quickType === "task"
              ? `Tarea añadida al ${longDate(quickDate).toLowerCase()}.`
              : `Fecha importante guardada para el ${longDate(quickDate).toLowerCase()}.`,
      });
    } catch (error) {
      if (activeUserIdRef.current === currentUserId) setQuickError(errorMessage(error));
    } finally {
      setQuickBusy(false);
    }
  }

  async function removeImportantDate(id: string) {
    if (deletingImportantId) return;
    setDeletingImportantId(id);
    setNotice(null);
    try {
      await api.deleteImportantDate(id);
      setImportantDates((current) => current.filter((event) => event.id !== id));
      setNotice({ tone: "success", text: "Fecha importante eliminada." });
    } catch (error) {
      setNotice({ tone: "error", text: errorMessage(error) });
    } finally {
      setDeletingImportantId(null);
    }
  }

  async function updateImportantDate(
    id: string,
    payload: { title?: string; date?: string; notes?: string | null },
  ) {
    if (updatingImportantId) return;
    setUpdatingImportantId(id);
    setNotice(null);
    try {
      const updated = await api.updateImportantDate(id, payload);
      setImportantDates((current) =>
        current
          .map((event) => (event.id === id ? updated : event))
          .sort((a, b) => a.date.localeCompare(b.date)),
      );
      setDetailItem((current) =>
        current?.kind === "important" && current.event.id === id
          ? { kind: "important", event: updated }
          : current,
      );
      if (payload.date) {
        const nextDay = updated.date.slice(0, 10);
        setSelectedDay(nextDay);
        const parsed = parseKey(nextDay);
        if (parsed) {
          setCursor(new Date(parsed.getFullYear(), parsed.getMonth(), 1));
        }
      }
      setNotice({ tone: "success", text: "Fecha importante actualizada." });
    } finally {
      setUpdatingImportantId(null);
    }
  }

  async function addTask(event: React.FormEvent) {
    event.preventDefault();
    if (!taskTitle.trim() || addingTask) return;
    setAddingTask(true);
    setNotice(null);
    try {
      const created = await api.createTask({
        title: taskTitle.trim(),
        due_at: taskDueAt(selectedDay, taskTime),
        estimated_minutes: Math.max(5, Number(taskMinutes) || 60),
        course_id: taskCourseId || undefined,
      });
      if (activeUserIdRef.current !== currentUserId) return;
      includeCreatedTask(created);
      setTaskTitle("");
      setTaskCourseId("");
      setTaskMinutes(60);
      setTaskTime("23:59");
      setShowTaskForm(false);
      setNotice({
        tone: "success",
        text: `Tarea añadida al ${longDate(selectedDay).toLowerCase()}.`,
      });
    } catch (error) {
      setNotice({ tone: "error", text: errorMessage(error) });
    } finally {
      setAddingTask(false);
    }
  }

  async function completeTask(id: string) {
    if (busyTaskId) return;
    setBusyTaskId(id);
    setNotice(null);
    try {
      await completeManagedTask(id);
    } catch (error) {
      setNotice({ tone: "error", text: errorMessage(error) });
    } finally {
      setBusyTaskId(null);
    }
  }

  async function removeTask(id: string) {
    if (busyTaskId) return;
    setBusyTaskId(id);
    setNotice(null);
    setConfirmDeleteId(null);
    try {
      await deleteManagedTask(id);
      setNotice({ tone: "success", text: "Tarea quitada del planificador." });
    } catch (error) {
      setNotice({ tone: "error", text: errorMessage(error) });
    } finally {
      setBusyTaskId(null);
    }
  }

  function openCreateExam() {
    setExamDialog({ mode: "create", exam: null });
    setNotice(null);
  }

  function openExamDialog(mode: ExamDialogMode, exam: Grade) {
    setExamDialog({ mode, exam });
    setNotice(null);
  }

  function handleExamSaved(saved: Grade, message: string) {
    setGrades((current) => {
      const exists = current.some((grade) => grade.id === saved.id);
      return exists
        ? current.map((grade) => (grade.id === saved.id ? saved : grade))
        : [...current, saved];
    });
    setExamDialog(null);
    setNotice({ tone: "success", text: message });
  }

  function handleExamDeleted(id: string) {
    setGrades((current) => current.filter((grade) => grade.id !== id));
    setNotice({ tone: "success", text: "Examen eliminado del calendario y de la media." });
  }

  async function removeExam(exam: Grade) {
    if (deletingExamId) return;
    setDeletingExamId(exam.id);
    setNotice(null);
    try {
      await api.deleteGrade(exam.id);
      setGrades((current) => current.filter((grade) => grade.id !== exam.id));
      notifyGradeChange();
      setNotice({ tone: "success", text: "Examen eliminado del calendario y de la media." });
    } catch (error) {
      setNotice({ tone: "error", text: errorMessage(error) });
    } finally {
      setDeletingExamId(null);
    }
  }

  function clearClassForm() {
    setEditingClassId(null);
    editingBaselineUpdatedAtRef.current = null;
    setClassCourseId("");
    setClassTitle("");
    setClassLocation("");
    setClassStart("08:15");
    setClassEnd("09:15");
    const date = parseKey(selectedDay) ?? today;
    setClassDay(weekdayIndex(date));
  }

  function startAddClass() {
    clearClassForm();
    setSelectedClassId(null);
    setConfirmDeleteClassId(null);
    setActiveSection("timetable");
    setNotice(null);
    setFocusClassForm((value) => value + 1);
  }

  function startEditClass(entry: TimetableEntry) {
    const course = entry.course_id ? courseById.get(entry.course_id) : undefined;
    setEditingClassId(entry.id);
    editingBaselineUpdatedAtRef.current = entry.updated_at ?? null;
    setSelectedClassId(entry.id);
    setConfirmDeleteClassId(null);
    setClassCourseId(entry.course_id ?? "");
    setClassTitle(entry.title && entry.title !== course?.name ? entry.title : "");
    setClassDay(entry.day_of_week);
    setClassStart(entry.start_time.slice(0, 5));
    setClassEnd(entry.end_time.slice(0, 5));
    setClassLocation(entry.location ?? "");
    setActiveSection("timetable");
    setNotice({
      tone: "info",
      text: `Editando ${subjectName(entry, course)}. Los cambios se guardan en tu cuenta.`,
    });
    setFocusClassForm((value) => value + 1);
  }

  function cancelEditClass() {
    clearClassForm();
    setSelectedClassId(null);
    setNotice(null);
  }

  async function saveClass(event: React.FormEvent) {
    event.preventDefault();
    if (savingClass) return;
    const requestUserId = activeUserIdRef.current;
    if (!requestUserId) return;

    if (timeToMinutes(classStart) >= timeToMinutes(classEnd)) {
      setNotice({ tone: "error", text: "La hora de inicio debe ser anterior a la de fin." });
      return;
    }
    if (!classCourseId && !classTitle.trim()) {
      setNotice({
        tone: "error",
        text: "Indica una asignatura o una etiqueta para la clase.",
      });
      return;
    }
    if (isOffline()) {
      setNotice({
        tone: "error",
        text: "Sin conexión a internet. No se pueden guardar cambios en el horario; se conservan los datos del formulario.",
      });
      return;
    }

    const course = classCourseId ? courseById.get(classCourseId) : undefined;
    const base = {
      course_id: classCourseId || null,
      title: classTitle.trim() || course?.name?.trim() || null,
      day_of_week: classDay,
      start_time: classStart,
      end_time: classEnd,
      location: classLocation.trim() || null,
    };

    setSavingClass(true);
    setNotice(null);

    if (editingClassId) {
      const targetId = editingClassId;
      try {
        const saved = await api.updateTimetableEntry(targetId, {
          ...base,
          expected_updated_at: editingBaselineUpdatedAtRef.current,
        });
        if (activeUserIdRef.current !== requestUserId) return;
        const next = entriesRef.current.some((entry) => entry.id === targetId)
          ? entriesRef.current.map((entry) => (entry.id === targetId ? saved : entry))
          : [...entriesRef.current, saved];
        applyEntries(hydrateTimetableCourses(next, coursesRef.current), {
          ownerId: requestUserId,
          persistCache: true,
        });
        setSelectedClassId(saved.id);
        clearClassForm();
        setNotice({ tone: "success", text: "Asignatura actualizada y sincronizada." });
      } catch (error) {
        if (activeUserIdRef.current !== requestUserId) return;
        if (error instanceof ApiError && error.status === 409) {
          const fresh = await refreshTimetableOnly();
          if (activeUserIdRef.current !== requestUserId) return;
          const latest = fresh?.find((entry) => entry.id === targetId);
          if (latest) {
            editingBaselineUpdatedAtRef.current = latest.updated_at ?? null;
          } else {
            setEditingClassId(null);
            editingBaselineUpdatedAtRef.current = null;
          }
          setNotice({
            tone: "error",
            text: "Esta clase cambió en otro dispositivo. Se ha actualizado el horario; revisa los cambios y vuelve a guardar si deseas aplicarlos.",
          });
        } else if (error instanceof ApiError && error.status === 404) {
          await refreshTimetableOnly();
          if (activeUserIdRef.current !== requestUserId) return;
          setEditingClassId(null);
          editingBaselineUpdatedAtRef.current = null;
          setNotice({
            tone: "error",
            text: "Esta clase fue eliminada en otro dispositivo. Se ha actualizado el horario y se conservan los datos del formulario.",
          });
        } else {
          setNotice({ tone: "error", text: errorMessage(error) });
        }
      } finally {
        if (activeUserIdRef.current === requestUserId) setSavingClass(false);
      }
      return;
    }

    try {
      const saved = await api.createTimetableEntry(base);
      if (activeUserIdRef.current !== requestUserId) return;
      if (!saved || typeof saved.id !== "string" || saved.id.length === 0) {
        throw new Error("El servidor no devolvió la clase creada.");
      }
      applyEntries(
        hydrateTimetableCourses([...entriesRef.current, saved], coursesRef.current),
        { ownerId: requestUserId, persistCache: true },
      );
      setSelectedClassId(saved.id);
      clearClassForm();
      setNotice({ tone: "success", text: "Asignatura añadida y sincronizada." });
    } catch (error) {
      if (activeUserIdRef.current !== requestUserId) return;
      setNotice({ tone: "error", text: errorMessage(error) });
    } finally {
      if (activeUserIdRef.current === requestUserId) setSavingClass(false);
    }
  }

  async function removeClass(id: string) {
    const requestUserId = activeUserIdRef.current;
    if (!requestUserId) return;
    const entry = entriesRef.current.find((item) => item.id === id);
    if (!entry) return;

    if (isOffline()) {
      setNotice({
        tone: "error",
        text: "Sin conexión a internet. No se puede eliminar la asignatura del horario.",
      });
      return;
    }

    setDeletingClassId(id);
    setNotice(null);

    try {
      await api.deleteTimetableEntry(id, entry.updated_at ?? null);
      if (activeUserIdRef.current !== requestUserId) return;
      applyEntries(
        entriesRef.current.filter((item) => item.id !== id),
        { ownerId: requestUserId, persistCache: true },
      );
      if (selectedClassId === id) setSelectedClassId(null);
      if (editingClassId === id) clearClassForm();
      setConfirmDeleteClassId(null);
      setNotice({ tone: "success", text: "Asignatura eliminada y sincronizada." });
    } catch (error) {
      if (activeUserIdRef.current !== requestUserId) return;
      if (error instanceof ApiError && error.status === 409) {
        await refreshTimetableOnly();
        if (activeUserIdRef.current !== requestUserId) return;
        setNotice({
          tone: "error",
          text: "Esta clase cambió en otro dispositivo. Se ha actualizado el horario; vuelve a confirmar si deseas eliminarla.",
        });
      } else if (error instanceof ApiError && error.status === 404) {
        await refreshTimetableOnly();
        if (activeUserIdRef.current !== requestUserId) return;
        if (selectedClassId === id) setSelectedClassId(null);
        if (editingClassId === id) clearClassForm();
        setNotice({
          tone: "info",
          text: "La asignatura ya había sido eliminada en otro dispositivo.",
        });
      } else {
        setNotice({ tone: "error", text: errorMessage(error) });
      }
    } finally {
      if (activeUserIdRef.current === requestUserId) {
        setDeletingClassId((current) => (current === id ? null : current));
      }
    }
  }

  async function importSchedule() {
    const requestUserId = activeUserIdRef.current;
    if (!requestUserId) return;
    if (!importFile) {
      setNotice({ tone: "error", text: "Selecciona un archivo con el texto de tu horario." });
      return;
    }
    if (isOffline()) {
      setNotice({
        tone: "error",
        text: "Sin conexión a internet. No se puede importar el horario; se conserva el archivo seleccionado.",
      });
      return;
    }

    setImporting(true);
    setNotice(null);
    const expectedEntries = replace ? buildTimetableSnapshots(entriesRef.current) : undefined;
    try {
      const document = await api.uploadFile(importFile);
      if (activeUserIdRef.current !== requestUserId) return;
      const result = await api.importTimetable(document.id, replace, expectedEntries);
      if (activeUserIdRef.current !== requestUserId) return;

      let imported: TimetableEntry[] | null = null;
      try {
        imported = await api.timetable();
      } catch {
        imported = replace ? result.entries : null;
      }
      if (activeUserIdRef.current !== requestUserId) return;
      if (imported) {
        applyEntries(hydrateTimetableCourses(imported, coursesRef.current), {
          ownerId: requestUserId,
          persistCache: true,
        });
      }

      setNotice({
        tone: "success",
        text: result.created === 1
          ? "1 clase importada y sincronizada con tu cuenta."
          : `${result.created} clases importadas y sincronizadas con tu cuenta.`,
      });
      setImportFile(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
    } catch (error) {
      if (activeUserIdRef.current !== requestUserId) return;
      if (error instanceof ApiError && error.status === 409) {
        await refreshTimetableOnly();
        if (activeUserIdRef.current !== requestUserId) return;
        setNotice({
          tone: "error",
          text: "El horario cambió en otro dispositivo. Se ha actualizado tu vista; vuelve a pulsar Importar si deseas reemplazarlo.",
        });
      } else {
        setNotice({ tone: "error", text: errorMessage(error) });
      }
    } finally {
      if (activeUserIdRef.current === requestUserId) setImporting(false);
    }
  }

  async function restoreOfficialTimetable() {
    const requestUserId = activeUserIdRef.current;
    if (!requestUserId || restoringOfficial) return;
    if (isOffline()) {
      setNotice({
        tone: "error",
        text: "Sin conexión a internet. No se puede restaurar el horario oficial.",
      });
      return;
    }
    if (
      !window.confirm(
        "¿Restaurar el horario oficial de 1.º SMR? Esto reemplazará tu horario actual en tu cuenta.",
      )
    ) {
      return;
    }

    setRestoringOfficial(true);
    setNotice(null);
    const expectedEntries = buildTimetableSnapshots(entriesRef.current);
    try {
      const restored = await api.replaceTimetable(
        buildOfficialTimetableInputs(coursesRef.current),
        expectedEntries,
      );
      if (activeUserIdRef.current !== requestUserId) return;
      applyEntries(hydrateTimetableCourses(restored, coursesRef.current), {
        ownerId: requestUserId,
        persistCache: true,
      });
      clearClassForm();
      setSelectedClassId(null);
      setConfirmDeleteClassId(null);
      setNotice({ tone: "success", text: "Horario oficial restaurado y sincronizado." });
    } catch (error) {
      if (activeUserIdRef.current !== requestUserId) return;
      if (error instanceof ApiError && error.status === 409) {
        await refreshTimetableOnly();
        if (activeUserIdRef.current !== requestUserId) return;
        setNotice({
          tone: "error",
          text: "El horario cambió en otro dispositivo. Se ha actualizado tu vista; vuelve a pulsar Restaurar horario oficial si deseas reemplazarlo.",
        });
      } else {
        setNotice({ tone: "error", text: errorMessage(error) });
      }
    } finally {
      if (activeUserIdRef.current === requestUserId) setRestoringOfficial(false);
    }
  }

  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const monthLabel = formatMonthYearEs(cursor);
  const activeFilterCount = countActiveFilters(filters);
  const selectedDayItemCount =
    selectedExams.length + selectedTasks.length + selectedImportantDates.length + selectedEvents.length;
  const courseFilterOptions = useMemo(
    () => [
      { value: "", label: "Todas las asignaturas" },
      ...courses.map((course) => ({
        value: course.id,
        label: course.name,
        dotColor: course.color || undefined,
      })),
    ],
    [courses],
  );

  return (
    <div
      data-planner-section={activeSection}
      data-planner-view={viewMode}
      data-planner-density={density}
      className="relative w-full px-4 pb-12 pt-2 sm:px-6 md:pb-16 lg:px-8"
    >
      <PlannerHeader
        activeSection={activeSection}
        onSectionChange={setActiveSection}
        todayLabel={longDate(todayKey)}
        density={density}
        allowNavMotion={allowNavMotion}
        navDuration={navDuration}
        monthPendingExamCount={monthPendingExamCount}
        quickAddOpen={quickAddOpen}
        toggleQuickAdd={toggleQuickAdd}
        notice={notice}
        setNotice={setNotice}
      />

      <div className="mt-5">
        {activeSection === "calendar" ? (
          <div
            id="planner-panel-calendar"
            role="tabpanel"
            aria-labelledby="planner-tab-calendar"
            className={cn(
              "grid min-w-0 items-start gap-5",
              agendaOpen ? "xl:grid-cols-[minmax(0,1fr)_340px]" : "grid-cols-1",
            )}
          >
            <div className="min-w-0 space-y-4">
              <section id="planner-calendar" className="min-w-0 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex min-w-0 flex-wrap items-center gap-2.5 sm:gap-3">
                    <div className="inline-flex items-center divide-x divide-[var(--ws-border)] overflow-hidden rounded-[7px] border border-[var(--ws-border)]">
                      <Button
                        variant="ghost"
                        size="icon"
                        data-touch-compact=""
                        className="h-8 w-8 rounded-none border-0 bg-transparent text-[#787774] hover:bg-black/[0.04] hover:text-[#1f1f1d] dark:text-[#8f8e8a] dark:hover:bg-white/[0.06] dark:hover:text-[#eeeeec]"
                        onClick={() => changePeriod(-1)}
                        aria-label="Periodo anterior"
                      >
                        <ChevronLeft className="h-4 w-4" strokeWidth={1.75} />
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        data-touch-compact=""
                        onClick={goToday}
                        className="h-8 rounded-none border-0 bg-transparent px-3 text-[12px] font-medium text-[#1f1f1d] hover:bg-black/[0.04] dark:text-[#eeeeec] dark:hover:bg-white/[0.06]"
                      >
                        Hoy
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        data-touch-compact=""
                        className="h-8 w-8 rounded-none border-0 bg-transparent text-[#787774] hover:bg-black/[0.04] hover:text-[#1f1f1d] dark:text-[#8f8e8a] dark:hover:bg-white/[0.06] dark:hover:text-[#eeeeec]"
                        onClick={() => changePeriod(1)}
                        aria-label="Periodo siguiente"
                      >
                        <ChevronRight className="h-4 w-4" strokeWidth={1.75} />
                      </Button>
                    </div>
                    <div className="order-2 w-full min-w-0 sm:order-none sm:w-auto">
                      <h2 className="truncate text-[18px] font-semibold tracking-[-0.02em] text-[#1f1f1d] dark:text-[#eeeeec] sm:text-[20px]">
                        {viewMode === "month"
                          ? monthLabel
                          : viewMode === "week"
                            ? weekLabel
                            : longDate(selectedDay)}
                      </h2>
                      {density === "detailed" && (
                        <p className="mt-0.5 text-[12px] tabular-nums text-[#787774] dark:text-[#8f8e8a]">
                          {viewMode === "month"
                            ? `${monthExamCount} ${monthExamCount === 1 ? "examen" : "exámenes"} · ${monthPending} ${monthPending === 1 ? "tarea" : "tareas"} · ${monthImportantCount} ${monthImportantCount === 1 ? "otro hito" : "otros hitos"}`
                            : viewMode === "week"
                              ? `${filters.hideWeekends ? "Lunes a viernes" : "Lunes a domingo"} · ${monthPending} ${monthPending === 1 ? "tarea pendiente" : "tareas pendientes"} en ${monthLabel}`
                              : `${selectedClasses.length} clase${selectedClasses.length === 1 ? "" : "s"} · ${selectedExams.length} ${selectedExams.length === 1 ? "examen" : "exámenes"} · ${selectedTasks.length} tarea${selectedTasks.length === 1 ? "" : "s"} · ${monthPending} ${monthPending === 1 ? "tarea pendiente" : "tareas pendientes"} en ${monthLabel}`}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="relative flex w-full flex-wrap items-center gap-2 sm:w-auto">
                    <div
                      role="group"
                      aria-label="Vista del calendario"
                      className="inline-flex rounded-[7px] border border-[var(--ws-border)] bg-black/[0.03] p-0.5 dark:bg-white/[0.04]"
                    >
                      {VIEW_MODES.map((mode) => {
                        const pressed = viewMode === mode.id;
                        return (
                          <button
                            key={mode.id}
                            type="button"
                            data-touch-compact=""
                            onClick={() => changeViewMode(mode.id)}
                            aria-pressed={pressed}
                            className={cn(
                              "relative rounded-[5px] px-2.5 py-1 text-[12px] font-medium transition-colors",
                              pressed
                                ? "text-[#1f1f1d] dark:text-[#eeeeec]"
                                : "text-[#787774] hover:text-[#1f1f1d] dark:text-[#8f8e8a] dark:hover:text-[#eeeeec]",
                            )}
                          >
                            {pressed ? (
                              <motion.span
                                layoutId="planner-view-tab"
                                transition={
                                  allowNavMotion
                                    ? { type: "spring", stiffness: 460, damping: 36, duration: navDuration }
                                    : { duration: 0 }
                                }
                                className="absolute inset-0 rounded-[5px] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.06)] dark:bg-[#2a2a28]"
                                aria-hidden="true"
                              />
                            ) : null}
                            <span className="relative z-10">{mode.label}</span>
                          </button>
                        );
                      })}
                    </div>

                    <div ref={filtersContainerRef} className="sm:relative">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        data-touch-compact=""
                        onClick={() => setFiltersOpen((open) => !open)}
                        aria-expanded={filtersOpen}
                        aria-controls="planner-filters-popover"
                        className={cn(
                          "h-8 rounded-[7px] border-[var(--ws-border)] bg-transparent px-2.5 text-[12px] font-medium text-[#1f1f1d] hover:bg-black/[0.04] dark:text-[#eeeeec] dark:hover:bg-white/[0.06]",
                          activeFilterCount > 0 && "bg-black/[0.05] dark:bg-white/[0.08]",
                        )}
                      >
                        <Filter className="h-3.5 w-3.5 text-[#787774] dark:text-[#8f8e8a]" strokeWidth={1.75} />
                        <span>Filtros</span>
                        {activeFilterCount > 0 && (
                          <span className="rounded-[5px] bg-[#1f1f1d] px-1.5 py-0.2 text-[10px] font-medium tabular-nums text-[#fcfbfa] dark:bg-[#eeeeec] dark:text-[#1f1f1d]">
                            {activeFilterCount}
                          </span>
                        )}
                      </Button>

                      <AnimatePresence>
                        {filtersOpen ? (
                          <motion.div
                            id="planner-filters-popover"
                            role="region"
                            aria-label="Filtros del planificador"
                            initial={allowPanelMotion ? { opacity: 0, y: -4, scale: 0.98 } : false}
                            animate={{ opacity: 1, y: 0, scale: 1 }}
                            exit={allowPanelMotion ? { opacity: 0, y: -4, scale: 0.98 } : { opacity: 0 }}
                            transition={{ duration: allowPanelMotion ? panelDuration * 0.75 : 0 }}
                            className="ws-surface absolute inset-x-0 top-full z-40 mt-2 bg-white/95 p-3.5 shadow-lg sm:inset-x-auto sm:right-0 sm:w-72 dark:bg-[#202020]/95"
                          >
                            <div className="space-y-3">
                              <div className="space-y-1">
                                <label
                                  htmlFor="planner-filter-course"
                                  className="text-[11.5px] font-medium text-[#787774] dark:text-[#8f8e8a]"
                                >
                                  Asignatura
                                </label>
                                <SelectMenu
                                  id="planner-filter-course"
                                  value={filters.courseId}
                                  onValueChange={(value) =>
                                    setFilters((curr) => ({ ...curr, courseId: value }))
                                  }
                                  options={courseFilterOptions}
                                  placeholder="Todas las asignaturas"
                                  className="w-full"
                                  ariaLabel="Filtrar por asignatura"
                                />
                              </div>

                              <div className="space-y-1">
                                <span className="text-[11.5px] font-medium text-[#787774] dark:text-[#8f8e8a]">
                                  Origen de eventos
                                </span>
                                <div
                                  role="group"
                                  aria-label="Origen de eventos"
                                  className="grid grid-cols-3 gap-0.5 rounded-[7px] border border-[var(--ws-border)] bg-black/[0.03] p-0.5 dark:bg-white/[0.04]"
                                >
                                  {SOURCE_OPTIONS.map((option) => (
                                    <button
                                      key={option.id}
                                      type="button"
                                      data-touch-compact=""
                                      aria-pressed={filters.source === option.id}
                                      onClick={() =>
                                        setFilters((curr) => ({ ...curr, source: option.id }))
                                      }
                                      className={cn(
                                        "rounded-[5px] px-2 py-1 text-[11.5px] font-medium transition-colors",
                                        filters.source === option.id
                                          ? "bg-white text-[#1f1f1d] shadow-[0_1px_2px_rgba(0,0,0,0.06)] dark:bg-[#2a2a28] dark:text-[#eeeeec]"
                                          : "text-[#787774] hover:text-[#1f1f1d] dark:text-[#8f8e8a] dark:hover:text-[#eeeeec]",
                                      )}
                                    >
                                      {option.label}
                                    </button>
                                  ))}
                                </div>
                                {filters.source !== "all" && (
                                  <p className="text-[11px] text-[#787774] dark:text-[#8f8e8a]">
                                    {filters.source === "personal"
                                      ? "Solo elementos propios (sin eventos de Aulas)."
                                      : "Solo eventos procedentes de Aulas."}
                                  </p>
                                )}
                              </div>

                              <label className="flex cursor-pointer items-center justify-between gap-2 rounded-[7px] px-1 py-1 text-[12px] text-[#1f1f1d] dark:text-[#eeeeec]">
                                <span>Ocultar fines de semana</span>
                                <input
                                  type="checkbox"
                                  checked={filters.hideWeekends}
                                  onChange={(e) =>
                                    setFilters((curr) => ({
                                      ...curr,
                                      hideWeekends: e.target.checked,
                                    }))
                                  }
                                  className="h-4 w-4 rounded accent-primary"
                                />
                              </label>

                              <label className="flex cursor-pointer items-center justify-between gap-2 rounded-[7px] px-1 py-1 text-[12px] text-[#1f1f1d] dark:text-[#eeeeec]">
                                <span>Mostrar clases del horario</span>
                                <input
                                  type="checkbox"
                                  checked={filters.showClasses}
                                  onChange={(e) =>
                                    setFilters((curr) => ({
                                      ...curr,
                                      showClasses: e.target.checked,
                                    }))
                                  }
                                  className="h-4 w-4 rounded accent-primary"
                                />
                              </label>

                              <div className="border-t border-[var(--ws-border)] pt-2.5">
                                <p className="mb-1.5 text-[11px] font-medium text-muted-foreground">
                                  Leyenda de categorías
                                </p>
                                <div className="grid grid-cols-2 gap-x-2 gap-y-1 text-[11px] text-muted-foreground">
                                  <span className="inline-flex items-center gap-1.5">
                                    <span className="h-2 w-2 rounded-full bg-[#dc2626]" aria-hidden />
                                    Exámenes
                                  </span>
                                  <span className="inline-flex items-center gap-1.5">
                                    <span className="h-2 w-2 rounded-full bg-primary" aria-hidden />
                                    Tareas
                                  </span>
                                  <span className="inline-flex items-center gap-1.5">
                                    <span className="h-2 w-2 rounded-full bg-sky-500" aria-hidden />
                                    Aulas
                                  </span>
                                  <span className="inline-flex items-center gap-1.5">
                                    <span className="h-2 w-2 rounded-full bg-amber-500" aria-hidden />
                                    Otros hitos
                                  </span>
                                </div>
                              </div>

                              {activeFilterCount > 0 && (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  data-touch-compact=""
                                  onClick={() => setFilters(DEFAULT_PLANNER_FILTERS)}
                                  className="h-7 w-full justify-center rounded-[7px] text-[11.5px]"
                                >
                                  <RotateCcw className="h-3 w-3" />
                                  Limpiar filtros
                                </Button>
                              )}
                            </div>
                          </motion.div>
                        ) : null}
                      </AnimatePresence>
                    </div>

                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      data-touch-compact=""
                      ref={agendaTriggerRef}
                      onClick={agendaOpen ? closeAgenda : () => setAgendaOpen(true)}
                      aria-label="Agenda"
                      aria-expanded={agendaOpen}
                      aria-pressed={agendaOpen}
                      aria-controls="planner-agenda-drawer"
                      className={cn(
                        "h-8 rounded-[7px] border-[var(--ws-border)] bg-transparent px-2.5 text-[12px] font-medium text-[#1f1f1d] hover:bg-black/[0.04] dark:text-[#eeeeec] dark:hover:bg-white/[0.06]",
                        agendaOpen && "bg-black/[0.06] dark:bg-white/[0.1]",
                      )}
                    >
                      <PanelRight className="h-3.5 w-3.5 text-[#787774] dark:text-[#8f8e8a]" strokeWidth={1.75} />
                      <span>Agenda</span>
                      {selectedDayItemCount > 0 ? (
                        <span aria-hidden className="rounded-[5px] bg-black/[0.06] px-1.5 py-0.2 text-[10.5px] font-medium tabular-nums text-foreground dark:bg-white/[0.1]">
                          {selectedDayItemCount}
                        </span>
                      ) : null}
                    </Button>
                  </div>
                </div>

                <AnimatePresence mode="wait" initial={false}>
                  <motion.div
                    key={viewMode}
                    initial={allowPanelMotion ? { opacity: 0, y: 4 } : false}
                    animate={{ opacity: 1, y: 0 }}
                    exit={allowPanelMotion ? { opacity: 0, y: -4 } : { opacity: 0 }}
                    transition={{ duration: allowPanelMotion ? panelDuration * 0.75 : 0 }}
                  >
                    {viewMode === "month" ? (
                      <PlannerMonthView
                        monthCells={monthCells}
                        tasksByDay={tasksByDay}
                        eventsByDay={eventsByDay}
                        examsByDay={examsByDay}
                        importantByDay={importantByDay}
                        entries={filteredEntries}
                        showClasses={filters.showClasses}
                        hideWeekends={filters.hideWeekends}
                        density={density}
                        courseById={courseById}
                        cursor={cursor}
                        selectedDay={selectedDay}
                        todayKey={todayKey}
                        selectDay={selectDay}
                        onOpenDay={openDayFromMonth}
                        onOpenExam={openExamDialog}
                        onOpenDetail={openDetail}
                      />
                    ) : viewMode === "week" ? (
                      <PlannerWeekView
                        weekDays={visibleWeekDays}
                        tasksByDay={tasksByDay}
                        eventsByDay={eventsByDay}
                        examsByDay={examsByDay}
                        importantByDay={importantByDay}
                        entries={filteredEntries}
                        showClasses={filters.showClasses}
                        todayKey={todayKey}
                        selectedDay={selectedDay}
                        density={density}
                        courseById={courseById}
                        selectDay={selectDay}
                        onOpenExam={openExamDialog}
                        onOpenDetail={openDetail}
                      />
                    ) : (
                      <PlannerDayView
                        selectedDay={selectedDay}
                        todayKey={todayKey}
                        density={density}
                        onOpenDetail={openDetail}
                        isWeekend={isWeekend}
                        loading={loading}
                        selectedClasses={selectedClasses}
                        selectedExams={selectedExams}
                        courseById={courseById}
                        isToday={isToday}
                        nowMinutes={nowMinutes}
                        selectedClassId={selectedClassId}
                        confirmDeleteClassId={confirmDeleteClassId}
                        setSelectedClassId={setSelectedClassId}
                        setConfirmDeleteClassId={setConfirmDeleteClassId}
                        startEditClass={startEditClass}
                        deletingClassId={deletingClassId}
                        removeClass={removeClass}
                        openCreateExam={openCreateExam}
                        deletingExamId={deletingExamId}
                        openExamDialog={openExamDialog}
                        removeExam={removeExam}
                        selectedImportantDates={selectedImportantDates}
                        selectedEvents={selectedEvents}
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
                        addingTask={addingTask}
                        selectedTasks={selectedTasks}
                        busyTaskId={busyTaskId}
                        confirmDeleteId={confirmDeleteId}
                        completeTask={completeTask}
                        setEditingTask={setEditingTask}
                        setConfirmDeleteId={setConfirmDeleteId}
                        removeTask={removeTask}
                      />
                    )}
                  </motion.div>
                </AnimatePresence>
              </section>

              {viewMode !== "month" ? (
                <section
                  data-planner-summary
                  className="flex flex-wrap items-center justify-between gap-4 border-t border-[var(--ws-border)] pt-4"
                >
                  <div className="flex items-center gap-2.5">
                    <CalendarDays className="h-4 w-4 shrink-0 text-[#787774] dark:text-[#8f8e8a]" strokeWidth={1.75} />
                    <div>
                      <p className="text-[13px] font-medium text-[#1f1f1d] dark:text-[#eeeeec]">
                        Resumen de la semana
                      </p>
                      {density === "detailed" && (
                        <p className="text-[11.5px] text-[#787774] dark:text-[#8f8e8a]">{weekLabel}</p>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-5 sm:gap-7">
                    <div className="flex items-center gap-2">
                      <GraduationCap className="h-3.5 w-3.5 text-[#c94a3f] dark:text-[#f06e63]" strokeWidth={1.75} />
                      <div>
                        <p className="text-[11px] text-[#787774] dark:text-[#8f8e8a]">Exámenes</p>
                        <p className="text-[14px] font-semibold tabular-nums text-[#1f1f1d] dark:text-[#eeeeec]">
                          {weekExamCount}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <FileText className="h-3.5 w-3.5 text-[#787774] dark:text-[#8f8e8a]" strokeWidth={1.75} />
                      <div>
                        <p className="text-[11px] text-[#787774] dark:text-[#8f8e8a]">Tareas</p>
                        <p className="text-[14px] font-semibold tabular-nums text-[#1f1f1d] dark:text-[#eeeeec]">
                          {weekTasks.length}
                        </p>
                      </div>
                    </div>

                    {weekOtherEventsCount > 0 && (
                      <div className="flex items-center gap-2">
                        <CalendarDays className="h-3.5 w-3.5 text-[#b57c16] dark:text-[#e6ad42]" strokeWidth={1.75} />
                        <div>
                          <p className="text-[11px] text-[#787774] dark:text-[#8f8e8a]">
                            Otros hitos
                          </p>
                          <p className="text-[14px] font-semibold tabular-nums text-[#1f1f1d] dark:text-[#eeeeec]">
                            {weekOtherEventsCount}
                          </p>
                        </div>
                      </div>
                    )}

                    {weekEstimatedMinutes > 0 && (
                      <div className="flex items-center gap-2">
                        <Clock className="h-3.5 w-3.5 text-[#787774] dark:text-[#8f8e8a]" strokeWidth={1.75} />
                        <div>
                          <p className="text-[11px] text-[#787774] dark:text-[#8f8e8a]">
                            Tiempo estimado
                          </p>
                          <p className="text-[14px] font-semibold tabular-nums text-[#1f1f1d] dark:text-[#eeeeec]">
                            {formatDurationEs(weekEstimatedMinutes)}
                          </p>
                        </div>
                      </div>
                    )}
                  </div>
                </section>
              ) : null}
            </div>

            <AnimatePresence>
              {agendaOpen ? (
                <motion.aside
                  id="planner-agenda-drawer"
                  key="planner-agenda-drawer"
                  ref={agendaRef}
                  tabIndex={-1}
                  aria-label="Agenda lateral"
                  initial={allowPanelMotion ? { opacity: 0, x: 16 } : false}
                  animate={{ opacity: 1, x: 0 }}
                  exit={allowPanelMotion ? { opacity: 0, x: 16 } : { opacity: 0 }}
                  transition={{ duration: allowPanelMotion ? panelDuration : 0, ease: [0.22, 1, 0.36, 1] }}
                  className="min-w-0 scroll-mt-[calc(var(--mobile-header-height)+0.75rem)] xl:sticky xl:top-6 xl:max-h-[calc(100dvh-5rem)] xl:overflow-y-auto xl:pr-0.5"
                >
                  <PlannerOverview
                    showSelectedDay={viewMode !== "day"}
                    selectedDay={selectedDay}
                    todayKey={todayKey}
                    density={density}
                    onChangeViewDay={() => changeViewMode("day")}
                    onClose={closeAgenda}
                    selectedExams={selectedExams}
                    selectedTasks={selectedTasks}
                    selectedImportantDates={selectedImportantDates}
                    selectedEvents={selectedEvents}
                    importantDates={filteredImportantDates}
                    removeImportantDate={removeImportantDate}
                    deletingImportantId={deletingImportantId}
                    upcomingExams={upcomingExams}
                    courseById={courseById}
                    openExamDialog={openExamDialog}
                    onOpenDetail={openDetail}
                    weekSummary={
                      viewMode === "month"
                        ? {
                            label: weekLabel,
                            exams: weekExamCount,
                            tasks: weekTasks.length,
                            otherEvents: weekOtherEventsCount,
                            estimatedMinutes: weekEstimatedMinutes,
                          }
                        : null
                    }
                  />
                </motion.aside>
              ) : null}
            </AnimatePresence>
          </div>
        ) : (
          <div
            id="planner-panel-timetable"
            role="tabpanel"
            aria-labelledby="planner-tab-timetable"
          >
            <PlannerTimetableTools
              density={density}
              startAddClass={startAddClass}
              classFormRef={classFormRef}
              saveClass={saveClass}
              editingClassId={editingClassId}
              classCourseId={classCourseId}
              setClassCourseId={setClassCourseId}
              courses={courses}
              classDay={classDay}
              setClassDay={setClassDay}
              classStart={classStart}
              setClassStart={setClassStart}
              classEnd={classEnd}
              setClassEnd={setClassEnd}
              classTitle={classTitle}
              setClassTitle={setClassTitle}
              classLocation={classLocation}
              setClassLocation={setClassLocation}
              savingClass={savingClass}
              cancelEditClass={cancelEditClass}
              fileInputRef={fileInputRef}
              setImportFile={setImportFile}
              replace={replace}
              setReplace={setReplace}
              importSchedule={importSchedule}
              importing={importing}
              importFile={importFile}
              restoreOfficialTimetable={restoreOfficialTimetable}
              restoringOfficial={restoringOfficial}
              entries={visibleEntries}
              selectedClassId={selectedClassId}
              setSelectedClassId={setSelectedClassId}
              setConfirmDeleteClassId={setConfirmDeleteClassId}
              startEditClass={startEditClass}
              entriesRef={entriesRef}
              courseById={courseById}
              removeClass={removeClass}
            />
          </div>
        )}
      </div>

      {loading && (
        <div className="mt-4 flex items-center justify-center gap-2 text-[11.5px] text-slate-400 dark:text-white/35">
          <RefreshCw className="h-3.5 w-3.5 animate-spin" />
          Actualizando tu planificador…
        </div>
      )}

      <PlannerQuickEventForm
        open={quickAddOpen}
        onClose={() => setQuickAddOpen(false)}
        triggerRef={quickAddTriggerRef}
        allowMotion={allowPanelMotion}
        motionDuration={panelDuration}
        setQuickType={setQuickType}
        quickType={quickType}
        addQuickEvent={addQuickEvent}
        quickTitleRef={quickTitleRef}
        quickTitle={quickTitle}
        setQuickTitle={setQuickTitle}
        quickDate={quickDate}
        setQuickDate={setQuickDate}
        quickTime={quickTime}
        setQuickTime={setQuickTime}
        quickMinutes={quickMinutes}
        setQuickMinutes={setQuickMinutes}
        quickPriority={quickPriority}
        setQuickPriority={setQuickPriority}
        quickError={quickError}
        setQuickError={setQuickError}
        quickCourseId={quickCourseId}
        setQuickCourseId={setQuickCourseId}
        courses={courses}
        quickNotes={quickNotes}
        setQuickNotes={setQuickNotes}
        quickBusy={quickBusy}
      />

      <PlannerEventDetailDialog
        item={detailItem}
        triggerRef={detailTriggerRef}
        courseById={courseById}
        allowMotion={allowPanelMotion}
        motionDuration={panelDuration}
        busyTaskId={busyTaskId}
        deletingImportantId={deletingImportantId}
        updatingImportantId={updatingImportantId}
        deletingClassId={deletingClassId}
        onClose={() => setDetailItem(null)}
        onCompleteTask={completeTask}
        onEditTask={setEditingTask}
        onDeleteTask={removeTask}
        onUpdateImportantDate={updateImportantDate}
        onDeleteImportantDate={removeImportantDate}
        onEditClass={startEditClass}
        onDeleteClass={removeClass}
      />

      <ExamDialog
        open={examDialog !== null}
        mode={examDialog?.mode ?? "create"}
        exam={examDialog?.exam ?? null}
        courses={courses}
        defaultDate={selectedDay}
        onClose={() => setExamDialog(null)}
        onSaved={handleExamSaved}
        onDeleted={handleExamDeleted}
      />

      <TaskDialog
        open={Boolean(editingTask)}
        task={editingTask}
        courses={courses}
        onClose={() => setEditingTask(null)}
        onSaved={(_saved, message) => {
          setEditingTask(null);
          setNotice({ tone: "success", text: message });
          void load(true);
        }}
      />
    </div>
  );
}
