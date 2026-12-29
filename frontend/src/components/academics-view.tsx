"use client";
import { GradeGroups } from "@/components/grade-groups";
import { gradeNumbers } from "@/lib/grade-input";
import { GradeClassificationFields, type GradeClassification } from "@/components/grade-classification-fields";

import { AnimatePresence, motion, type Variants } from "framer-motion";
import dynamic from "next/dynamic";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  Calculator,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  GraduationCap,
  GripVertical,
  Loader2,
  Plus,
  Search,
  Trash2,
  TrendingDown,
  TrendingUp,
  UserRound,
  X,
} from "lucide-react";

import { useAuth } from "@/components/auth-provider";
import { ExamDialog, type ExamDialogMode } from "@/components/exam-dialog";
import { usePreferences } from "@/components/preferences-provider";
import { useRealtime } from "@/components/realtime-provider";
import { AnimatedCounter } from "@/components/ui/animated-counter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { SelectMenu } from "@/components/ui/select-menu";
import { Switch } from "@/components/ui/switch";
import { api, ApiError } from "@/lib/api";
import { readQuerySync } from "@/lib/query-cache";
import {
  TIMETABLE_CACHE_EVENT,
  hydrateTimetableCourses,
  loadTimetableCache,
  saveTimetableCache,
  timetableCacheKey,
} from "@/lib/custom-timetable";
import { formatExamDate, formatExamScore, sortExams } from "@/lib/exams";
import {
  GRADE_CHANGE_EVENT,
  GRADE_CHANGE_STORAGE_KEY,
  notifyGradeChange,
} from "@/lib/grade-events";
import { animationDuration, motionAllowed } from "@/lib/interface-preferences";
import type { Course, Grade, GradeSummary, TimetableEntry } from "@/lib/types";
import { cn, formatCourseCodeForDisplay, formatGradeEs } from "@/lib/utils";

import styles from "./academics-view.module.css";

const GradeTarget = dynamic(() => import("@/components/grade-target"), {
  loading: () => <p role="status" className="p-3 text-sm text-muted-foreground">Preparando el cálculo…</p>,
});

function GradeGoal({ grades }: { grades: Grade[] }) {
  const [expanded, setExpanded] = useState<boolean | null>(null);
  return (
    <div className="rounded-xl border border-blue-500/20 bg-blue-500/[0.045] dark:bg-blue-400/[0.07]">
      <button
        type="button"
        id="show-grade-goal"
        aria-expanded={Boolean(expanded)}
        aria-controls="grade-goal"
        onClick={() => setExpanded(!expanded)}
        className="flex min-h-11 w-full items-center gap-2 rounded-xl px-3.5 py-2 text-left text-[13px] font-semibold text-blue-800 hover:bg-blue-500/[0.06] dark:text-blue-200"
      >
        <Calculator aria-hidden className="h-4 w-4 shrink-0" />
        ¿Qué nota necesito?
        <ChevronDown aria-hidden className={cn("ml-auto h-4 w-4 shrink-0", expanded && "rotate-180")} />
      </button>
      <section id="grade-goal" aria-labelledby="show-grade-goal" hidden={!expanded}>
        {expanded !== null && <GradeTarget grades={grades} />}
      </section>
    </div>
  );
}

type Notice = { tone: "success" | "error"; text: string };

type CourseSortMode = "name" | "average_desc" | "average_asc" | "schedule" | "manual";
type CourseStatusFilter = "all" | "graded" | "risk";

const COURSE_SORT_STORAGE_KEY = "autopilot-academics-sort";
const COURSE_ORDER_STORAGE_KEY = "autopilot-academics-course-order";

const COURSE_SORT_OPTIONS: Array<{ value: CourseSortMode; label: string }> = [
  { value: "name", label: "Por nombre (A-Z)" },
  { value: "average_desc", label: "Nota media (mayor a menor)" },
  { value: "average_asc", label: "Nota media (menor a mayor)" },
  { value: "schedule", label: "Orden del horario" },
  { value: "manual", label: "Orden manual" },
];

function isCourseSortMode(value: string | null): value is CourseSortMode {
  return COURSE_SORT_OPTIONS.some((option) => option.value === value);
}

function timeToMinutes(value: string): number {
  const [hours, minutes] = value.split(":").map(Number);
  return (hours || 0) * 60 + (minutes || 0);
}

function localDateKey(date = new Date()): string {
  const pad = (value: number) => (value < 10 ? `0${value}` : String(value));
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return "Error inesperado";
}

function gradeOverTen(percent: number | null): string {
  return percent === null || !Number.isFinite(percent) ? "—" : formatGradeEs(percent / 10, 1);
}

function toneForAverage(percent: number | null): string {
  if (percent === null) return "text-slate-400 dark:text-white/35";
  if (percent < 50) return "text-[#DC2626] dark:text-[#FF453A]";
  if (percent < 55) return "text-[#D97706] dark:text-[#FF9F0A]";
  return "text-primary";
}

function formatDate(value: string | null): string {
  if (!value) return "Sin fecha";
  const date = new Date(`${value.slice(0, 10)}T00:00:00`);
  if (!Number.isFinite(date.getTime())) return value;
  return date.toLocaleDateString("es-ES", { day: "2-digit", month: "short" });
}

function createSectionStagger(enabled: boolean, speed: number): Variants {
  if (!enabled) {
    return {
      hidden: {},
      visible: { transition: { staggerChildren: 0, delayChildren: 0 } },
    };
  }
  return {
    hidden: {},
    visible: {
      transition: {
        staggerChildren: animationDuration(0.04, speed),
        delayChildren: animationDuration(0.02, speed),
      },
    },
  };
}

function createSectionItem(enabled: boolean, speed: number): Variants {
  if (!enabled) {
    return {
      hidden: { opacity: 1, y: 0 },
      visible: { opacity: 1, y: 0, transition: { duration: 0 } },
    };
  }
  return {
    hidden: { opacity: 0, y: 8 },
    visible: {
      opacity: 1,
      y: 0,
      transition: {
        duration: animationDuration(0.24, speed),
        ease: [0.22, 1, 0.36, 1],
      },
    },
  };
}

function ProgressRing({
  value,
  size = 64,
  stroke = 5.5,
  allowMotion = true,
  duration = 0.4,
}: {
  value: number | null;
  size?: number;
  stroke?: number;
  allowMotion?: boolean;
  duration?: number;
}) {
  const hasValue = value !== null && Number.isFinite(value);
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const percent = hasValue ? Math.max(0, Math.min(100, value)) : 0;
  const targetOffset = circumference - (percent / 100) * circumference;

  return (
    <div
      className="relative inline-flex shrink-0 items-center justify-center"
      style={{ width: size, height: size }}
      aria-label={hasValue ? `Media ${gradeOverTen(value)} sobre 10` : "Sin calificaciones"}
    >
      <svg width={size} height={size} className="-rotate-90" aria-hidden="true">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          strokeWidth={stroke}
          className="text-slate-900/[0.08] dark:text-white/[0.11]"
          stroke="currentColor"
        />
        {hasValue && (
          <motion.circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            strokeWidth={stroke}
            strokeLinecap="round"
            stroke="currentColor"
            className={toneForAverage(value)}
            strokeDasharray={circumference}
            initial={allowMotion ? { strokeDashoffset: circumference } : false}
            animate={{ strokeDashoffset: targetOffset }}
            transition={
              allowMotion
                ? { duration, ease: [0.22, 1, 0.36, 1] }
                : { duration: 0 }
            }
          />
        )}
      </svg>
      <span className="absolute inset-0 flex flex-col items-center justify-center leading-none">
        <span
          className={cn(
            "font-semibold tabular-nums tracking-[-0.03em]",
            size >= 72 ? "text-[18px]" : "text-[15px]",
            hasValue ? "text-foreground" : "text-muted-foreground/60",
          )}
        >
          {hasValue ? gradeOverTen(value) : "—"}
        </span>
      </span>
    </div>
  );
}

interface EvolutionPoint {
  id: string;
  title: string;
  scoreTen: number;
  dateLabel: string;
}

function buildEvolutionPoints(courseGrades: Grade[]): EvolutionPoint[] {
  return courseGrades
    .filter((grade) => grade.percentage !== null && Number.isFinite(grade.percentage))
    .sort((a, b) => {
      const aTime = a.graded_at
        ? new Date(`${a.graded_at.slice(0, 10)}T00:00:00`).getTime()
        : new Date(a.created_at).getTime();
      const bTime = b.graded_at
        ? new Date(`${b.graded_at.slice(0, 10)}T00:00:00`).getTime()
        : new Date(b.created_at).getTime();
      return aTime - bTime || a.created_at.localeCompare(b.created_at);
    })
    .map((grade) => ({
      id: grade.id,
      title: grade.title,
      scoreTen: Math.max(0, Math.min(10, (grade.percentage ?? 0) / 10)),
      dateLabel: formatDate(grade.graded_at),
    }));
}

function EvolutionChart({
  points,
  color,
  variant = "compact",
  allowMotion = true,
  duration = 0.42,
}: {
  points: EvolutionPoint[];
  color: string;
  variant?: "compact" | "full";
  allowMotion?: boolean;
  duration?: number;
}) {
  if (points.length < 2) return null;

  const isFull = variant === "full";
  const width = isFull ? 420 : 240;
  const height = isFull ? 148 : 48;
  const padLeft = isFull ? 32 : 6;
  const padRight = isFull ? 14 : 6;
  const padTop = isFull ? 12 : 6;
  const padBottom = isFull ? 24 : 6;

  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const minScore = Math.min(...points.map((p) => p.scoreTen));
  const minVal = isFull
    ? Math.max(0, Math.floor(Math.min(minScore, 5) - 1))
    : Math.max(0, Math.floor(Math.min(minScore, 5) - 1.5));
  const maxVal = 10;
  const span = Math.max(1, maxVal - minVal);

  const coords = points.map((point, index) => {
    const x = padLeft + (points.length === 1 ? plotW / 2 : (index / (points.length - 1)) * plotW);
    const y = padTop + plotH - ((point.scoreTen - minVal) / span) * plotH;
    return { ...point, x, y };
  });

  const linePath = coords
    .map((pt, idx) => `${idx === 0 ? "M" : "L"} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
    .join(" ");

  const areaPath = `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${(padTop + plotH).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(padTop + plotH).toFixed(1)} Z`;

  const passY = padTop + plotH - ((5 - minVal) / span) * plotH;
  const showPassLine = 5 >= minVal && 5 <= maxVal;

  const yTicks = isFull
    ? [maxVal, Number(((maxVal + minVal) / 2).toFixed(1)), minVal]
    : [];

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className={cn("w-full overflow-visible", isFull ? "h-[148px]" : "h-12")}
      role="img"
      aria-label={`Evolución de calificaciones (${points.length} evaluaciones)`}
    >
      {isFull &&
        yTicks.map((tick) => {
          const y = padTop + plotH - ((tick - minVal) / span) * plotH;
          return (
            <g key={tick}>
              <line
                x1={padLeft}
                x2={width - padRight}
                y1={y}
                y2={y}
                className="stroke-slate-900/[0.07] dark:stroke-white/[0.08]"
                strokeWidth="1"
              />
              <text
                x={padLeft - 6}
                y={y + 3}
                textAnchor="end"
                className="fill-slate-400 text-[9.5px] tabular-nums dark:fill-white/40"
              >
                {formatGradeEs(tick, 1)}
              </text>
            </g>
          );
        })}

      {showPassLine ? (
        <line
          x1={padLeft}
          x2={width - padRight}
          y1={passY}
          y2={passY}
          strokeDasharray="3 3"
          className="stroke-foreground/20 dark:stroke-white/20"
          strokeWidth="1"
        />
      ) : null}

      <path d={areaPath} fill={color} fillOpacity={0.09} />

      <motion.path
        d={linePath}
        fill="none"
        stroke={color}
        strokeWidth={isFull ? 2 : 1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
        initial={allowMotion ? { pathLength: 0, opacity: 0.4 } : false}
        animate={{ pathLength: 1, opacity: 1 }}
        transition={
          allowMotion
            ? { duration, ease: [0.22, 1, 0.36, 1] }
            : { duration: 0 }
        }
      />

      {coords.map((pt, index) => (
        <g key={pt.id}>
          <circle
            cx={pt.x}
            cy={pt.y}
            r={isFull ? 3.5 : 2.5}
            fill={color}
            className="stroke-white dark:stroke-[#191919]"
            strokeWidth={isFull ? 1.5 : 1}
          >
            <title>{`${pt.title}: ${formatGradeEs(pt.scoreTen, 1)}/10 (${pt.dateLabel})`}</title>
          </circle>
          {isFull && (coords.length <= 8 || index === 0 || index === coords.length - 1 || index % Math.ceil(coords.length / 6) === 0) && (
            <text
              x={pt.x}
              y={height - 6}
              textAnchor="middle"
              className="fill-slate-400 text-[9px] tabular-nums dark:fill-white/40"
            >
              {`E${index + 1}`}
            </text>
          )}
        </g>
      ))}
    </svg>
  );
}

export function AcademicsView() {
  const {
    density,
    animationLevel,
    systemReducedMotion,
    effectivePerformanceProfile,
    navigationMotion,
    panelMotion,
    animationSpeed,
  } = usePreferences();

  const isDetailed = density === "detailed";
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
    () => createSectionStagger(allowEntryMotion, animationSpeed),
    [allowEntryMotion, animationSpeed],
  );
  const itemVariants = useMemo(
    () => createSectionItem(allowEntryMotion, animationSpeed),
    [allowEntryMotion, animationSpeed],
  );
  const ringDuration = allowPanelMotion ? animationDuration(0.4, animationSpeed) : 0;
  const chartDuration = allowPanelMotion ? animationDuration(0.42, animationSpeed) : 0;
  const modalDuration = allowPanelMotion ? animationDuration(0.24, animationSpeed) : 0;
  const modalExitDuration = allowPanelMotion ? animationDuration(0.18, animationSpeed) : 0;

  const lastTriggerRef = useRef<HTMLElement | null>(null);
  const newCourseTriggerRef = useRef<HTMLElement | null>(null);
  const newCourseDialogRef = useRef<HTMLFormElement | null>(null);
  const courseDialogRef = useRef<HTMLDivElement | null>(null);
  const modalCloseRef = useRef<HTMLButtonElement | null>(null);
  const wasExamDialogOpenRef = useRef(false);

  const { user } = useAuth();
  const [courses, setCourses] = useState<Course[]>(() => readQuerySync<Course[]>("/api/v1/courses", user?.id) ?? []);
  const [grades, setGrades] = useState<Grade[]>(() => readQuerySync<Grade[]>("/api/v1/grades", user?.id) ?? []);
  const [summary, setSummary] = useState<GradeSummary | null>(() =>
    readQuerySync<GradeSummary>("/api/v1/grades/summary", user?.id),
  );
  const [loading, setLoading] = useState(
    () =>
      !(
        readQuerySync<Course[]>("/api/v1/courses", user?.id) ||
        readQuerySync<Grade[]>("/api/v1/grades", user?.id) ||
        readQuerySync<GradeSummary>("/api/v1/grades/summary", user?.id)
      ),
  );
  const [notice, setNotice] = useState<Notice | null>(null);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<CourseStatusFilter>("all");
  const [selectedCourseId, setSelectedCourseId] = useState<string | null>(null);
  const [showCourseForm, setShowCourseForm] = useState(false);
  const [timetable, setTimetable] = useState<TimetableEntry[]>([]);
  const [sortMode, setSortMode] = useState<CourseSortMode>("name");
  const [manualOrder, setManualOrder] = useState<string[]>([]);
  const [sortReady, setSortReady] = useState(false);
  const [draggingCourseId, setDraggingCourseId] = useState<string | null>(null);
  const [dragOverCourseId, setDragOverCourseId] = useState<string | null>(null);
  const [examDialog, setExamDialog] = useState<{
    mode: ExamDialogMode;
    exam: Grade;
  } | null>(null);

  const [courseName, setCourseName] = useState("");
  const [courseTeacher, setCourseTeacher] = useState("");
  const [courseCode, setCourseCode] = useState("");
  const [courseColor, setCourseColor] = useState("#0066FF");
  const [savingCourse, setSavingCourse] = useState(false);

  const [teacherDraft, setTeacherDraft] = useState("");
  const [savingTeacher, setSavingTeacher] = useState(false);
  const [deletingCourse, setDeletingCourse] = useState(false);

  const [gradeTitle, setGradeTitle] = useState("");
  const [gradeScore, setGradeScore] = useState("");
  const [gradeMax, setGradeMax] = useState("10");
  const [gradeWeight, setGradeWeight] = useState("");
  const [gradeDate, setGradeDate] = useState("");
  const [gradeClassification, setGradeClassification] = useState<GradeClassification>({ trimester: null, unit: "" });
  const [gradeNotes, setGradeNotes] = useState("");
  const [gradeIsExam, setGradeIsExam] = useState(false);
  const [savingGrade, setSavingGrade] = useState(false);
  const [gradeFormOpen, setGradeFormOpen] = useState<boolean | null>(null);
  const [gradeError, setGradeError] = useState<string | null>(null);

  const currentUserId = user?.id ?? null;
  const activeUserIdRef = useRef<string | null>(currentUserId);
  activeUserIdRef.current = currentUserId;
  const loadSeqRef = useRef(0);
  const [loadedTimetableOwnerId, setLoadedTimetableOwnerId] = useState<string | null>(null);

  const load = useCallback(async (silent = false) => {
    const requestUserId = activeUserIdRef.current;
    const seq = ++loadSeqRef.current;
    if (!requestUserId) {
      setCourses([]);
      setGrades([]);
      setSummary(null);
      setTimetable([]);
      setLoadedTimetableOwnerId(null);
      if (!silent) setLoading(false);
      return;
    }

    const hasLocalData = Boolean(
      readQuerySync<Course[]>("/api/v1/courses", requestUserId) ||
      readQuerySync<Grade[]>("/api/v1/grades", requestUserId),
    );
    if (!silent) {
      if (!hasLocalData) setLoading(true);
      setNotice(null);
    }
    try {
      const timetablePromise = api
        .timetable()
        .then((items) => ({ items, fromServer: true as const }))
        .catch(() => ({
          items: loadTimetableCache(requestUserId) ?? ([] as TimetableEntry[]),
          fromServer: false as const,
        }));
      const [courseList, gradeList, gradeSummary, timetableResult] = await Promise.all([
        api.courses(),
        api.grades(),
        api.gradeSummary(),
        timetablePromise,
      ]);
      if (activeUserIdRef.current !== requestUserId || loadSeqRef.current !== seq) return;

      const hydratedTimetable = hydrateTimetableCourses(timetableResult.items, courseList);
      if (timetableResult.fromServer) {
        saveTimetableCache(requestUserId, hydratedTimetable, false);
      }
      setCourses(courseList);
      setGrades(gradeList);
      setSummary(gradeSummary);
      setTimetable(hydratedTimetable);
      setLoadedTimetableOwnerId(requestUserId);
    } catch (error) {
      if (activeUserIdRef.current !== requestUserId || loadSeqRef.current !== seq) return;
      setNotice({ tone: "error", text: errorMessage(error) });
    } finally {
      if (!silent && activeUserIdRef.current === requestUserId && loadSeqRef.current === seq) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    setTimetable([]);
    setLoadedTimetableOwnerId(null);
    void load();
  }, [currentUserId, load]);

  useRealtime((event) => {
    if (
      event.event === "courses" ||
      event.event === "grades" ||
      event.event === "timetable" ||
      event.event === "reconnected"
    ) {
      void load(true);
    }
  });

  // El planificador avisa al registrar o borrar la nota de un examen. Se
  // recarga la media aunque no haya WebSocket (modo local o varias pestañas).
  useEffect(() => {
    const handleGradeChange = () => {
      void load(true);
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
  }, [load]);

  useEffect(() => {
    const cacheKey = timetableCacheKey(currentUserId);
    const handleTimetableChange = (event: Event) => {
      const detail = (event as CustomEvent<{ accountId?: string }>).detail;
      if (!currentUserId || (detail?.accountId && detail.accountId !== currentUserId)) return;
      void load(true);
    };
    const handleStorage = (event: StorageEvent) => {
      if (cacheKey && event.key === cacheKey) void load(true);
    };
    const handleOnline = () => {
      if (activeUserIdRef.current) void load(true);
    };
    window.addEventListener(TIMETABLE_CACHE_EVENT, handleTimetableChange);
    window.addEventListener("storage", handleStorage);
    window.addEventListener("online", handleOnline);
    return () => {
      window.removeEventListener(TIMETABLE_CACHE_EVENT, handleTimetableChange);
      window.removeEventListener("storage", handleStorage);
      window.removeEventListener("online", handleOnline);
    };
  }, [currentUserId, load]);

  // El orden y la forma de ordenar se guardan solo en este dispositivo: no
  // forman parte de los datos academicos del backend.
  useEffect(() => {
    try {
      const storedSort = window.localStorage.getItem(COURSE_SORT_STORAGE_KEY);
      if (isCourseSortMode(storedSort)) setSortMode(storedSort);
      const storedOrder = window.localStorage.getItem(COURSE_ORDER_STORAGE_KEY);
      if (storedOrder) {
        const parsed: unknown = JSON.parse(storedOrder);
        if (Array.isArray(parsed)) {
          setManualOrder(parsed.filter((id): id is string => typeof id === "string"));
        }
      }
    } catch {
      // localStorage puede estar bloqueado por el navegador.
    } finally {
      setSortReady(true);
    }
  }, []);

  useEffect(() => {
    if (!sortReady) return;
    try {
      window.localStorage.setItem(COURSE_SORT_STORAGE_KEY, sortMode);
    } catch {
      // Sin persistencia: la vista sigue funcionando en memoria.
    }
  }, [sortMode, sortReady]);

  useEffect(() => {
    if (!sortReady) return;
    try {
      window.localStorage.setItem(COURSE_ORDER_STORAGE_KEY, JSON.stringify(manualOrder));
    } catch {
      // Sin persistencia: la vista sigue funcionando en memoria.
    }
  }, [manualOrder, sortReady]);

  useEffect(() => {
    if (courses.length === 0) return;
    setManualOrder((previous) => {
      const ids = courses.map((course) => course.id);
      const kept = previous.filter((id) => ids.includes(id));
      const missing = ids.filter((id) => !kept.includes(id));
      if (kept.length === previous.length && missing.length === 0) return previous;
      return [...kept, ...missing];
    });
  }, [courses]);

  const selectedCourse = useMemo(
    () => courses.find((course) => course.id === selectedCourseId) ?? null,
    [courses, selectedCourseId],
  );

  useEffect(() => {
    setTeacherDraft(selectedCourse?.teacher?.trim() ?? "");
  }, [selectedCourse?.id, selectedCourse?.teacher]);

  const summaryByCourse = useMemo(() => {
    const map = new Map<string, GradeSummary["courses"][number]>();
    for (const item of summary?.courses ?? []) {
      if (item.course_id) map.set(item.course_id, item);
    }
    return map;
  }, [summary]);

  const gradesByCourse = useMemo(() => {
    const map = new Map<string, Grade[]>();
    for (const grade of grades) {
      if (!grade.course_id) continue;
      const list = map.get(grade.course_id);
      if (list) list.push(grade);
      else map.set(grade.course_id, [grade]);
    }
    return map;
  }, [grades]);

  const stats = useMemo(() => {
    const gradedCoursesList = courses.filter(
      (course) => summaryByCourse.get(course.id)?.average_percent != null,
    );
    const approvedCourses = gradedCoursesList.filter(
      (course) => (summaryByCourse.get(course.id)?.average_percent ?? 0) >= 50,
    ).length;
    const pendingExams = grades.filter((grade) => grade.is_exam && grade.score === null).length;
    return {
      average: summary?.overall_average_percent ?? null,
      courses: courses.length,
      gradedCourses: gradedCoursesList.length,
      approvedCourses,
      evaluations: grades.length,
      pendingExams,
    };
  }, [courses, grades, summary, summaryByCourse]);

  const needle = query.trim().toLowerCase();
  const unassignedExams = useMemo(
    () => sortExams(grades.filter((grade) =>
      grade.is_exam && !grade.course_id && grade.title.toLowerCase().includes(needle),
    )),
    [grades, needle],
  );

  const filteredCourses = useMemo(() => {
    return courses.filter((course) => {
      const avg = summaryByCourse.get(course.id)?.average_percent ?? null;
      if (statusFilter === "graded" && avg === null) return false;
      if (statusFilter === "risk" && (avg === null || avg >= 55)) return false;
      if (!needle) return true;
      return (
        [course.name, course.teacher, course.code]
          .filter(Boolean)
          .some((value) => String(value).toLowerCase().includes(needle)) ||
        gradesByCourse.get(course.id)?.some((grade) => grade.is_exam && grade.title.toLowerCase().includes(needle))
      );
    });
  }, [courses, gradesByCourse, needle, statusFilter, summaryByCourse]);

  // Primera franja semanal de cada asignatura. Si no hay ninguna, se usa el
  // codigo o el nombre como criterio de desempate.
  const scheduleIndex = useMemo(() => {
    const nameToId = new Map<string, string>();
    for (const course of courses) {
      nameToId.set(course.name.trim().toLowerCase(), course.id);
    }
    const map = new Map<string, number>();
    const activeTimetable =
      currentUserId && loadedTimetableOwnerId === currentUserId ? timetable : [];
    for (const entry of activeTimetable) {
      const courseId =
        entry.course_id ??
        nameToId.get((entry.title ?? "").trim().toLowerCase());
      if (!courseId) continue;
      const value = entry.day_of_week * 1440 + timeToMinutes(entry.start_time);
      const current = map.get(courseId);
      if (current === undefined || value < current) map.set(courseId, value);
    }
    return map;
  }, [courses, currentUserId, loadedTimetableOwnerId, timetable]);

  const visibleCourses = useMemo(() => {
    const list = [...filteredCourses];
    const byName = (a: Course, b: Course) =>
      a.name.localeCompare(b.name, "es", { sensitivity: "base" });

    if (sortMode === "manual") {
      const position = new Map(manualOrder.map((id, index) => [id, index]));
      list.sort(
        (a, b) =>
          (position.get(a.id) ?? Number.MAX_SAFE_INTEGER) -
            (position.get(b.id) ?? Number.MAX_SAFE_INTEGER) || byName(a, b),
      );
    } else if (sortMode === "name") {
      list.sort(byName);
    } else if (sortMode === "average_desc" || sortMode === "average_asc") {
      list.sort((a, b) => {
        const aAverage = summaryByCourse.get(a.id)?.average_percent ?? null;
        const bAverage = summaryByCourse.get(b.id)?.average_percent ?? null;
        if (aAverage === null && bAverage === null) return byName(a, b);
        if (aAverage === null) return 1;
        if (bAverage === null) return -1;
        return sortMode === "average_desc"
          ? bAverage - aAverage || byName(a, b)
          : aAverage - bAverage || byName(a, b);
      });
    } else {
      list.sort((a, b) => {
        const aSlot = scheduleIndex.get(a.id);
        const bSlot = scheduleIndex.get(b.id);
        if (aSlot !== undefined && bSlot !== undefined) {
          return aSlot - bSlot || byName(a, b);
        }
        if (aSlot !== undefined) return -1;
        if (bSlot !== undefined) return 1;
        return (
          (a.code?.trim() || a.name).localeCompare(b.code?.trim() || b.name, "es", {
            sensitivity: "base",
          }) || byName(a, b)
        );
      });
    }

    return list;
  }, [filteredCourses, manualOrder, scheduleIndex, sortMode, summaryByCourse]);

  function handleDragStart(event: React.DragEvent<HTMLDivElement>, courseId: string) {
    setDraggingCourseId(courseId);
    setDragOverCourseId(null);
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", courseId);
  }

  function handleDragOver(event: React.DragEvent<HTMLDivElement>, courseId: string) {
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    if (draggingCourseId && draggingCourseId !== courseId) {
      setDragOverCourseId(courseId);
    }
  }

  /**
   * Guarda el orden visible y conserva al final las asignaturas ocultas por
   * la búsqueda, para que limpiar el filtro no descoloque la lista.
   */
  function applyManualOrder(visibleIds: string[]) {
    setManualOrder((previous) => {
      const allIds = courses.map((course) => course.id);
      const hidden = [
        ...previous.filter((id) => allIds.includes(id) && !visibleIds.includes(id)),
        ...allIds.filter((id) => !visibleIds.includes(id) && !previous.includes(id)),
      ];
      return [...visibleIds, ...hidden];
    });
    setSortMode("manual");
  }

  function handleDrop(event: React.DragEvent<HTMLDivElement>, targetId: string) {
    event.preventDefault();
    const sourceId = draggingCourseId ?? event.dataTransfer.getData("text/plain");
    setDraggingCourseId(null);
    setDragOverCourseId(null);
    if (!sourceId || sourceId === targetId) return;

    const visibleIds = visibleCourses.map((course) => course.id);
    const from = visibleIds.indexOf(sourceId);
    const to = visibleIds.indexOf(targetId);
    if (from < 0 || to < 0) return;
    visibleIds.splice(from, 1);
    visibleIds.splice(to, 0, sourceId);
    applyManualOrder(visibleIds);
  }

  function handleDragEnd() {
    setDraggingCourseId(null);
    setDragOverCourseId(null);
  }

  /** Alternativa táctil y accesible al arrastre (HTML5 DnD no funciona en móvil). */
  function moveCourse(courseId: string, direction: -1 | 1) {
    const visibleIds = visibleCourses.map((course) => course.id);
    const from = visibleIds.indexOf(courseId);
    const to = from + direction;
    if (from < 0 || to < 0 || to >= visibleIds.length) return;
    visibleIds.splice(from, 1);
    visibleIds.splice(to, 0, courseId);
    applyManualOrder(visibleIds);
  }

  const selectedGrades = useMemo(() => {
    if (!selectedCourse) return [];
    return grades
      .filter((grade) => grade.course_id === selectedCourse.id)
      .sort((a, b) => {
        const aDate = a.graded_at ? new Date(a.graded_at).getTime() : 0;
        const bDate = b.graded_at ? new Date(b.graded_at).getTime() : 0;
        return bDate - aDate || b.created_at.localeCompare(a.created_at);
      });
  }, [grades, selectedCourse]);

  const selectedSummary = selectedCourse ? summaryByCourse.get(selectedCourse.id) : undefined;
  const selectedEvolution = useMemo(
    () => buildEvolutionPoints(selectedGrades),
    [selectedGrades],
  );
  const selectedProgressDelta = useMemo(() => {
    if (selectedEvolution.length < 2) return null;
    const delta =
      selectedEvolution[selectedEvolution.length - 1].scoreTen -
      selectedEvolution[0].scoreTen;
    return Math.round(delta * 10) / 10;
  }, [selectedEvolution]);
  const selectedCourseIndex = useMemo(
    () => (selectedCourse ? visibleCourses.findIndex((c) => c.id === selectedCourse.id) : -1),
    [selectedCourse, visibleCourses],
  );
  const showGradeForm = gradeFormOpen ?? selectedGrades.length === 0;

  const closeCourseModal = useCallback(() => {
    setSelectedCourseId(null);
    window.requestAnimationFrame(() => {
      lastTriggerRef.current?.focus();
    });
  }, []);

  const openCourseModal = useCallback((courseId: string, trigger?: HTMLElement | null) => {
    lastTriggerRef.current = trigger ?? (document.activeElement as HTMLElement | null);
    setSelectedCourseId(courseId);
  }, []);

  const openNewCourseModal = useCallback((trigger?: HTMLElement | null) => {
    newCourseTriggerRef.current = trigger ?? (document.activeElement as HTMLElement | null);
    setShowCourseForm(true);
  }, []);

  const closeNewCourseModal = useCallback(() => {
    setShowCourseForm(false);
    window.requestAnimationFrame(() => {
      newCourseTriggerRef.current?.focus();
    });
  }, []);

  useEffect(() => {
    if (!selectedCourseId && !showCourseForm) return;

    const trapFocus = (event: KeyboardEvent, dialog: HTMLElement | null) => {
      if (!dialog) return;
      const focusable = Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((element) => element.offsetParent !== null);

      if (focusable.length === 0) {
        event.preventDefault();
        dialog.focus();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;

      if (!dialog.contains(active)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
        return;
      }

      if (event.shiftKey && (active === first || active === dialog)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (examDialog) return;

      if (event.key === "Escape") {
        if (showCourseForm && !savingCourse) {
          event.preventDefault();
          closeNewCourseModal();
        } else if (selectedCourseId) {
          event.preventDefault();
          closeCourseModal();
        }
        return;
      }

      if (event.key === "Tab") {
        if (showCourseForm) {
          trapFocus(event, newCourseDialogRef.current);
        } else if (selectedCourseId) {
          trapFocus(event, courseDialogRef.current);
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [selectedCourseId, showCourseForm, examDialog, savingCourse, closeCourseModal, closeNewCourseModal]);

  useEffect(() => {
    if (!showCourseForm) return;
    const frame = window.requestAnimationFrame(() => {
      const dialog = newCourseDialogRef.current;
      if (!dialog || dialog.contains(document.activeElement)) return;
      const firstFocusable = dialog.querySelector<HTMLElement>(
        'input:not([disabled]):not([type="hidden"]), button:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      (firstFocusable ?? dialog).focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [showCourseForm]);

  useEffect(() => {
    if (!selectedCourseId || examDialog) return;
    const timer = window.setTimeout(() => {
      const dialog = courseDialogRef.current;
      if (!dialog) return;
      if (dialog.contains(document.activeElement)) return;
      if (showGradeForm) {
        const gradeInput = dialog.querySelector<HTMLElement>(
          '#academic-add-grade input:not([disabled]):not([type="hidden"])',
        );
        (gradeInput ?? modalCloseRef.current ?? dialog).focus();
      } else {
        (modalCloseRef.current ?? dialog).focus();
      }
    }, 60);
    return () => window.clearTimeout(timer);
  }, [selectedCourseId, showGradeForm, examDialog]);

  useEffect(() => {
    const isOpen = Boolean(examDialog);
    if (wasExamDialogOpenRef.current && !isOpen && selectedCourseId) {
      const frame = window.requestAnimationFrame(() => {
        const dialog = courseDialogRef.current;
        if (dialog && !dialog.contains(document.activeElement)) {
          (modalCloseRef.current ?? dialog).focus();
        }
      });
      wasExamDialogOpenRef.current = isOpen;
      return () => window.cancelAnimationFrame(frame);
    }
    wasExamDialogOpenRef.current = isOpen;
  }, [examDialog, selectedCourseId]);

  const resetGradeDraft = useCallback(() => {
    setGradeTitle("");
    setGradeScore("");
    setGradeMax("10");
    setGradeWeight("");
    setGradeDate("");
    setGradeNotes("");
    setGradeClassification({ trimester: null, unit: "" });
    setGradeIsExam(false);
  }, []);

  useEffect(() => {
    setGradeFormOpen(null);
    setGradeError(null);
    resetGradeDraft();
  }, [selectedCourseId, resetGradeDraft]);

  async function createCourse(event: React.FormEvent) {
    event.preventDefault();
    if (!courseName.trim() || savingCourse) return;
    setSavingCourse(true);
    setNotice(null);
    try {
      const created = await api.createCourse({
        name: courseName.trim(),
        teacher: courseTeacher.trim() || null,
        code: courseCode.trim() || undefined,
        color: courseColor,
      });
      setCourses((current) => [...current, created].sort((a, b) => a.name.localeCompare(b.name)));
      setCourseName("");
      setCourseTeacher("");
      setCourseCode("");
      setCourseColor("#0066FF");
      closeNewCourseModal();
      setNotice({ tone: "success", text: "Asignatura creada." });
      await load(true);
    } catch (error) {
      setNotice({ tone: "error", text: errorMessage(error) });
    } finally {
      setSavingCourse(false);
    }
  }

  async function saveTeacher() {
    if (!selectedCourse || savingTeacher) return;
    setSavingTeacher(true);
    setNotice(null);
    try {
      const updated = await api.updateCourse(selectedCourse.id, {
        teacher: teacherDraft.trim() || null,
      });
      setCourses((current) =>
        current.map((course) =>
          course.id === updated.id
            ? { ...course, ...updated, teacher: updated.teacher ?? (teacherDraft.trim() || null) }
            : course,
        ),
      );
      setNotice({ tone: "success", text: "Profesor actualizado." });
    } catch (error) {
      setNotice({ tone: "error", text: errorMessage(error) });
    } finally {
      setSavingTeacher(false);
    }
  }

  async function updateCourseColor(nextColor: string) {
    if (!selectedCourse || !/^#[0-9a-fA-F]{6}$/.test(nextColor)) return;
    try {
      const updated = await api.updateCourse(selectedCourse.id, { color: nextColor });
      setCourses((current) =>
        current.map((course) =>
          course.id === updated.id ? { ...course, ...updated, color: updated.color ?? nextColor } : course,
        ),
      );
      setNotice({ tone: "success", text: "Color de la asignatura actualizado." });
    } catch (error) {
      setNotice({ tone: "error", text: errorMessage(error) });
    }
  }

  async function removeCourse() {
    if (!selectedCourse || deletingCourse) return;
    const isSynced = selectedCourse.source !== "manual";
    const confirmed = window.confirm(
      isSynced
        ? `¿Ocultar "${selectedCourse.name}"? Sus notas se conservarán y no volverá a aparecer al sincronizar.`
        : `¿Eliminar "${selectedCourse.name}"? Las notas asociadas quedarán sin asignatura.`,
    );
    if (!confirmed) return;
    setDeletingCourse(true);
    setNotice(null);
    try {
      await api.deleteCourse(selectedCourse.id);
      setCourses((current) => current.filter((course) => course.id !== selectedCourse.id));
      setSelectedCourseId(null);
      setNotice({
        tone: "success",
        text: isSynced ? "Asignatura ocultada." : "Asignatura eliminada.",
      });
      await load(true);
    } catch (error) {
      setNotice({ tone: "error", text: errorMessage(error) });
    } finally {
      setDeletingCourse(false);
    }
  }

  async function addGrade(event: React.FormEvent) {
    event.preventDefault();
    if (!selectedCourse || !gradeTitle.trim() || savingGrade) return;
    const numbers = gradeNumbers(gradeScore, gradeMax, gradeWeight, gradeIsExam);
    if ("error" in numbers) {
      setGradeError(numbers.error);
      return;
    }
    if (gradeIsExam && !gradeDate) {
      setGradeError("Indica la fecha del examen para verlo en el calendario del planificador.");
      return;
    }
    setSavingGrade(true);
    setGradeError(null);
    setNotice(null);
    try {
      await api.createGrade({
        title: gradeTitle.trim(),
        course_id: selectedCourse.id,
        ...numbers,
        graded_at: gradeDate || null,
        notes: gradeNotes.trim() || null,
        is_exam: gradeIsExam,
        trimester: gradeClassification.trimester,
        unit: gradeClassification.unit.trim() || null,
      });
      resetGradeDraft();
      notifyGradeChange();
      await load(true);
      setNotice({
        tone: "success",
        text: numbers.score === null
          ? gradeIsExam ? "Examen en el calendario, pendiente de nota." : "Evaluación pendiente de nota."
          : gradeIsExam ? "Examen registrado con nota." : "Nota registrada.",
      });
    } catch (error) {
      setGradeError(errorMessage(error));
    } finally {
      setSavingGrade(false);
    }
  }

  async function removeGrade(id: string) {
    await api.deleteGrade(id);
    setGrades((current) => current.filter((grade) => grade.id !== id));
    notifyGradeChange();
    await load(true);
  }

  function handleExamSaved(saved: Grade, message: string) {
    setExamDialog(null);
    setGrades((current) => {
      const exists = current.some((grade) => grade.id === saved.id);
      return exists
        ? current.map((grade) => (grade.id === saved.id ? saved : grade))
        : [...current, saved];
    });
    setNotice({ tone: "success", text: message });
  }

  function handleExamDeleted(id: string) {
    setExamDialog(null);
    setGrades((current) => current.filter((grade) => grade.id !== id));
    setNotice({ tone: "success", text: "Examen eliminado de la media y del calendario." });
  }

  // El inset superior lo aporta el <main> del AppShell; aquí solo van los
  // márgenes laterales e inferiores para aprovechar el ancho completo en 2K.
  return (
    <motion.div
      variants={staggerVariants}
      initial="hidden"
      animate="visible"
      data-academics-density={density}
      className={cn(styles.academics, "mx-auto w-full space-y-5 px-4 pb-12 pt-2 sm:px-6 lg:px-8")}
    >
      <PageHeader
        title="Académico"
        subtitle={
          isDetailed
            ? `${stats.evaluations} ${stats.evaluations === 1 ? "evaluación registrada" : "evaluaciones registradas"}${stats.pendingExams > 0 ? ` · ${stats.pendingExams} ${stats.pendingExams === 1 ? "examen pendiente" : "exámenes pendientes"}` : ""}`
            : undefined
        }
        actions={
          <Button
            onClick={(event) => openNewCourseModal(event.currentTarget)}
            className={cn(styles.primary, "h-8 px-3 text-[12.5px]")}
          >
            <Plus className="h-4 w-4" /> Nueva asignatura
          </Button>
        }
      />

      {/* Indicadores académicos reales en franja compacta */}
      <motion.section
        variants={itemVariants}
        aria-label="Resumen académico"
        className="ws-surface overflow-hidden"
      >
        <div className={cn(
          "grid divide-black/[0.06] sm:grid-cols-3 sm:divide-x sm:divide-y-0 dark:divide-white/[0.08]",
          !courses.length && grades.some((grade) => grade.is_exam)
            ? "grid-cols-3 divide-x max-sm:[&>div]:px-2"
            : "grid-cols-1 divide-y",
        )}>
          <div className="px-4 py-3 sm:px-5">
            <p className="text-[12px] font-medium text-muted-foreground">
              Media global
            </p>
            <p
              className={cn(
                "mt-1 text-[22px] font-semibold leading-none tracking-[-0.03em] tabular-nums",
                stats.average === null
                  ? "text-muted-foreground"
                  : "text-foreground",
              )}
            >
              {stats.average === null ? (
                "—"
              ) : allowEntryMotion ? (
                <AnimatedCounter value={stats.average / 10} decimals={1} />
              ) : (
                gradeOverTen(stats.average)
              )}
            </p>
          </div>

          <div className="px-4 py-3 sm:px-5">
            <p className="text-[12px] font-medium text-muted-foreground">
              Asignaturas
            </p>
            <p className="mt-1 text-[22px] font-semibold leading-none tracking-[-0.03em] tabular-nums text-foreground">
              {allowEntryMotion ? (
                <AnimatedCounter value={stats.courses} />
              ) : (
                stats.courses
              )}
            </p>
          </div>

          <div className="px-4 py-3 sm:px-5">
            <p className="text-[12px] font-medium text-muted-foreground">
              Aprobadas
            </p>
            <div className="mt-1 flex items-center gap-2">
              <p
                className={cn(
                  "text-[22px] font-semibold leading-none tracking-[-0.03em] tabular-nums",
                  stats.gradedCourses === 0
                    ? "text-muted-foreground"
                    : "text-foreground",
                )}
              >
                {stats.gradedCourses === 0
                  ? "—"
                  : `${stats.approvedCourses} de ${stats.gradedCourses}`}
              </p>
              {stats.gradedCourses > 0 && stats.approvedCourses === stats.gradedCourses && (
                <CheckCircle2
                  className="h-4 w-4 shrink-0 text-[#28A745] dark:text-[#34C759]"
                  aria-hidden="true"
                />
              )}
            </div>
            {stats.courses > stats.gradedCourses ? (
              <p className="mt-1 text-[11px] tabular-nums text-muted-foreground">
                {stats.courses - stats.gradedCourses} sin evaluar
              </p>
            ) : null}
          </div>
        </div>
      </motion.section>

      {notice && (
        <motion.div
          variants={itemVariants}
          className={cn(
            "flex items-start gap-2 rounded-xl border px-4 py-2.5 text-[12.5px] backdrop-blur-xl",
            notice.tone === "success"
              ? "border-[#28A745]/25 bg-[#28A745]/10 text-[#1a7f3a] dark:border-[#34C759]/25 dark:text-[#7ee69a]"
              : "border-rose-400/35 bg-rose-500/10 text-rose-700 dark:border-rose-400/25 dark:text-rose-200",
          )}
        >
          <span className="min-w-0 flex-1">{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            aria-label="Cerrar aviso"
            className="rounded-md p-0.5 opacity-70 transition-opacity hover:opacity-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </motion.div>
      )}

      {/* Barra de búsqueda, filtros rápidos y ordenación */}
      <motion.section variants={itemVariants} className="space-y-3">
        <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2.5">
            <label className="relative min-w-[200px] flex-1 sm:max-w-md">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Buscar asignatura, profesor o examen"
                className="h-8 rounded-[7px] pl-8 text-[12.5px]"
                aria-label="Buscar asignatura, profesor o examen"
              />
            </label>

            {courses.length > 0 ? (
              <SegmentedControl
                ariaLabel="Filtrar asignaturas por estado"
                layoutId="academics-status-filter"
                value={statusFilter}
                onChange={setStatusFilter}
                options={[
                  { value: "all" as CourseStatusFilter, label: "Todas" },
                  { value: "graded" as CourseStatusFilter, label: "Con notas" },
                  { value: "risk" as CourseStatusFilter, label: "En riesgo" },
                ]}
              />
            ) : null}
          </div>

          <div className={cn("flex-wrap items-center gap-2", courses.length ? "flex" : "hidden")}>
            <SelectMenu
              value={sortMode}
              onValueChange={(value) => setSortMode(value as CourseSortMode)}
              options={COURSE_SORT_OPTIONS}
              ariaLabel="Ordenar asignaturas"
              triggerClassName="min-w-[13rem]"
            />

            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-pressed={sortMode === "manual"}
              onClick={() => setSortMode((current) => (current === "manual" ? "name" : "manual"))}
              className={cn(
                styles.secondary,
                "h-8 px-2.5 text-[12px]",
                sortMode === "manual" && "bg-black/[0.08] font-semibold dark:bg-white/[0.14]",
              )}
            >
              <GripVertical className="h-3.5 w-3.5" />
              Orden manual
            </Button>
          </div>
        </div>

        {courses.length > 0 && sortMode === "manual" && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--ws-border)] bg-white/55 px-3 py-2 text-[11.5px] text-muted-foreground backdrop-blur-xl dark:bg-white/[0.04]">
            <span className="flex items-center gap-1.5">
              <GripVertical className="h-3.5 w-3.5 shrink-0 opacity-70" />
              Arrastra las tarjetas o usa las flechas para cambiar el orden.
            </span>
            <span className="text-[11px] opacity-80">
              Guardado en este dispositivo
            </span>
          </div>
        )}

        {!loading && unassignedExams.length > 0 && (
          <section aria-label="Exámenes sin asignatura" className="ws-surface p-3 sm:p-4">
            <h2 className="mb-1 text-sm font-semibold">Exámenes sin asignatura ({unassignedExams.length})</h2>
            <div className="max-h-64 divide-y divide-border overflow-y-auto">
              {unassignedExams.map((exam) => (
                <button
                  key={exam.id}
                  type="button"
                  onClick={() => setExamDialog({ mode: "edit", exam })}
                  className="flex w-full items-center justify-between gap-3 rounded-lg px-1 py-2.5 text-left hover:bg-black/[0.04] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary dark:hover:bg-white/[0.06]"
                >
                  <span className="min-w-0">
                    <span className="block text-sm font-medium [overflow-wrap:anywhere]">{exam.title}</span>
                    <span className="block text-xs text-muted-foreground">
                      {formatExamDate(exam)} · {exam.score === null ? "Pendiente de nota" : formatExamScore(exam.score, exam.max_score)}
                    </span>
                  </span>
                  <span className="text-[13px] font-medium text-primary">Editar</span>
                </button>
              ))}
            </div>
          </section>
        )}

        {/* Cuadrícula de asignaturas */}
        {loading ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
            {[0, 1, 2, 3, 4, 5].map((item) => (
              <div
                key={item}
                className={cn(
                  "animate-pulse rounded-xl border border-[var(--ws-border)] bg-white/50 dark:bg-white/[0.03]",
                  isDetailed ? "h-40" : "h-28",
                )}
              />
            ))}
          </div>
        ) : visibleCourses.length === 0 && unassignedExams.length === 0 ? (
          <div className="ws-surface flex flex-col items-center justify-center px-6 py-12 text-center">
            <GraduationCap className="h-8 w-8 text-muted-foreground/45" />
            <p className="mt-3 text-[14px] font-semibold text-foreground">
              {needle || statusFilter !== "all"
                ? "No se encontraron asignaturas ni exámenes"
                : "No hay asignaturas que mostrar"}
            </p>
            <p className="mt-1 max-w-sm text-[12.5px] text-muted-foreground">
              {statusFilter !== "all"
                ? "Cambia el filtro rápido o limpia la búsqueda para ver todas tus asignaturas."
                : "Crea una asignatura o limpia la búsqueda para ver tus materias activas."}
            </p>
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
            {visibleCourses.map((course, index) => {
              const courseSummary = summaryByCourse.get(course.id);
              const average = courseSummary?.average_percent ?? null;
              const courseGrades = gradesByCourse.get(course.id) ?? [];
              const totalCount = courseGrades.length;
              const pendingExamsCount = courseGrades.filter(
                (grade) => grade.is_exam && grade.score === null,
              ).length;
              const evolutionPoints = isDetailed ? buildEvolutionPoints(courseGrades) : [];
              const color = course.color?.trim() || "#0066FF";
              const displayCode = formatCourseCodeForDisplay(course.code);

              return (
                <div
                  key={course.id}
                  draggable
                  onDragStart={(event) => handleDragStart(event, course.id)}
                  onDragOver={(event) => handleDragOver(event, course.id)}
                  onDragLeave={() =>
                    setDragOverCourseId((current) => (current === course.id ? null : current))
                  }
                  onDrop={(event) => handleDrop(event, course.id)}
                  onDragEnd={handleDragEnd}
                  className={cn(
                    "relative flex h-full flex-col rounded-xl transition-[opacity,transform] duration-150",
                    draggingCourseId === course.id && "opacity-45",
                    dragOverCourseId === course.id && "scale-[0.985]",
                  )}
                >
                  {sortMode === "manual" && (
                    <div className="mb-1.5 flex items-center justify-between gap-2 px-0.5">
                      <span className="text-[10.5px] font-medium text-muted-foreground">
                        Posición {index + 1}
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          draggable={false}
                          onClick={() => moveCourse(course.id, -1)}
                          disabled={index === 0}
                          aria-label={`Mover ${course.name} hacia arriba`}
                          title="Mover hacia arriba"
                          className={cn(styles.secondary, "flex h-6 w-6 items-center justify-center border disabled:cursor-not-allowed max-md:h-11 max-md:w-11")}
                        >
                          <ArrowUp className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          draggable={false}
                          onClick={() => moveCourse(course.id, 1)}
                          disabled={index === visibleCourses.length - 1}
                          aria-label={`Mover ${course.name} hacia abajo`}
                          title="Mover hacia abajo"
                          className={cn(styles.secondary, "flex h-6 w-6 items-center justify-center border disabled:cursor-not-allowed max-md:h-11 max-md:w-11")}
                        >
                          <ArrowDown className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={(event) => openCourseModal(course.id, event.currentTarget)}
                    className={cn(
                      styles.card,
                      "ws-surface group relative flex w-full flex-1 flex-col justify-between p-4 text-left transition-[transform,border-color,background-color] duration-150 hover:bg-black/[0.015] dark:hover:bg-white/[0.02]",
                      allowPanelMotion && "hover:-translate-y-0.5",
                    )}
                  >
                    <div className="flex w-full items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-start gap-2">
                          <span
                            aria-hidden="true"
                            className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full"
                            style={{ backgroundColor: color }}
                          />
                          <p className="line-clamp-2 text-[14.5px] font-semibold leading-snug tracking-[-0.015em] text-foreground">
                            {course.name}
                          </p>
                        </div>
                        <p className="mt-1 pl-[18px] text-[12px] text-muted-foreground">
                          {totalCount === 0
                            ? "Sin evaluaciones"
                            : `${totalCount} ${totalCount === 1 ? "evaluación" : "evaluaciones"}`}
                        </p>
                      </div>

                      <ProgressRing
                        value={average}
                        size={56}
                        stroke={4.5}
                        allowMotion={allowPanelMotion}
                        duration={ringDuration}
                      />
                    </div>

                    {isDetailed && (
                      <div className="mt-3 flex w-full flex-col gap-2 border-t border-[var(--ws-border)] pt-3">
                        <div className="h-12 w-full">
                          {evolutionPoints.length >= 2 ? (
                            <EvolutionChart
                              points={evolutionPoints}
                              color={color}
                              variant="compact"
                              allowMotion={allowPanelMotion}
                              duration={chartDuration}
                            />
                          ) : (
                            <div
                              data-evolution-empty
                              className="flex h-full w-full items-center justify-between rounded-[7px] bg-black/[0.02] px-2.5 text-[11px] text-muted-foreground dark:bg-white/[0.025]"
                            >
                              <span className="truncate">Sin evolución aún</span>
                              <span className="shrink-0 tabular-nums">—</span>
                            </div>
                          )}
                        </div>

                        <div className="flex h-5 w-full items-center justify-between gap-2 text-[11.5px] text-muted-foreground">
                          <span className="flex min-w-0 flex-1 items-center gap-1.5 truncate">
                            <UserRound className="h-3 w-3 shrink-0 opacity-70" />
                            <span className="truncate">
                              {course.teacher?.trim() || "Sin profesor asignado"}
                            </span>
                            {displayCode ? (
                              <span className="shrink-0 opacity-75">
                                · {displayCode}
                              </span>
                            ) : null}
                          </span>

                          {pendingExamsCount > 0 ? (
                            <span className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[#FF3B30]/20 bg-[#FF3B30]/10 px-1.5 py-0.5 text-[10.5px] font-medium text-[#DC2626] dark:text-[#FF6961]">
                              <CalendarClock className="h-3 w-3" />
                              {pendingExamsCount}{" "}
                              {pendingExamsCount === 1 ? "examen" : "exámenes"}
                            </span>
                          ) : null}
                        </div>
                      </div>
                    )}
                  </button>

                  {dragOverCourseId === course.id && (
                    <span
                      className="pointer-events-none absolute inset-0 rounded-xl ring-2 ring-primary/70"
                      aria-hidden="true"
                    />
                  )}
                </div>
              );
            })}
          </div>
        )}
      </motion.section>

      {/* Modal: Nueva asignatura */}
      <AnimatePresence>
        {showCourseForm && (
          <motion.div
            key="new-course-backdrop"
            initial={allowPanelMotion ? { opacity: 0 } : false}
            animate={{ opacity: 1 }}
            exit={allowPanelMotion ? { opacity: 0 } : undefined}
            transition={{ duration: allowPanelMotion ? modalDuration : 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-sm"
            onClick={() => !savingCourse && closeNewCourseModal()}
          >
            <motion.form
              ref={newCourseDialogRef}
              key="new-course-dialog"
              role="dialog"
              aria-modal="true"
              aria-labelledby="new-course-title"
              tabIndex={-1}
              initial={allowPanelMotion ? { opacity: 0, y: 12, scale: 0.98 } : false}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={
                allowPanelMotion
                  ? { opacity: 0, y: 8, scale: 0.98, transition: { duration: modalExitDuration } }
                  : undefined
              }
              transition={{ duration: modalDuration, ease: [0.22, 1, 0.36, 1] }}
              onSubmit={createCourse}
              onClick={(event) => event.stopPropagation()}
              className="w-full max-w-lg border p-5 backdrop-blur-2xl"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-[11px] font-medium text-slate-500 dark:text-white/50">
                    Académico
                  </p>
                  <h2
                    id="new-course-title"
                    className="mt-0.5 text-[19px] font-semibold tracking-[-0.025em] text-slate-900 dark:text-white/95"
                  >
                    Nueva asignatura
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={closeNewCourseModal}
                  disabled={savingCourse}
                  className={cn(styles.icon, "p-1.5 max-md:h-11 max-md:w-11")}
                  aria-label="Cerrar"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="mt-4 space-y-3">
                <label className="block">
                  <span className="text-[11.5px] font-medium text-slate-600 dark:text-white/60">
                    Nombre
                  </span>
                  <Input
                    value={courseName}
                    onChange={(event) => setCourseName(event.target.value)}
                    placeholder="Matemáticas"
                    required
                    autoFocus
                    maxLength={500}
                    className="mt-1 rounded-lg"
                  />
                </label>
                <label className="block">
                  <span className="text-[11.5px] font-medium text-slate-600 dark:text-white/60">
                    Profesor/a
                  </span>
                  <Input
                    value={courseTeacher}
                    onChange={(event) => setCourseTeacher(event.target.value)}
                    placeholder="Nombre del profesor"
                    maxLength={200}
                    className="mt-1 rounded-lg"
                  />
                </label>
                <div className="grid gap-3 sm:grid-cols-[1fr_92px]">
                  <label className="block">
                    <span className="text-[11.5px] font-medium text-slate-600 dark:text-white/60">
                      Código (opcional)
                    </span>
                    <Input
                      value={courseCode}
                      onChange={(event) => setCourseCode(event.target.value)}
                      placeholder="MAT-101"
                      maxLength={120}
                      className="mt-1 rounded-lg"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[11.5px] font-medium text-slate-600 dark:text-white/60">
                      Color
                    </span>
                    <input
                      type="color"
                      value={courseColor}
                      onChange={(event) => setCourseColor(event.target.value)}
                      className="mt-1 h-9 w-full cursor-pointer border p-1"
                      aria-label="Color de la asignatura"
                    />
                  </label>
                </div>
              </div>

              <div className="mt-5 flex justify-end gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  onClick={closeNewCourseModal}
                  disabled={savingCourse}
                  className="rounded-lg"
                >
                  Cancelar
                </Button>
                <Button
                  type="submit"
                  disabled={!courseName.trim() || savingCourse}
                  className="rounded-lg"
                >
                  {savingCourse ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Plus className="h-4 w-4" />
                  )}
                  Crear asignatura
                </Button>
              </div>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Modal central: Detalle de asignatura */}
      <AnimatePresence>
        {selectedCourse && (
          <motion.div
            key="course-detail-backdrop"
            initial={allowPanelMotion ? { opacity: 0 } : false}
            animate={{ opacity: 1 }}
            exit={allowPanelMotion ? { opacity: 0 } : undefined}
            transition={{ duration: allowPanelMotion ? modalDuration : 0 }}
            className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-950/45 p-3 backdrop-blur-sm sm:items-center sm:p-6"
            onClick={closeCourseModal}
          >
            <motion.div
              ref={courseDialogRef}
              key={selectedCourse.id}
              role="dialog"
              aria-modal="true"
              aria-labelledby="course-detail-title"
              tabIndex={-1}
              initial={allowPanelMotion ? { opacity: 0, y: 12, scale: 0.985 } : false}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={
                allowPanelMotion
                  ? { opacity: 0, y: 8, scale: 0.985, transition: { duration: modalExitDuration } }
                  : undefined
              }
              transition={{ duration: modalDuration, ease: [0.22, 1, 0.36, 1] }}
              className="my-4 flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden border backdrop-blur-2xl"
              onClick={(event) => event.stopPropagation()}
            >
              {/* Cabecera del modal */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/[0.07] px-3 py-2.5 min-[390px]:px-5 sm:gap-3 sm:py-4 dark:border-white/[0.09]">
                <div className={cn("flex min-w-0 items-center gap-3", visibleCourses.length > 1 ? "basis-full sm:flex-1" : "flex-1")}>
                  <span
                    className="hidden h-11 w-11 shrink-0 items-center justify-center rounded-xl border min-[390px]:flex"
                    style={{
                      backgroundColor: `${selectedCourse.color || "#0066FF"}18`,
                      borderColor: `${selectedCourse.color || "#0066FF"}30`,
                      color: selectedCourse.color || "#0066FF",
                    }}
                  >
                    <BookOpen className="h-5 w-5" />
                  </span>
                  <div className="min-w-0">
                    <h2
                      id="course-detail-title"
                      title={selectedCourse.name}
                      className="line-clamp-2 break-words text-[17px] font-semibold leading-tight tracking-[-0.025em] text-slate-900 min-[390px]:text-[19px] dark:text-white/95"
                    >
                      {selectedCourse.name}
                    </h2>
                    <p className="mt-0.5 flex items-center gap-1.5 truncate text-[12px] text-slate-500 dark:text-white/45">
                      <UserRound className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">
                        {selectedCourse.teacher?.trim() || "Sin profesor asignado"}
                      </span>
                      {formatCourseCodeForDisplay(selectedCourse.code) ? ` · ${formatCourseCodeForDisplay(selectedCourse.code)}` : ""}
                    </p>
                  </div>
                </div>

                <div className={cn("flex items-center gap-2.5", visibleCourses.length > 1 && "max-sm:w-full max-sm:justify-between")}>
                  <ProgressRing
                    value={selectedSummary?.average_percent ?? null}
                    size={58}
                    stroke={5}
                    allowMotion={allowPanelMotion}
                    duration={ringDuration}
                  />

                  {visibleCourses.length > 1 && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          if (selectedCourseIndex > 0) {
                            setSelectedCourseId(visibleCourses[selectedCourseIndex - 1].id);
                          }
                        }}
                        disabled={selectedCourseIndex <= 0}
                        aria-label="Asignatura anterior"
                        className={cn(styles.secondary, "flex h-8 w-8 items-center justify-center border max-md:h-11 max-md:w-11")}
                      >
                        <ChevronLeft className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (
                            selectedCourseIndex >= 0 &&
                            selectedCourseIndex < visibleCourses.length - 1
                          ) {
                            setSelectedCourseId(visibleCourses[selectedCourseIndex + 1].id);
                          }
                        }}
                        disabled={
                          selectedCourseIndex < 0 ||
                          selectedCourseIndex >= visibleCourses.length - 1
                        }
                        aria-label="Asignatura siguiente"
                        className={cn(styles.secondary, "flex h-8 w-8 items-center justify-center border max-md:h-11 max-md:w-11")}
                      >
                        <ChevronRight className="h-4 w-4" />
                      </button>
                    </div>
                  )}

                  <button
                    ref={modalCloseRef}
                    type="button"
                    onClick={closeCourseModal}
                    className={cn(styles.icon, "h-8 w-8 max-md:h-11 max-md:w-11")}
                    aria-label="Cerrar asignatura"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {/* Cuerpo desplazable del modal */}
              <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3 min-[390px]:p-5">
                <GradeGoal grades={selectedGrades} />
                {/* Resumen compacto + evolución real (en detallada) */}
                <div
                  className={cn(
                    "grid gap-4",
                    isDetailed && selectedEvolution.length >= 2
                      ? "lg:grid-cols-[minmax(0,1fr)_280px]"
                      : "grid-cols-1",
                  )}
                >
                  {isDetailed && selectedEvolution.length >= 2 && (
                    <section
                      aria-label="Evolución de la nota"
                      className="rounded-xl border border-black/[0.07] bg-white/60 p-4 dark:border-white/[0.08] dark:bg-white/[0.03]"
                    >
                      <div className="mb-2 flex items-center justify-between gap-2">
                        <h3 className="text-[13px] font-semibold text-slate-800 dark:text-white/90">
                          Evolución de la nota
                        </h3>
                        {selectedProgressDelta !== null && (
                          <span
                            className={cn(
                              "inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium tabular-nums",
                              selectedProgressDelta >= 0
                                ? "bg-[#28A745]/10 text-[#1a7f3a] dark:text-[#7ee69a]"
                                : "bg-rose-500/10 text-rose-700 dark:text-rose-300",
                            )}
                          >
                            {selectedProgressDelta >= 0 ? (
                              <TrendingUp className="h-3 w-3" />
                            ) : (
                              <TrendingDown className="h-3 w-3" />
                            )}
                            {selectedProgressDelta > 0
                              ? `+${selectedProgressDelta.toFixed(1)}`
                              : selectedProgressDelta.toFixed(1)}
                          </span>
                        )}
                      </div>
                      <EvolutionChart
                        points={selectedEvolution}
                        color={selectedCourse.color?.trim() || "#0066FF"}
                        variant="full"
                        allowMotion={allowPanelMotion}
                        duration={chartDuration}
                      />
                    </section>
                  )}

                  <div className="flex flex-col justify-between gap-3 rounded-xl border border-black/[0.07] bg-white/60 p-4 dark:border-white/[0.08] dark:bg-white/[0.03]">
                    <div className="grid grid-cols-3 gap-2 text-center">
                      <div>
                        <p className="text-[10.5px] text-slate-500 dark:text-white/45">
                          Evaluaciones
                        </p>
                        <p className="mt-0.5 text-[17px] font-semibold tabular-nums text-slate-900 dark:text-white">
                          {selectedGrades.length}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10.5px] text-slate-500 dark:text-white/45">
                          Calificadas
                        </p>
                        <p className="mt-0.5 text-[17px] font-semibold tabular-nums text-slate-900 dark:text-white">
                          {selectedGrades.filter((grade) => grade.percentage !== null).length}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10.5px] text-slate-500 dark:text-white/45">
                          Pendientes
                        </p>
                        <p className="mt-0.5 text-[17px] font-semibold tabular-nums text-slate-900 dark:text-white">
                          {selectedGrades.filter((grade) => grade.percentage === null).length}
                        </p>
                      </div>
                    </div>

                    {selectedSummary?.total_weight ? (
                      <p className="text-center text-[11px] text-slate-500 dark:text-white/45">
                        Peso acumulado: {selectedSummary.total_weight}%
                      </p>
                    ) : null}

                    <div className="border-t border-black/[0.06] pt-3 dark:border-white/[0.08]">
                      <p className="text-[11px] font-medium text-slate-500 dark:text-white/50">
                        Profesor/a
                      </p>
                      <div className="mt-1.5 flex gap-2">
                        <Input
                          value={teacherDraft}
                          onChange={(event) => setTeacherDraft(event.target.value)}
                          placeholder="Nombre del profesor"
                          maxLength={200}
                          className="h-8 rounded-lg text-[12.5px]"
                          aria-label="Profesor de la asignatura"
                        />
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          onClick={() => void saveTeacher()}
                          disabled={savingTeacher}
                          className={cn(styles.secondary, "h-8 shrink-0 px-3")}
                        >
                          {savingTeacher ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            "Guardar"
                          )}
                        </Button>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Acciones de evaluación + formulario */}
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      aria-expanded={showGradeForm}
                      aria-controls="academic-add-grade"
                      disabled={savingGrade}
                      onClick={() => setGradeFormOpen(!showGradeForm)}
                      className={styles.secondary}
                    >
                      {showGradeForm ? "Plegar formulario" : "Añadir nota"}
                    </Button>

                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-black/[0.08] px-2.5 py-1 text-[12px] font-medium text-slate-700 hover:bg-black/[0.04] dark:border-white/[0.1] dark:text-white/80 dark:hover:bg-white/[0.06]">
                      <span>Color</span>
                      <input
                        type="color"
                        aria-label="Color de la asignatura"
                        value={selectedCourse.color || "#0066FF"}
                        onChange={(event) => void updateCourseColor(event.target.value)}
                        className="h-5 w-5 cursor-pointer rounded border-0 bg-transparent p-0"
                      />
                    </label>

                    <button
                      type="button"
                      onClick={() => void removeCourse()}
                      disabled={deletingCourse}
                      className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12px] font-medium text-rose-600 transition-colors hover:bg-rose-500/10 disabled:opacity-50 dark:text-rose-300 dark:hover:bg-rose-500/15"
                    >
                      {deletingCourse ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="h-3.5 w-3.5" />
                      )}
                      {selectedCourse.source !== "manual" ? "Ocultar asignatura" : "Eliminar asignatura"}
                    </button>
                  </div>

                  <div id="academic-add-grade" hidden={!showGradeForm}>
                    {showGradeForm && (
                      <form
                        onSubmit={addGrade}
                        className="rounded-xl border border-black/[0.07] bg-white/65 p-4 dark:border-white/[0.09] dark:bg-white/[0.03]"
                      >
                        <h3 className="text-[13.5px] font-semibold text-slate-800 dark:text-white/90">
                          Añadir nota
                        </h3>
                        <div className="mt-3 grid gap-2.5 md:grid-cols-2">
                          <label className="block sm:col-span-2">
                            <span className="text-[11px] font-medium text-slate-500 dark:text-white/50">
                              Examen, trabajo o práctica
                            </span>
                            <Input
                              value={gradeTitle}
                              onChange={(event) => setGradeTitle(event.target.value)}
                              placeholder="Parcial 1"
                              autoFocus
                              required
                              maxLength={300}
                              className="mt-1 rounded-lg"
                            />
                          </label>
                          <label className="block">
                            <span className="text-[11px] font-medium text-slate-500 dark:text-white/50">
                              Nota
                            </span>
                            <Input
                              inputMode="decimal"
                              value={gradeScore}
                              onChange={(event) => setGradeScore(event.target.value)}
                              placeholder="8,5"
                              className="mt-1 rounded-lg"
                            />
                          </label>
                          <label className="block">
                            <span className="text-[11px] font-medium text-slate-500 dark:text-white/50">
                              Sobre
                            </span>
                            <Input
                              inputMode="decimal"
                              required
                              value={gradeMax}
                              onChange={(event) => setGradeMax(event.target.value)}
                              className="mt-1 rounded-lg"
                            />
                          </label>
                          <label className="block">
                            <span className="text-[11px] font-medium text-slate-500 dark:text-white/50">
                              Peso / porcentaje
                            </span>
                            <Input
                              inputMode="decimal"
                              value={gradeWeight}
                              onChange={(event) => setGradeWeight(event.target.value)}
                              placeholder="30"
                              className="mt-1 rounded-lg"
                            />
                          </label>
                          <label className="block">
                            <span className="text-[11px] font-medium text-slate-500 dark:text-white/50">
                              Fecha {gradeIsExam && <span className="text-[#d92b22]">*</span>}
                            </span>
                            <Input
                              type="date"
                              value={gradeDate}
                              onChange={(event) => setGradeDate(event.target.value)}
                              className="mt-1 rounded-lg"
                            />
                          </label>
                          <div className="sm:col-span-2">
                            <GradeClassificationFields
                              value={gradeClassification}
                              onChange={setGradeClassification}
                              units={Array.from(
                                new Set(
                                  selectedGrades
                                    .map((g) => g.unit)
                                    .filter((v): v is string => !!v),
                                ),
                              ).sort()}
                              disabled={savingGrade}
                            />
                          </div>
                          <label className="block sm:col-span-2">
                            <span className="text-[11px] font-medium text-slate-500 dark:text-white/50">
                              Notas (opcional)
                            </span>
                            <Input
                              value={gradeNotes}
                              onChange={(event) => setGradeNotes(event.target.value)}
                              placeholder="Comentarios para repasar"
                              maxLength={500}
                              className="mt-1 rounded-lg"
                            />
                          </label>
                          <div className="flex items-center justify-between gap-3 rounded-xl border border-black/[0.07] bg-white/55 px-3 py-2.5 sm:col-span-2 dark:border-white/[0.08] dark:bg-white/[0.03]">
                            <div className="flex min-w-0 items-start gap-2">
                              <CalendarClock className="mt-0.5 h-4 w-4 shrink-0 text-[#DC2626] dark:text-[#FF453A]" />
                              <div>
                                <p className="text-[11.5px] font-semibold text-slate-700 dark:text-white/80">
                                  Es un examen
                                </p>
                                <p className="mt-0.5 text-[10.5px] leading-4 text-slate-500 dark:text-white/45">
                                  Aparecerá destacado en el calendario del planificador y podrás
                                  registrar la nota desde allí.
                                </p>
                              </div>
                            </div>
                            <Switch
                              checked={gradeIsExam}
                              onCheckedChange={setGradeIsExam}
                              aria-label="Es un examen"
                            />
                          </div>
                        </div>
                        {gradeError && (
                          <p role="alert" className="mt-3 text-xs text-destructive">
                            {gradeError}
                          </p>
                        )}
                        <div className="mt-3 flex justify-end">
                          <Button
                            type="submit"
                            size="sm"
                            disabled={!gradeTitle.trim() || savingGrade}
                            className="rounded-lg"
                          >
                            {savingGrade ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Plus className="h-3.5 w-3.5" />
                            )}
                            {gradeIsExam ? "Registrar examen" : "Registrar"}
                          </Button>
                        </div>
                      </form>
                    )}
                  </div>
                </div>

                {/* Notas agrupadas por trimestre y unidad */}
                <GradeGroups
                  grades={selectedGrades}
                  terms={selectedSummary?.terms}
                  onSaved={() => {
                    notifyGradeChange();
                    void load(true);
                  }}
                  onEditExam={(grade) => setExamDialog({ mode: "edit", exam: grade })}
                  onDelete={removeGrade}
                />
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <ExamDialog
        open={Boolean(examDialog)}
        mode={examDialog?.mode ?? "edit"}
        exam={examDialog?.exam ?? null}
        courses={courses}
        defaultDate={localDateKey()}
        onClose={() => setExamDialog(null)}
        onSaved={handleExamSaved}
        onDeleted={handleExamDeleted}
      />
    </motion.div>
  );
}
