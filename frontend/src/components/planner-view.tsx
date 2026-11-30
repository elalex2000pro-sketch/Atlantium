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
import { PlannerMonthView } from "@/components/planner/planner-month-view";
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
import { useTaskManager } from "@/hooks/use-task-manager";
import { api } from "@/lib/api";
import {
  CUSTOM_TIMETABLE_EVENT,
  CUSTOM_TIMETABLE_KEY,
  createLocalTimetableEntry,
  hydrateTimetableCourses,
  isLocalTimetableEntry,
  loadCustomTimetable,
  saveCustomTimetable,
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
  MONTHS,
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
import type { Course, Grade, ImportantDate, Task, TimetableEntry } from "@/lib/types";
import { cn, formatMinutes } from "@/lib/utils";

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
  const [filters, setFilters] = useState<PlannerFilters>(DEFAULT_PLANNER_FILTERS);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filtersContainerRef = useRef<HTMLDivElement>(null);

  const [courses, setCourses] = useState<Course[]>([]);
  const [entries, setEntries] = useState<TimetableEntry[]>([]);
  const [events, setEvents] = useState<EnrichedClassEvent[]>([]);
  const [grades, setGrades] = useState<Grade[]>([]);
  const [importantDates, setImportantDates] = useState<ImportantDate[]>([]);
  const [loading, setLoading] = useState(true);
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
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const quickAddTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [quickType, setQuickType] = useState<QuickEventType>("exam");
  const [quickTitle, setQuickTitle] = useState("");
  const [quickDate, setQuickDate] = useState(todayKey);
  const [quickCourseId, setQuickCourseId] = useState("");
  const [quickTime, setQuickTime] = useState("18:00");
  const [quickNotes, setQuickNotes] = useState("");
  const [quickBusy, setQuickBusy] = useState(false);
  const [deletingImportantId, setDeletingImportantId] = useState<string | null>(null);
  const quickTitleRef = useRef<HTMLInputElement>(null);

  // Mantiene la copia local y el estado sincronizados. `persist = false` se usa
  // al leer del servidor para no crear una personalización sin que el usuario
  // haya tocado nada.
  const applyEntries = useCallback((next: TimetableEntry[], persist = true) => {
    entriesRef.current = next;
    setEntries(next);
    if (persist) saveCustomTimetable(next);
  }, []);

  const load = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const customTimetable = loadCustomTimetable();
        const [, courseList, timetableList, classList, gradeList, importantList] =
          await Promise.all([
            refreshTasks({ silent: true }),
            api.courses(),
            customTimetable ? Promise.resolve([] as TimetableEntry[]) : api.timetable(),
            api.classes().catch(() => []),
            // Si falla la red se conservan los examenes ya cargados.
            api.grades().catch(() => null),
            api.importantDates().catch(() => [] as ImportantDate[]),
          ]);

        setCourses(courseList);
        if (Array.isArray(gradeList)) setGrades(gradeList);
        if (Array.isArray(importantList)) setImportantDates(importantList);
        applyEntries(
          customTimetable
            ? hydrateTimetableCourses(customTimetable, courseList)
            : timetableList,
          false,
        );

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
          setEvents(
            results.flatMap((result) => (result.status === "fulfilled" ? result.value : [])),
          );
        }
      } catch (error) {
        setNotice({ tone: "error", text: errorMessage(error) });
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [refreshTasks, applyEntries],
  );

  const refreshGrades = useCallback(async () => {
    try {
      const gradeList = await api.grades();
      if (Array.isArray(gradeList)) setGrades(gradeList);
    } catch {
      // Si falla la red se conserva la ultima lista conocida.
    }
  }, []);

  useEffect(() => {
    load().catch(() => undefined);
  }, [load]);

  useEffect(() => {
    if (!filtersOpen) return;
    const onPointerDown = (event: MouseEvent) => {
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

  // Si Ajustes restaura el horario oficial (u otra pestaña lo cambia), la vista
  // se actualiza sin necesidad de recargar.
  const syncFromLocal = useCallback(() => {
    const stored = loadCustomTimetable();
    if (stored === null) return;
    applyEntries(hydrateTimetableCourses(stored, courses), false);
  }, [applyEntries, courses]);

  useEffect(() => {
    const handleCustomChange = () => syncFromLocal();
    const handleStorage = (event: StorageEvent) => {
      if (event.key === CUSTOM_TIMETABLE_KEY) syncFromLocal();
    };
    window.addEventListener(CUSTOM_TIMETABLE_EVENT, handleCustomChange);
    window.addEventListener("storage", handleStorage);
    return () => {
      window.removeEventListener(CUSTOM_TIMETABLE_EVENT, handleCustomChange);
      window.removeEventListener("storage", handleStorage);
    };
  }, [syncFromLocal]);

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);

  useRealtime((event) => {
    if (event.event === "grades") {
      void refreshGrades();
      return;
    }
    if (
      event.event === "tasks" ||
      event.event === "courses" ||
      event.event === "timetable" ||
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

  const filteredEntries = useMemo(() => {
    if (filters.source === "classes") return [];
    if (!filters.courseId) return entries;
    return entries.filter((entry) => entry.course_id === filters.courseId);
  }, [entries, filters.source, filters.courseId]);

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

  const monthCells = useMemo(() => {
    const year = cursor.getFullYear();
    const month = cursor.getMonth();
    const first = new Date(year, month, 1);
    const lead = (first.getDay() + 6) % 7;
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const cells: Array<{ day: number; key: string } | null> = [];
    for (let index = 0; index < lead; index += 1) cells.push(null);
    for (let day = 1; day <= daysInMonth; day += 1) {
      cells.push({ day, key: keyOf(year, month, day) });
    }
    while (cells.length % 7 !== 0) cells.push(null);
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
    return filteredExams.filter((exam) => examDateKey(exam)?.startsWith(prefix)).length;
  }, [cursor, filteredExams]);

  const monthPendingExamCount = useMemo(() => {
    const prefix = `${cursor.getFullYear()}-${pad(cursor.getMonth() + 1)}`;
    return exams.filter(
      (exam) => exam.score === null && examDateKey(exam)?.startsWith(prefix),
    ).length;
  }, [cursor, exams]);

  const monthImportantCount = useMemo(() => {
    const prefix = `${cursor.getFullYear()}-${pad(cursor.getMonth() + 1)}`;
    return filteredImportantDates.filter((event) => event.date.startsWith(prefix)).length;
  }, [cursor, filteredImportantDates]);

  function selectDay(key: string) {
    setSelectedDay(key);
    setQuickDate(key);
    setConfirmDeleteId(null);
    setSelectedClassId(null);
    setConfirmDeleteClassId(null);
    const date = parseKey(key);
    if (date) setClassDay(weekdayIndex(date));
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
    setQuickAddOpen((current) => !current);
  }

  const openDetail = useCallback((item: PlannerDetailItem, trigger?: HTMLElement | null) => {
    if (trigger) detailTriggerRef.current = trigger;
    setDetailItem(item);
  }, []);

  async function addQuickEvent(event: React.FormEvent) {
    event.preventDefault();
    if (!quickTitle.trim() || quickBusy) return;
    const date = parseKey(quickDate);
    if (!date) {
      setNotice({ tone: "error", text: "Elige una fecha válida para el evento." });
      return;
    }

    setQuickBusy(true);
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
        setGrades((current) => [...current, created]);
        notifyGradeChange();
      } else if (quickType === "task") {
        const due = new Date(`${quickDate}T${quickTime || "23:59"}:00`);
        if (Number.isNaN(due.getTime())) {
          throw new Error("La hora de entrega no es válida");
        }
        await api.createTask({
          title,
          due_at: due.toISOString(),
          estimated_minutes: 60,
          course_id: quickCourseId || undefined,
        });
        await refreshTasks({ silent: true });
      } else {
        const created = await api.createImportantDate({
          title,
          date: quickDate,
          notes,
        });
        setImportantDates((current) =>
          [...current, created].sort((a, b) => a.date.localeCompare(b.date)),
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
            ? `Examen añadido al ${longDate(quickDate).toLowerCase()} y a la media.`
            : quickType === "task"
              ? `Tarea añadida al ${longDate(quickDate).toLowerCase()}.`
              : `Fecha importante guardada para el ${longDate(quickDate).toLowerCase()}.`,
      });
    } catch (error) {
      setNotice({ tone: "error", text: errorMessage(error) });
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

  async function addTask(event: React.FormEvent) {
    event.preventDefault();
    if (!taskTitle.trim() || addingTask) return;
    setAddingTask(true);
    setNotice(null);
    try {
      const time = taskTime || "23:59";
      const due = new Date(`${selectedDay}T${time}:00`);
      if (Number.isNaN(due.getTime())) throw new Error("La hora de entrega no es válida");
      await api.createTask({
        title: taskTitle.trim(),
        due_at: due.toISOString(),
        estimated_minutes: Math.max(5, Number(taskMinutes) || 60),
        course_id: taskCourseId || undefined,
      });
      setTaskTitle("");
      setTaskCourseId("");
      setTaskMinutes(60);
      setTaskTime("23:59");
      setShowTaskForm(false);
      await load(true);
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
      text: `Editando ${subjectName(entry, course)}. Los cambios se guardan en este dispositivo.`,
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

    const course = classCourseId ? courseById.get(classCourseId) : undefined;
    const base = {
      course_id: classCourseId || null,
      title: classTitle.trim() || course?.name?.trim() || null,
      day_of_week: classDay,
      start_time: classStart,
      end_time: classEnd,
      location: classLocation.trim() || null,
    };

    if (editingClassId) {
      if (!entriesRef.current.some((entry) => entry.id === editingClassId)) {
        clearClassForm();
        setNotice({ tone: "info", text: "La franja que editabas ya no existe." });
        return;
      }
      applyEntries(
        entriesRef.current.map((entry) =>
          entry.id === editingClassId ? { ...entry, ...base } : entry,
        ),
      );
      setSelectedClassId(editingClassId);
      clearClassForm();
      setNotice({ tone: "success", text: "Asignatura actualizada en el horario." });
      return;
    }

    const localEntry = createLocalTimetableEntry(base);
    applyEntries([...entriesRef.current, localEntry]);
    setSelectedClassId(localEntry.id);
    clearClassForm();
    setSavingClass(true);
    setNotice({ tone: "success", text: "Asignatura añadida al horario." });

    try {
      const saved = await api.createTimetableEntry(base);
      if (!saved || typeof saved.id !== "string" || saved.id.length === 0) {
        throw new Error("El servidor no devolvió la clase creada.");
      }

      const current = entriesRef.current;
      if (!current.some((entry) => entry.id === localEntry.id)) {
        // Se eliminó mientras se sincronizaba: limpia también la copia del servidor.
        await api.deleteTimetableEntry(saved.id).catch(() => undefined);
        return;
      }

      // Conserva los campos locales (incluidas posibles ediciones) y adopta el
      // id del servidor para que el borrado posterior también sincronice.
      applyEntries(
        current.map((entry) =>
          entry.id === localEntry.id ? { ...entry, id: saved.id } : entry,
        ),
      );
      setSelectedClassId((currentId) => (currentId === localEntry.id ? saved.id : currentId));
    } catch {
      setNotice({
        tone: "info",
        text: "Asignatura guardada en este dispositivo. No se pudo sincronizar con el servidor.",
      });
    } finally {
      setSavingClass(false);
    }
  }

  async function removeClass(id: string) {
    const entry = entriesRef.current.find((item) => item.id === id);
    if (!entry) return;

    setDeletingClassId(id);
    setNotice(null);
    applyEntries(entriesRef.current.filter((item) => item.id !== id));
    if (selectedClassId === id) setSelectedClassId(null);
    if (editingClassId === id) clearClassForm();
    setConfirmDeleteClassId(null);
    setNotice({ tone: "success", text: "Asignatura eliminada del horario." });

    try {
      // Las franjas oficiales y las creadas en local no existen en el servidor.
      if (!isLocalTimetableEntry(entry)) {
        await api.deleteTimetableEntry(id);
      }
    } catch {
      setNotice({
        tone: "info",
        text: "Asignatura eliminada en este dispositivo. No se pudo borrar en el servidor.",
      });
    } finally {
      setDeletingClassId((current) => (current === id ? null : current));
    }
  }

  async function importSchedule() {
    if (!importFile) {
      setNotice({ tone: "error", text: "Selecciona una foto, PDF o documento con tu horario." });
      return;
    }
    setImporting(true);
    setNotice(null);
    try {
      const document = await api.uploadFile(importFile);
      const result = await api.importTimetable(document.id, replace);

      let imported: TimetableEntry[] | null = null;
      try {
        imported = await api.timetable();
      } catch {
        imported = null;
      }
      if (imported) applyEntries(imported);

      setNotice({
        tone: "success",
        text: `${result.created} clases importadas (${
          result.source === "heuristic" ? "lectura local" : "con IA"
        }). ${
          imported
            ? "El horario importado queda guardado en este dispositivo."
            : "No se pudo leer el horario importado; recarga cuando recuperes la conexión."
        }`,
      });
      setImportFile(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
    } catch (error) {
      setNotice({ tone: "error", text: errorMessage(error) });
    } finally {
      setImporting(false);
    }
  }

  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const monthLabel = `${MONTHS[cursor.getMonth()]} ${cursor.getFullYear()}`;
  const activeFilterCount = countActiveFilters(filters);

  return (
    <div
      data-planner-section={activeSection}
      data-planner-view={viewMode}
      data-planner-density={density}
      className="relative w-full px-4 pb-12 pt-2 sm:px-6 lg:px-8"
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

      <div className="mt-4">
        {activeSection === "calendar" ? (
          <div
            id="planner-panel-calendar"
            role="tabpanel"
            aria-labelledby="planner-tab-calendar"
            className={cn(
              "grid min-w-0 items-start gap-4",
              agendaOpen ? "xl:grid-cols-[minmax(0,1fr)_350px]" : "grid-cols-1",
            )}
          >
            <div className="min-w-0 space-y-4">
              <section
                id="planner-calendar"
                className="app-glass min-w-0 rounded-2xl border border-black/[0.07] p-4 sm:p-5 dark:border-white/[0.08]"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex min-w-0 flex-wrap items-center gap-2 sm:gap-3">
                    <div className="flex items-center gap-1">
                      <Button
                        variant="outline"
                        size="icon"
                        className="h-8 w-8 rounded-lg"
                        onClick={() => changePeriod(-1)}
                        aria-label="Periodo anterior"
                      >
                        <ChevronLeft className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="outline"
                        size="icon"
                        className="h-8 w-8 rounded-lg"
                        onClick={() => changePeriod(1)}
                        aria-label="Periodo siguiente"
                      >
                        <ChevronRight className="h-4 w-4" />
                      </Button>
                    </div>
                    <div className="min-w-0">
                      <h2 className="truncate text-[18px] font-semibold tracking-[-0.02em] text-slate-900 dark:text-white sm:text-[21px]">
                        {viewMode === "month"
                          ? monthLabel
                          : viewMode === "week"
                            ? weekLabel
                            : longDate(selectedDay)}
                      </h2>
                      {density === "detailed" && (
                        <p className="mt-0.5 text-[11.5px] text-slate-500 dark:text-white/45">
                          {viewMode === "month"
                            ? `${monthExamCount} exámenes · ${monthPending} tareas · ${monthImportantCount} fechas importantes`
                            : viewMode === "week"
                              ? `${filters.hideWeekends ? "Lunes a viernes" : "Lunes a domingo"} · ${monthPending} ${monthPending === 1 ? "tarea pendiente" : "tareas pendientes"} en ${monthLabel}`
                              : `${selectedClasses.length} clase${selectedClasses.length === 1 ? "" : "s"} · ${selectedExams.length} examen${selectedExams.length === 1 ? "" : "es"} · ${selectedTasks.length} tarea${selectedTasks.length === 1 ? "" : "s"} · ${monthPending} ${monthPending === 1 ? "tarea pendiente" : "tareas pendientes"} en ${monthLabel}`}
                        </p>
                      )}
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={goToday}
                      className="h-8 rounded-lg px-2.5 text-[12px]"
                    >
                      Hoy
                    </Button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div
                      role="group"
                      aria-label="Vista del calendario"
                      className="inline-flex rounded-xl border border-black/[0.07] bg-slate-900/[0.04] p-0.5 dark:border-white/[0.08] dark:bg-white/[0.05]"
                    >
                      {VIEW_MODES.map((mode) => {
                        const pressed = viewMode === mode.id;
                        return (
                          <button
                            key={mode.id}
                            type="button"
                            onClick={() => changeViewMode(mode.id)}
                            aria-pressed={pressed}
                            className={cn(
                              "rounded-lg px-2.5 py-1 text-[11.5px] font-semibold transition-colors",
                              pressed
                                ? "bg-white text-slate-900 shadow-sm dark:bg-white/15 dark:text-white"
                                : "text-slate-500 hover:text-slate-800 dark:text-white/50 dark:hover:text-white/85",
                            )}
                          >
                            {mode.label}
                          </button>
                        );
                      })}
                    </div>

                    <div ref={filtersContainerRef} className="relative">
                      <Button
                        type="button"
                        variant={activeFilterCount > 0 ? "secondary" : "outline"}
                        size="sm"
                        onClick={() => setFiltersOpen((open) => !open)}
                        aria-expanded={filtersOpen}
                        aria-controls="planner-filters-popover"
                        className="h-8 rounded-lg px-2.5 text-[12px]"
                      >
                        <Filter className="h-3.5 w-3.5" />
                        <span>Filtros</span>
                        {activeFilterCount > 0 && (
                          <span className="rounded-full bg-primary px-1.5 py-0.2 text-[10px] font-semibold text-primary-foreground">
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
                            className="app-glass-strong absolute right-0 top-full z-40 mt-2 w-72 rounded-2xl border border-black/[0.08] p-3.5 shadow-xl dark:border-white/[0.1]"
                          >
                            <div className="space-y-3">
                              <div className="space-y-1">
                                <label
                                  htmlFor="planner-filter-course"
                                  className="text-[11px] font-semibold text-slate-600 dark:text-white/60"
                                >
                                  Asignatura
                                </label>
                                <select
                                  id="planner-filter-course"
                                  value={filters.courseId}
                                  onChange={(e) =>
                                    setFilters((curr) => ({ ...curr, courseId: e.target.value }))
                                  }
                                  className="flex h-8 w-full rounded-lg border border-black/[0.08] bg-white/75 px-2.5 text-[12px] text-slate-800 outline-none focus-visible:ring-2 focus-visible:ring-primary/30 dark:border-white/10 dark:bg-white/[0.06] dark:text-white"
                                >
                                  <option value="">Todas las asignaturas</option>
                                  {courses.map((course) => (
                                    <option key={course.id} value={course.id}>
                                      {course.name}
                                    </option>
                                  ))}
                                </select>
                              </div>

                              <div className="space-y-1">
                                <span className="text-[11px] font-semibold text-slate-600 dark:text-white/60">
                                  Origen de eventos
                                </span>
                                <div
                                  role="group"
                                  aria-label="Origen de eventos"
                                  className="grid grid-cols-3 gap-1 rounded-lg border border-black/[0.06] bg-black/[0.03] p-0.5 dark:border-white/[0.08] dark:bg-white/[0.04]"
                                >
                                  {SOURCE_OPTIONS.map((option) => (
                                    <button
                                      key={option.id}
                                      type="button"
                                      aria-pressed={filters.source === option.id}
                                      onClick={() =>
                                        setFilters((curr) => ({ ...curr, source: option.id }))
                                      }
                                      className={cn(
                                        "rounded-md px-2 py-1 text-[11px] font-medium transition-colors",
                                        filters.source === option.id
                                          ? "bg-white text-slate-900 shadow-sm dark:bg-white/15 dark:text-white"
                                          : "text-slate-500 hover:text-slate-900 dark:text-white/50 dark:hover:text-white",
                                      )}
                                    >
                                      {option.label}
                                    </button>
                                  ))}
                                </div>
                              </div>

                              <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg px-1 py-1 text-[12px] text-slate-700 dark:text-white/80">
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
                                  className="h-4 w-4 rounded accent-[#0066FF]"
                                />
                              </label>

                              <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg px-1 py-1 text-[12px] text-slate-700 dark:text-white/80">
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
                                  className="h-4 w-4 rounded accent-[#0066FF]"
                                />
                              </label>

                              {activeFilterCount > 0 && (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => setFilters(DEFAULT_PLANNER_FILTERS)}
                                  className="h-7 w-full justify-center text-[11.5px]"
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
                      variant={agendaOpen ? "secondary" : "outline"}
                      size="sm"
                      onClick={() => setAgendaOpen((open) => !open)}
                      aria-expanded={agendaOpen}
                      aria-controls="planner-agenda-drawer"
                      className="h-8 rounded-lg px-2.5 text-[12px]"
                    >
                      <PanelRight className="h-3.5 w-3.5" />
                      <span>Agenda</span>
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

              <section
                data-planner-summary
                className="app-glass-soft flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-black/[0.07] px-4 py-3 dark:border-white/[0.08]"
              >
                <div className="flex items-center gap-2.5">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary dark:bg-primary/20 dark:text-white">
                    <CalendarDays className="h-4 w-4" />
                  </span>
                  <div>
                    <p className="text-[13px] font-semibold text-slate-900 dark:text-white">
                      Resumen de la semana
                    </p>
                    {density === "detailed" && (
                      <p className="text-[11px] text-slate-500 dark:text-white/45">{weekLabel}</p>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-5 sm:gap-7">
                  <div className="flex items-center gap-2">
                    <GraduationCap className="h-4 w-4 text-rose-600 dark:text-rose-300" />
                    <div>
                      <p className="text-[10.5px] text-slate-500 dark:text-white/45">Exámenes</p>
                      <p className="text-[15px] font-semibold tabular-nums text-slate-900 dark:text-white">
                        {weekExamCount}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <FileText className="h-4 w-4 text-primary" />
                    <div>
                      <p className="text-[10.5px] text-slate-500 dark:text-white/45">Entregas</p>
                      <p className="text-[15px] font-semibold tabular-nums text-slate-900 dark:text-white">
                        {weekTasks.length}
                      </p>
                    </div>
                  </div>

                  {weekOtherEventsCount > 0 && (
                    <div className="flex items-center gap-2">
                      <CalendarDays className="h-4 w-4 text-amber-600 dark:text-amber-300" />
                      <div>
                        <p className="text-[10.5px] text-slate-500 dark:text-white/45">
                          Otros hitos
                        </p>
                        <p className="text-[15px] font-semibold tabular-nums text-slate-900 dark:text-white">
                          {weekOtherEventsCount}
                        </p>
                      </div>
                    </div>
                  )}

                  {weekEstimatedMinutes > 0 && (
                    <div className="flex items-center gap-2">
                      <Clock className="h-4 w-4 text-emerald-600 dark:text-emerald-300" />
                      <div>
                        <p className="text-[10.5px] text-slate-500 dark:text-white/45">
                          Tiempo estimado
                        </p>
                        <p className="text-[15px] font-semibold tabular-nums text-slate-900 dark:text-white">
                          {formatMinutes(weekEstimatedMinutes)}
                        </p>
                      </div>
                    </div>
                  )}
                </div>
              </section>
            </div>

            <AnimatePresence>
              {agendaOpen ? (
                <motion.aside
                  id="planner-agenda-drawer"
                  key="planner-agenda-drawer"
                  aria-label="Agenda lateral"
                  initial={allowPanelMotion ? { opacity: 0, x: 16 } : false}
                  animate={{ opacity: 1, x: 0 }}
                  exit={allowPanelMotion ? { opacity: 0, x: 16 } : { opacity: 0 }}
                  transition={{ duration: allowPanelMotion ? panelDuration : 0, ease: [0.22, 1, 0.36, 1] }}
                  className="min-w-0 xl:sticky xl:top-6 xl:max-h-[calc(100dvh-5rem)] xl:overflow-y-auto xl:pr-0.5"
                >
                  <PlannerOverview
                    showSelectedDay={viewMode !== "day"}
                    selectedDay={selectedDay}
                    todayKey={todayKey}
                    density={density}
                    onChangeViewDay={() => changeViewMode("day")}
                    onClose={() => setAgendaOpen(false)}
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
              entries={entries}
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
        deletingClassId={deletingClassId}
        onClose={() => setDetailItem(null)}
        onCompleteTask={completeTask}
        onEditTask={setEditingTask}
        onDeleteTask={removeTask}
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
