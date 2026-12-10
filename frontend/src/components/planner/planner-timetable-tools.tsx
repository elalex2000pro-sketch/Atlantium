"use client";

import type * as React from "react";
import type { Dispatch, MutableRefObject, RefObject, SetStateAction } from "react";
import { CalendarDays, Check, FileUp, Loader2, Pencil, Plus, RotateCcw, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { WeeklyTimetable } from "@/components/weekly-timetable";
import { DAYS_LONG, selectClass, subjectName } from "@/lib/planner";
import type { Course, TimetableEntry } from "@/lib/types";

type Props = {
  density: "essential" | "detailed";
  startAddClass: () => void;
  classFormRef: RefObject<HTMLFormElement>;
  saveClass: (event: React.FormEvent) => Promise<void>;
  editingClassId: string | null;
  classCourseId: string;
  setClassCourseId: Dispatch<SetStateAction<string>>;
  courses: Course[];
  classDay: number;
  setClassDay: Dispatch<SetStateAction<number>>;
  classStart: string;
  setClassStart: Dispatch<SetStateAction<string>>;
  classEnd: string;
  setClassEnd: Dispatch<SetStateAction<string>>;
  classTitle: string;
  setClassTitle: Dispatch<SetStateAction<string>>;
  classLocation: string;
  setClassLocation: Dispatch<SetStateAction<string>>;
  savingClass: boolean;
  cancelEditClass: () => void;
  fileInputRef: RefObject<HTMLInputElement>;
  setImportFile: Dispatch<SetStateAction<File | null>>;
  replace: boolean;
  setReplace: Dispatch<SetStateAction<boolean>>;
  importSchedule: () => Promise<void>;
  importing: boolean;
  importFile: File | null;
  restoreOfficialTimetable: () => Promise<void>;
  restoringOfficial: boolean;
  entries: TimetableEntry[];
  selectedClassId: string | null;
  setSelectedClassId: Dispatch<SetStateAction<string | null>>;
  setConfirmDeleteClassId: Dispatch<SetStateAction<string | null>>;
  startEditClass: (entry: TimetableEntry) => void;
  entriesRef: MutableRefObject<TimetableEntry[]>;
  courseById: Map<string, Course>;
  removeClass: (id: string) => Promise<void>;
};

export function PlannerTimetableTools({
  density,
  startAddClass,
  classFormRef,
  saveClass,
  editingClassId,
  classCourseId,
  setClassCourseId,
  courses,
  classDay,
  setClassDay,
  classStart,
  setClassStart,
  classEnd,
  setClassEnd,
  classTitle,
  setClassTitle,
  classLocation,
  setClassLocation,
  savingClass,
  cancelEditClass,
  fileInputRef,
  setImportFile,
  replace,
  setReplace,
  importSchedule,
  importing,
  importFile,
  restoreOfficialTimetable,
  restoringOfficial,
  entries,
  selectedClassId,
  setSelectedClassId,
  setConfirmDeleteClassId,
  startEditClass,
  entriesRef,
  courseById,
  removeClass,
}: Props) {
  const isDetailed = density === "detailed";

  return (
    <div id="planner-timetable" className="space-y-6">
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--ws-border)] pb-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <CalendarDays className="h-4 w-4 shrink-0 text-[#787774] dark:text-[#8f8e8a]" strokeWidth={1.75} />
            <div className="min-w-0">
              <h2 className="text-[16px] font-semibold tracking-[-0.015em] text-[#1f1f1d] dark:text-[#eeeeec]">
                Horario de clases
              </h2>
              {isDetailed && (
                <p className="mt-0.5 text-[12px] text-[#787774] dark:text-[#8f8e8a]">
                  Tu horario semanal sincronizado con tu cuenta. Pulsa una franja para editarla o quitarla.
                </p>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex h-8 items-center rounded-[7px] border border-[var(--ws-border)] px-2.5 font-mono text-[11.5px] font-medium tabular-nums text-[#787774] dark:text-[#8f8e8a]">
              {entries.length} franja{entries.length === 1 ? "" : "s"}
            </span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              data-touch-compact=""
              disabled={restoringOfficial}
              onClick={() => void restoreOfficialTimetable()}
              className="h-8 rounded-[7px] px-3 text-[12px] font-medium"
            >
              {restoringOfficial ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RotateCcw className="h-3.5 w-3.5" />
              )}
              Restaurar horario oficial
            </Button>
            <Button
              type="button"
              size="sm"
              data-touch-compact=""
              onClick={startAddClass}
              className="h-8 rounded-[7px] bg-[#1f1f1d] px-3 text-[12px] font-medium text-[#fcfbfa] hover:bg-[#32322f] dark:bg-[#eeeeec] dark:text-[#1f1f1d] dark:hover:bg-[#d8d8d4]"
            >
              <Plus className="h-3.5 w-3.5" />
              Añadir asignatura
            </Button>
          </div>
        </div>

        <div>
          {entries.length === 0 ? (
            <p className="rounded-[10px] border border-dashed border-[var(--ws-border)] px-4 py-8 text-center text-[12.5px] text-[#787774] dark:text-[#8f8e8a]">
              No hay asignaturas en el horario. Añade la primera con el formulario inferior o importa un documento.
            </p>
          ) : (
            <WeeklyTimetable
              entries={entries}
              courses={courses}
              selectedId={selectedClassId}
              onSelect={(id) => {
                setSelectedClassId(id);
                setConfirmDeleteClassId(null);
              }}
              onEdit={startEditClass}
              onDelete={(id) => {
                const entry = entriesRef.current.find((item) => item.id === id);
                const course = entry?.course_id ? courseById.get(entry.course_id) : undefined;
                const label = entry ? subjectName(entry, course) : "esta asignatura";
                if (window.confirm(`¿Eliminar ${label} del horario?`)) {
                  void removeClass(id);
                }
              }}
            />
          )}
        </div>
      </section>

      <div className="grid gap-4 lg:grid-cols-[1.15fr_0.85fr]">
        <form
          ref={classFormRef}
          onSubmit={saveClass}
          className="ws-surface p-4 sm:p-5"
        >
          <div className="flex items-center gap-2">
            {editingClassId ? (
              <Pencil className="h-4 w-4 text-[#787774] dark:text-[#8f8e8a]" strokeWidth={1.75} />
            ) : (
              <Plus className="h-4 w-4 text-[#787774] dark:text-[#8f8e8a]" strokeWidth={1.75} />
            )}
            <p className="text-[14px] font-semibold tracking-[-0.01em] text-[#1f1f1d] dark:text-[#eeeeec]">
              {editingClassId ? "Editar asignatura" : "Añadir asignatura al horario"}
            </p>
          </div>
          {editingClassId && isDetailed && (
            <p className="mt-1 text-[11.5px] text-[#787774] dark:text-[#8f8e8a]">
              Los cambios se guardan en tu cuenta y se sincronizan entre dispositivos.
            </p>
          )}
          <div className="mt-3.5 grid gap-3 md:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="planner-class-course">Asignatura</Label>
              <select
                id="planner-class-course"
                className={selectClass}
                value={classCourseId}
                onChange={(event) => setClassCourseId(event.target.value)}
              >
                <option value="">Sin asignatura</option>
                {courses.map((course) => (
                  <option key={course.id} value={course.id}>
                    {course.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="planner-class-day">Día</Label>
              <select
                id="planner-class-day"
                className={selectClass}
                value={classDay}
                onChange={(event) => setClassDay(Number(event.target.value))}
              >
                {DAYS_LONG.map((day, index) => (
                  <option key={day} value={index}>
                    {day}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="planner-class-start">Desde</Label>
              <Input
                id="planner-class-start"
                type="time"
                value={classStart}
                onChange={(event) => setClassStart(event.target.value)}
                className="tabular"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="planner-class-end">Hasta</Label>
              <Input
                id="planner-class-end"
                type="time"
                value={classEnd}
                onChange={(event) => setClassEnd(event.target.value)}
                className="tabular"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="planner-class-title">Etiqueta</Label>
              <Input
                id="planner-class-title"
                value={classTitle}
                onChange={(event) => setClassTitle(event.target.value)}
                placeholder="Teoría / Práctica"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="planner-class-location">Aula</Label>
              <Input
                id="planner-class-location"
                value={classLocation}
                onChange={(event) => setClassLocation(event.target.value)}
                placeholder="B3"
              />
            </div>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Button
              type="submit"
              size="sm"
              className="h-auto rounded-[7px] bg-[#1f1f1d] px-3 py-2 text-left text-[12px] font-medium whitespace-normal text-[#fcfbfa] hover:bg-[#32322f] dark:bg-[#eeeeec] dark:text-[#1f1f1d] dark:hover:bg-[#d8d8d4]"
              disabled={savingClass}
            >
              {savingClass ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : editingClassId ? (
                <Check className="h-3.5 w-3.5" />
              ) : (
                <Plus className="h-3.5 w-3.5" />
              )}
              {editingClassId ? "Guardar cambios" : "Añadir Asignatura al Horario"}
            </Button>
            {editingClassId && (
              <Button type="button" size="sm" variant="ghost" onClick={cancelEditClass}>
                <X className="h-3.5 w-3.5" /> Cancelar
              </Button>
            )}
          </div>
        </form>

        <div className="ws-surface p-4 sm:p-5">
          <div className="flex items-center gap-2">
            <FileUp className="h-4 w-4 text-[#787774] dark:text-[#8f8e8a]" strokeWidth={1.75} />
            <p className="text-[14px] font-semibold tracking-[-0.01em] text-[#1f1f1d] dark:text-[#eeeeec]">
              Importar horario
            </p>
          </div>
          {isDetailed && (
            <>
              <p className="mt-1.5 text-[12px] leading-5 text-[#787774] dark:text-[#8f8e8a]">
                Sube un PDF con texto, Word (.docx), Excel (.xlsx) o un archivo de texto.
                Escribe una clase por línea, por ejemplo, «Lunes 08:00-10:00 Matemáticas Aula 3».
              </p>
              <p className="mt-1 text-[11px] leading-4 text-[#787774]/80 dark:text-[#8f8e8a]/80">
                El resultado se guarda en tu cuenta y se sincroniza entre dispositivos.
              </p>
            </>
          )}
          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,.docx,.txt,.md,.csv,.xlsx"
            onChange={(event) => setImportFile(event.target.files?.[0] ?? null)}
            className="mt-3 block w-full text-[11.5px] text-[#787774] file:mr-3 file:rounded-[7px] file:border file:border-[var(--ws-border)] file:bg-black/[0.04] file:px-3 file:py-1.5 file:text-[11.5px] file:font-medium file:text-[#1f1f1d] hover:file:bg-black/[0.07] dark:text-[#8f8e8a] dark:file:bg-white/[0.06] dark:file:text-[#eeeeec]"
          />
          <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2">
            <label className="flex items-center gap-2 text-[12px] text-[#787774] dark:text-[#8f8e8a]">
              <input
                type="checkbox"
                checked={replace}
                onChange={(event) => setReplace(event.target.checked)}
                className="h-4 w-4 rounded accent-primary"
              />
              Reemplazar el horario actual
            </label>
            <Button
              type="button"
              size="sm"
              className="h-8 rounded-[7px] bg-[#1f1f1d] px-3 text-[12px] font-medium text-[#fcfbfa] hover:bg-[#32322f] dark:bg-[#eeeeec] dark:text-[#1f1f1d] dark:hover:bg-[#d8d8d4]"
              onClick={() => void importSchedule()}
              disabled={importing || !importFile}
            >
              {importing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <FileUp className="h-3.5 w-3.5" />
              )}
              {importing ? "Leyendo..." : "Importar"}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
