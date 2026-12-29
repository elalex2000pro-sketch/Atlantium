"use client";

import { memo } from "react";
import { ArrowDown, ArrowUp, CalendarClock, UserRound } from "lucide-react";

import type { Course, Grade, CourseGradeSummary } from "@/lib/types";
import { cn, formatCourseCodeForDisplay } from "@/lib/utils";
import styles from "../academics-view.module.css";
import { buildEvolutionPoints, type CourseSortMode } from "./academics-helpers";
import { EvolutionChart } from "./evolution-chart";
import { ProgressRing } from "./progress-ring";

export interface CourseCardProps {
  course: Course;
  index: number;
  totalCourses: number;
  courseSummary: CourseGradeSummary | undefined;
  courseGrades: Grade[];
  isDetailed: boolean;
  sortMode: CourseSortMode;
  draggingCourseId: string | null;
  dragOverCourseId: string | null;
  allowPanelMotion: boolean;
  ringDuration: number;
  chartDuration: number;
  onDragStart: (event: React.DragEvent<HTMLDivElement>, courseId: string) => void;
  onDragOver: (event: React.DragEvent<HTMLDivElement>, courseId: string) => void;
  onDragLeave: (courseId: string) => void;
  onDrop: (event: React.DragEvent<HTMLDivElement>, targetId: string) => void;
  onDragEnd: () => void;
  onMoveCourse: (courseId: string, direction: -1 | 1) => void;
  onOpenCourse: (courseId: string, trigger: HTMLButtonElement) => void;
}

export const CourseCard = memo(function CourseCard({
  course,
  index,
  totalCourses,
  courseSummary,
  courseGrades,
  isDetailed,
  sortMode,
  draggingCourseId,
  dragOverCourseId,
  allowPanelMotion,
  ringDuration,
  chartDuration,
  onDragStart,
  onDragOver,
  onDragLeave,
  onDrop,
  onDragEnd,
  onMoveCourse,
  onOpenCourse,
}: CourseCardProps) {
  const average = courseSummary?.average_percent ?? null;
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
                  onDragStart={(event) => onDragStart(event, course.id)}
                  onDragOver={(event) => onDragOver(event, course.id)}
                  onDragLeave={() =>
                    onDragLeave(course.id)
                  }
                  onDrop={(event) => onDrop(event, course.id)}
                  onDragEnd={onDragEnd}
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
                          onClick={() => onMoveCourse(course.id, -1)}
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
                          onClick={() => onMoveCourse(course.id, 1)}
                          disabled={index === totalCourses - 1}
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
                    onClick={(event) => onOpenCourse(course.id, event.currentTarget)}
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
});
