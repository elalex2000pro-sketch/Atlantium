"use client";

import type { RefObject } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  BookOpen,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Plus,
  Trash2,
  TrendingDown,
  TrendingUp,
  UserRound,
  X,
} from "lucide-react";

import { GradeGroups } from "@/components/grade-groups";
import {
  GradeClassificationFields,
  type GradeClassification,
} from "@/components/grade-classification-fields";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import type { Course, Grade, CourseGradeSummary } from "@/lib/types";
import { cn, formatCourseCodeForDisplay } from "@/lib/utils";
import styles from "../academics-view.module.css";
import type { EvolutionPoint } from "./academics-helpers";
import { EvolutionChart } from "./evolution-chart";
import { GradeGoal } from "./grade-goal";
import { ProgressRing } from "./progress-ring";

export interface NewCourseModalProps {
  showCourseForm: boolean;
  allowPanelMotion: boolean;
  modalDuration: number;
  modalExitDuration: number;
  savingCourse: boolean;
  newCourseDialogRef: RefObject<HTMLFormElement>;
  courseName: string;
  setCourseName: (value: string) => void;
  courseTeacher: string;
  setCourseTeacher: (value: string) => void;
  courseCode: string;
  setCourseCode: (value: string) => void;
  courseColor: string;
  setCourseColor: (value: string) => void;
  closeNewCourseModal: () => void;
  createCourse: (event: React.FormEvent) => void;
}

export function NewCourseModal({
  showCourseForm,
  allowPanelMotion,
  modalDuration,
  modalExitDuration,
  savingCourse,
  newCourseDialogRef,
  courseName,
  setCourseName,
  courseTeacher,
  setCourseTeacher,
  courseCode,
  setCourseCode,
  courseColor,
  setCourseColor,
  closeNewCourseModal,
  createCourse,
}: NewCourseModalProps) {
  return (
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
  );
}

export interface CourseDetailModalProps {
  selectedCourse: Course | null;
  selectedSummary: CourseGradeSummary | undefined;
  selectedGrades: Grade[];
  selectedEvolution: EvolutionPoint[];
  selectedProgressDelta: number | null;
  visibleCourses: Course[];
  selectedCourseIndex: number;
  isDetailed: boolean;
  allowPanelMotion: boolean;
  modalDuration: number;
  modalExitDuration: number;
  ringDuration: number;
  chartDuration: number;
  courseDialogRef: RefObject<HTMLDivElement>;
  modalCloseRef: RefObject<HTMLButtonElement>;
  teacherDraft: string;
  setTeacherDraft: (value: string) => void;
  savingTeacher: boolean;
  deletingCourse: boolean;
  showGradeForm: boolean;
  setGradeFormOpen: (open: boolean) => void;
  savingGrade: boolean;
  gradeTitle: string;
  setGradeTitle: (value: string) => void;
  gradeScore: string;
  setGradeScore: (value: string) => void;
  gradeMax: string;
  setGradeMax: (value: string) => void;
  gradeWeight: string;
  setGradeWeight: (value: string) => void;
  gradeDate: string;
  setGradeDate: (value: string) => void;
  gradeIsExam: boolean;
  setGradeIsExam: (value: boolean) => void;
  gradeClassification: GradeClassification;
  setGradeClassification: (value: GradeClassification) => void;
  gradeNotes: string;
  setGradeNotes: (value: string) => void;
  gradeError: string | null;
  setSelectedCourseId: (id: string | null) => void;
  closeCourseModal: () => void;
  saveTeacher: () => Promise<void>;
  updateCourseColor: (nextColor: string) => Promise<void>;
  removeCourse: () => Promise<void>;
  addGrade: (event: React.FormEvent) => void;
  removeGrade: (id: string) => Promise<void>;
  onGradesSaved: () => void;
  onEditExam: (grade: Grade) => void;
}

export function CourseDetailModal({
  selectedCourse,
  selectedSummary,
  selectedGrades,
  selectedEvolution,
  selectedProgressDelta,
  visibleCourses,
  selectedCourseIndex,
  isDetailed,
  allowPanelMotion,
  modalDuration,
  modalExitDuration,
  ringDuration,
  chartDuration,
  courseDialogRef,
  modalCloseRef,
  teacherDraft,
  setTeacherDraft,
  savingTeacher,
  deletingCourse,
  showGradeForm,
  setGradeFormOpen,
  savingGrade,
  gradeTitle,
  setGradeTitle,
  gradeScore,
  setGradeScore,
  gradeMax,
  setGradeMax,
  gradeWeight,
  setGradeWeight,
  gradeDate,
  setGradeDate,
  gradeIsExam,
  setGradeIsExam,
  gradeClassification,
  setGradeClassification,
  gradeNotes,
  setGradeNotes,
  gradeError,
  setSelectedCourseId,
  closeCourseModal,
  saveTeacher,
  updateCourseColor,
  removeCourse,
  addGrade,
  removeGrade,
  onGradesSaved,
  onEditExam,
}: CourseDetailModalProps) {
  return (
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
                  onSaved={onGradesSaved}
                  onEditExam={onEditExam}
                  onDelete={removeGrade}
                />
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
  );
}
