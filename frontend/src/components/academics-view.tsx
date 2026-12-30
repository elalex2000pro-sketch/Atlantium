"use client";
import { gradeNumbers } from "@/lib/grade-input";
import { GradeClassificationFields, type GradeClassification } from "@/components/grade-classification-fields";

import { AnimatePresence, motion } from "framer-motion";
import { useSearchParams } from "next/navigation";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CalendarClock,
  CheckCircle2,
  GraduationCap,
  GripVertical,
  Loader2,
  Plus,
  Search,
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
import { api } from "@/lib/api";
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
import { readStorageJson, readStorageString, writeStorageJson, writeStorageString } from "@/lib/safe-storage";
import type { Course, Grade, GradeSummary, TimetableEntry } from "@/lib/types";
import { cn } from "@/lib/utils";

import styles from "./academics-view.module.css";

import {
  COURSE_ORDER_STORAGE_KEY,
  COURSE_SORT_OPTIONS,
  COURSE_SORT_STORAGE_KEY,
  buildEvolutionPoints,
  createSectionItem,
  createSectionStagger,
  errorMessage,
  formatDate,
  gradeOverTen,
  isCourseSortMode,
  localDateKey,
  timeToMinutes,
  toneForAverage,
  type CourseSortMode,
  type CourseStatusFilter,
  type Notice,
} from "./academics/academics-helpers";
import { CourseCard } from "./academics/course-card";
import { CourseDetailModal, NewCourseModal } from "./academics/course-modals";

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
    const storedSort = readStorageString(COURSE_SORT_STORAGE_KEY);
    if (isCourseSortMode(storedSort)) setSortMode(storedSort);
    const parsed = readStorageJson<unknown>(COURSE_ORDER_STORAGE_KEY, null);
    if (Array.isArray(parsed)) {
      setManualOrder(parsed.filter((id): id is string => typeof id === "string"));
    }
    setSortReady(true);
  }, []);

  useEffect(() => {
    if (!sortReady) return;
    writeStorageString(COURSE_SORT_STORAGE_KEY, sortMode);
  }, [sortMode, sortReady]);

  useEffect(() => {
    if (!sortReady) return;
    writeStorageJson(COURSE_ORDER_STORAGE_KEY, manualOrder);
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

  const params = useSearchParams();
  useEffect(() => {
    const id = params.get("course");
    if (!id || loading || !currentUserId) return;
    const url = new URL(window.location.href);
    url.searchParams.delete("course");
    window.history.replaceState(null, "", url);
    if (courses.some(course => course.id === id)) {
      openCourseModal(id);
    } else {
      setNotice({ tone: "error", text: "Esta asignatura ya no está disponible en tu cuenta." });
    }
  }, [courses, currentUserId, loading, openCourseModal, params]);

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
        className="ws-surface reading-surface overflow-hidden"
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
          <div data-entry-pending className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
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
          <div data-course-grid className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
            {visibleCourses.map((course, index) => (
              <CourseCard
                key={course.id}
                course={course}
                index={index}
                totalCourses={visibleCourses.length}
                courseSummary={summaryByCourse.get(course.id)}
                courseGrades={gradesByCourse.get(course.id) ?? []}
                isDetailed={isDetailed}
                sortMode={sortMode}
                draggingCourseId={draggingCourseId}
                dragOverCourseId={dragOverCourseId}
                allowPanelMotion={allowPanelMotion}
                ringDuration={ringDuration}
                chartDuration={chartDuration}
                onDragStart={handleDragStart}
                onDragOver={handleDragOver}
                onDragLeave={(courseId) =>
                  setDragOverCourseId((current) => (current === courseId ? null : current))
                }
                onDrop={handleDrop}
                onDragEnd={handleDragEnd}
                onMoveCourse={moveCourse}
                onOpenCourse={openCourseModal}
              />
            ))}
          </div>
        )}
      </motion.section>

      <NewCourseModal
        showCourseForm={showCourseForm}
        allowPanelMotion={allowPanelMotion}
        modalDuration={modalDuration}
        modalExitDuration={modalExitDuration}
        savingCourse={savingCourse}
        newCourseDialogRef={newCourseDialogRef}
        courseName={courseName}
        setCourseName={setCourseName}
        courseTeacher={courseTeacher}
        setCourseTeacher={setCourseTeacher}
        courseCode={courseCode}
        setCourseCode={setCourseCode}
        courseColor={courseColor}
        setCourseColor={setCourseColor}
        closeNewCourseModal={closeNewCourseModal}
        createCourse={createCourse}
      />

      <CourseDetailModal
        selectedCourse={selectedCourse}
        selectedSummary={selectedSummary}
        selectedGrades={selectedGrades}
        selectedEvolution={selectedEvolution}
        selectedProgressDelta={selectedProgressDelta}
        visibleCourses={visibleCourses}
        selectedCourseIndex={selectedCourseIndex}
        isDetailed={isDetailed}
        allowPanelMotion={allowPanelMotion}
        modalDuration={modalDuration}
        modalExitDuration={modalExitDuration}
        ringDuration={ringDuration}
        chartDuration={chartDuration}
        courseDialogRef={courseDialogRef}
        modalCloseRef={modalCloseRef}
        teacherDraft={teacherDraft}
        setTeacherDraft={setTeacherDraft}
        savingTeacher={savingTeacher}
        deletingCourse={deletingCourse}
        showGradeForm={showGradeForm}
        setGradeFormOpen={setGradeFormOpen}
        savingGrade={savingGrade}
        gradeTitle={gradeTitle}
        setGradeTitle={setGradeTitle}
        gradeScore={gradeScore}
        setGradeScore={setGradeScore}
        gradeMax={gradeMax}
        setGradeMax={setGradeMax}
        gradeWeight={gradeWeight}
        setGradeWeight={setGradeWeight}
        gradeDate={gradeDate}
        setGradeDate={setGradeDate}
        gradeIsExam={gradeIsExam}
        setGradeIsExam={setGradeIsExam}
        gradeClassification={gradeClassification}
        setGradeClassification={setGradeClassification}
        gradeNotes={gradeNotes}
        setGradeNotes={setGradeNotes}
        gradeError={gradeError}
        setSelectedCourseId={setSelectedCourseId}
        closeCourseModal={closeCourseModal}
        saveTeacher={saveTeacher}
        updateCourseColor={updateCourseColor}
        removeCourse={removeCourse}
        addGrade={addGrade}
        removeGrade={removeGrade}
        onGradesSaved={() => {
          notifyGradeChange();
          void load(true);
        }}
        onEditExam={(grade) => setExamDialog({ mode: "edit", exam: grade })}
      />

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
