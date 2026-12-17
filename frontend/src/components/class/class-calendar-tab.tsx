"use client";

import { useState } from "react";
import {
  CalendarDays,
  CalendarPlus,
  ChevronLeft,
  ChevronRight,
  Loader2,
  PanelRightClose,
  PanelRightOpen,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";

import { usePreferences } from "@/components/preferences-provider";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { ClassEvent } from "@/lib/types";
import { cn } from "@/lib/utils";

export function ClassCalendarTab({
  setMonth,
  month,
  monthLabel,
  setShareDatesOpen,
  WEEKDAYS,
  grid,
  localDayKey,
  eventsByDay,
  eventDate,
  setEventDate,
  editingEventId,
  eventFormOpen,
  toggleEventForm,
  eventFormRef,
  createEvent,
  eventTitle,
  setEventTitle,
  eventStart,
  setEventStart,
  eventEnd,
  setEventEnd,
  eventLocation,
  setEventLocation,
  eventDescription,
  setEventDescription,
  eventIsExam,
  setEventIsExam,
  savingEvent,
  resetEventForm,
  upcomingEvents,
  formatEventRange,
  user,
  isOwner,
  canEditEvents,
  startEditEvent,
  removeEvent,
}: {
  setMonth: React.Dispatch<React.SetStateAction<Date>>;
  month: Date;
  monthLabel: string;
  setShareDatesOpen: React.Dispatch<React.SetStateAction<boolean>>;
  WEEKDAYS: string[];
  grid: (Date | null)[];
  localDayKey: (date: Date) => string;
  eventsByDay: Map<string, ClassEvent[]>;
  eventDate: string;
  setEventDate: React.Dispatch<React.SetStateAction<string>>;
  editingEventId: string | null;
  eventFormOpen: boolean;
  toggleEventForm: () => void;
  eventFormRef: React.RefObject<HTMLFormElement>;
  createEvent: (e: React.FormEvent) => Promise<void>;
  eventTitle: string;
  setEventTitle: React.Dispatch<React.SetStateAction<string>>;
  eventStart: string;
  setEventStart: React.Dispatch<React.SetStateAction<string>>;
  eventEnd: string;
  setEventEnd: React.Dispatch<React.SetStateAction<string>>;
  eventLocation: string;
  setEventLocation: React.Dispatch<React.SetStateAction<string>>;
  eventDescription: string;
  setEventDescription: React.Dispatch<React.SetStateAction<string>>;
  eventIsExam: boolean;
  setEventIsExam: React.Dispatch<React.SetStateAction<boolean>>;
  savingEvent: boolean;
  resetEventForm: () => void;
  upcomingEvents: ClassEvent[];
  formatEventRange: (event: ClassEvent) => string;
  user: import("@/lib/types").User | null;
  isOwner: boolean;
  canEditEvents: boolean;
  startEditEvent: (event: ClassEvent) => void;
  removeEvent: (event: ClassEvent) => Promise<void>;
}) {
  const { density } = usePreferences();
  const isDetailed = density === "detailed";
  const [agendaOpen, setAgendaOpen] = useState(true);

  return (
    <div
      className={cn(
        "grid min-w-0 items-start gap-3",
        agendaOpen ? "xl:grid-cols-[minmax(0,1fr)_288px] 2xl:grid-cols-[minmax(0,1fr)_320px]" : "grid-cols-1",
      )}
    >
      <Card className="min-w-0 rounded-xl border-border/60 bg-card/65 shadow-none">
        <CardHeader className="space-y-2 border-b border-border/50 p-3 sm:px-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-8 w-8 rounded-lg"
                aria-label="Mes anterior"
                onClick={() =>
                  setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))
                }
              >
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <CardTitle className="flex items-center gap-2 text-base font-semibold">
                <CalendarDays className="h-4 w-4 text-primary" />
                {monthLabel}
              </CardTitle>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-8 w-8 rounded-lg"
                aria-label="Mes siguiente"
                onClick={() =>
                  setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))
                }
              >
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8 rounded-lg text-xs"
                onClick={() => setShareDatesOpen(true)}
              >
                <CalendarPlus className="h-3.5 w-3.5" />
                Compartir fechas de mi calendario
              </Button>
              {!agendaOpen && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8 rounded-lg text-xs"
                  aria-expanded={agendaOpen}
                  onClick={() => setAgendaOpen(true)}
                >
                  <PanelRightOpen className="h-3.5 w-3.5" />
                  Mostrar agenda
                </Button>
              )}
            </div>
          </div>
          {isDetailed && (
            <p className="text-xs text-muted-foreground">
              Selecciona un día para consultar o añadir eventos compartidos con toda el aula.
            </p>
          )}
        </CardHeader>

        <CardContent className="p-2.5 sm:p-3">
          <div className="grid grid-cols-7 gap-1">
            {WEEKDAYS.map((day) => (
              <div
                key={day}
                className="pb-1 text-center text-[11px] font-medium text-muted-foreground"
              >
                {day}
              </div>
            ))}
            {grid.map((day, index) => {
              if (day === null) {
                return <div key={`empty-${index}`} />;
              }
              const key = localDayKey(day);
              const dayEvents = eventsByDay.get(key) ?? [];
              const isToday = localDayKey(new Date()) === key;
              const isSelected = eventDate === key;
              return (
                <button
                  key={key}
                  type="button"
                  data-touch-compact
                  onClick={() => setEventDate(key)}
                  className={cn(
                    "min-w-0 rounded-md border p-0.5 text-left sm:p-1.5 hover:border-primary/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50",
                    isDetailed ? "min-h-12 sm:min-h-[68px]" : "min-h-11 sm:min-h-14",
                    isSelected
                      ? "border-primary bg-primary/[0.06]"
                      : "border-border/50 bg-background/25",
                    isToday && !isSelected && "bg-primary/[0.04]",
                  )}
                >
                  <span
                    className={cn(
                      "inline-flex h-5 min-w-5 items-center justify-center rounded-md px-1 text-xs",
                      isToday
                        ? "bg-primary font-semibold text-primary-foreground"
                        : "text-muted-foreground",
                    )}
                  >
                    {day.getDate()}
                  </span>
                  <div className="mt-1 space-y-0.5">
                    {dayEvents.slice(0, isDetailed ? 2 : 1).map((event) => (
                      <div
                        key={event.id}
                        className={cn(
                          "truncate rounded px-1 py-0.5 text-[10px] font-medium",
                          event.is_exam
                            ? "bg-rose-500/12 text-rose-700 dark:text-rose-300"
                            : "bg-primary/12 text-primary",
                        )}
                      >
                        {event.title}
                      </div>
                    ))}
                    {dayEvents.length > (isDetailed ? 2 : 1) && (
                      <div className="truncate text-[10px] text-muted-foreground">
                        +{dayEvents.length - (isDetailed ? 2 : 1)} más
                      </div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </CardContent>
      </Card>

      {/* Agenda lateral plegable (permanece montada con hidden para no perder borrador de evento) */}
      <aside hidden={!agendaOpen} aria-label="Agenda del aula" className="min-w-0 space-y-3">
        <Card className="min-w-0 rounded-xl border-border/60 bg-card/65 shadow-none">
          <CardHeader className="flex-row items-center justify-between gap-2 space-y-0 p-3">
            <CardTitle className="text-sm font-semibold">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 rounded-lg text-xs"
                aria-expanded={eventFormOpen}
                aria-controls="class-event-form"
                disabled={savingEvent}
                onClick={toggleEventForm}
              >
                <Plus className="h-3.5 w-3.5" />
                {eventFormOpen
                  ? "Plegar formulario"
                  : editingEventId
                    ? "Editar evento"
                    : "Añadir evento"}
              </Button>
            </CardTitle>
            <button
              type="button"
              onClick={() => setAgendaOpen(false)}
              aria-label="Ocultar agenda lateral"
              title="Ocultar agenda lateral"
              className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <PanelRightClose className="h-4 w-4" />
            </button>
          </CardHeader>
          <CardContent id="class-event-form" hidden={!eventFormOpen} className="p-2.5 sm:p-3">
            <form ref={eventFormRef} onSubmit={createEvent} className="space-y-3">
              <div className="space-y-1">
                <Label htmlFor="event-title" className="text-xs">
                  Título
                </Label>
                <Input
                  id="event-title"
                  value={eventTitle}
                  onChange={(e) => setEventTitle(e.target.value)}
                  placeholder="Examen de Cálculo"
                  maxLength={300}
                  className="rounded-lg"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="col-span-2 space-y-1">
                  <Label htmlFor="event-date" className="text-xs">
                    Día
                  </Label>
                  <Input
                    id="event-date"
                    type="date"
                    value={eventDate}
                    onChange={(e) => setEventDate(e.target.value)}
                    className="rounded-lg"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="event-start" className="text-xs">
                    Inicio
                  </Label>
                  <Input
                    id="event-start"
                    type="time"
                    value={eventStart}
                    onChange={(e) => setEventStart(e.target.value)}
                    className="rounded-lg"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="event-end" className="text-xs">
                    Fin (opcional)
                  </Label>
                  <Input
                    id="event-end"
                    type="time"
                    value={eventEnd}
                    onChange={(e) => setEventEnd(e.target.value)}
                    className="rounded-lg"
                  />
                </div>
              </div>
              <div className="space-y-1">
                <Label htmlFor="event-location" className="text-xs">
                  Lugar (opcional)
                </Label>
                <Input
                  id="event-location"
                  value={eventLocation}
                  onChange={(e) => setEventLocation(e.target.value)}
                  placeholder="Aula 3 / Videollamada"
                  maxLength={200}
                  className="rounded-lg"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="event-description" className="text-xs">
                  Descripción (opcional)
                </Label>
                <Input
                  id="event-description"
                  value={eventDescription}
                  onChange={(e) => setEventDescription(e.target.value)}
                  maxLength={2000}
                  className="rounded-lg"
                />
              </div>
              <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
                <input
                  type="checkbox"
                  checked={eventIsExam}
                  onChange={(e) => setEventIsExam(e.target.checked)}
                />
                Es un examen (se resalta para toda la clase)
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="submit"
                  size="sm"
                  className="rounded-lg"
                  disabled={!eventTitle.trim() || savingEvent}
                >
                  {savingEvent ? <Loader2 className="h-4 w-4 motion-safe:animate-spin" /> : null}
                  {editingEventId ? "Guardar cambios" : "Crear evento"}
                </Button>
                {editingEventId && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="rounded-lg"
                    onClick={resetEventForm}
                  >
                    Cancelar
                  </Button>
                )}
              </div>
            </form>
          </CardContent>
        </Card>

        <Card className="min-w-0 rounded-xl border-border/60 bg-card/65 shadow-none">
          <CardHeader className="border-b border-border/50 p-3">
            <CardTitle className="flex items-center justify-between text-sm font-semibold">
              <span>Próximos eventos</span>
              <span className="rounded-md border border-border/60 bg-muted/50 px-1.5 py-0.5 text-[11px] font-normal text-muted-foreground">
                {upcomingEvents.length}
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 p-3">
            {upcomingEvents.length === 0 && (
              <p className="text-xs text-muted-foreground">
                No hay eventos próximos. Crea uno para que lo vea toda la clase.
              </p>
            )}
            {upcomingEvents.map((event) => (
              <div
                key={event.id}
                className={cn(
                  "flex items-start justify-between gap-2 rounded-lg border px-3 py-2 text-sm",
                  event.is_exam
                    ? "border-rose-500/35 bg-rose-500/[0.08]"
                    : "border-border/60 bg-background/50",
                )}
              >
                <div className="min-w-0">
                  <p className="flex items-center gap-1.5 truncate font-medium">
                    {event.is_exam && (
                      <span className="shrink-0 rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-rose-700 dark:text-rose-300">
                        Examen
                      </span>
                    )}
                    <span className="truncate">{event.title}</span>
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {formatEventRange(event)}
                    {event.location ? ` · ${event.location}` : ""}
                  </p>
                  {isDetailed && event.description && (
                    <p className="mt-0.5 text-xs text-muted-foreground">{event.description}</p>
                  )}
                  {isDetailed && (
                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                      Creado por {event.creator_name ?? "alguien"}
                    </p>
                  )}
                </div>
                {(event.created_by === user?.id || isOwner || canEditEvents) && (
                  <div className="flex shrink-0 items-center gap-0.5">
                    <button
                      type="button"
                      onClick={() => startEditEvent(event)}
                      title="Editar evento"
                      aria-label={`Editar ${event.title}`}
                      className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-primary"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    {(event.created_by === user?.id || isOwner) && <button
                      type="button"
                      onClick={() => removeEvent(event)}
                      title="Eliminar evento"
                      aria-label={`Eliminar ${event.title}`}
                      className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>}
                  </div>
                )}
              </div>
            ))}
          </CardContent>
        </Card>
      </aside>
    </div>
  );
}
