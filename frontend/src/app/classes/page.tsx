"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { memo, useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowUpRight,
  BookOpen,
  FolderKanban,
  GraduationCap,
  KeyRound,
  LayoutGrid,
  List,
  Loader2,
  Plus,
  Search,
  Users,
  X,
} from "lucide-react";

import { usePreferences } from "@/components/preferences-provider";
import { useRealtime } from "@/components/realtime-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, ApiError } from "@/lib/api";
import { CLASS_DELETED_EVENT, filterDeletedClasses } from "@/lib/class-cache";
import type { SharedClass } from "@/lib/types";
import { cn } from "@/lib/utils";

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return "Error inesperado";
}

const CLASS_ICON_COLORS = [
  "bg-sky-500/10 text-sky-700 dark:bg-sky-400/15 dark:text-sky-200",
  "bg-emerald-500/10 text-emerald-700 dark:bg-emerald-400/15 dark:text-emerald-200",
  "bg-violet-500/10 text-violet-700 dark:bg-violet-400/15 dark:text-violet-200",
  "bg-amber-500/10 text-amber-800 dark:bg-amber-400/15 dark:text-amber-200",
  "bg-rose-500/10 text-rose-700 dark:bg-rose-400/15 dark:text-rose-200",
  "bg-teal-500/10 text-teal-700 dark:bg-teal-400/15 dark:text-teal-200",
] as const;

const CLASS_GRID = "grid auto-rows-fr gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4";

const CARD_ICONS = [BookOpen, GraduationCap, FolderKanban, Users] as const;

function hashIndex(seed: string, length: number): number {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return hash % length;
}

export default function ClassesPage() {
  const router = useRouter();
  const { density } = usePreferences();
  const isDetailed = density === "detailed";

  const [classes, setClasses] = useState<SharedClass[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [creating, setCreating] = useState(false);
  const [code, setCode] = useState("");
  const [joining, setJoining] = useState(false);
  const [createExpanded, setCreateExpanded] = useState<boolean | null>(null);
  const [joinExpanded, setJoinExpanded] = useState<boolean | null>(null);
  const [search, setSearch] = useState("");
  const [layout, setLayout] = useState<"grid" | "list">("grid");

  const empty = !loading && !loadError && classes.length === 0;
  const showCreate = createExpanded ?? false;
  const showJoin = joinExpanded ?? false;

  const load = useCallback(async () => {
    setClasses(filterDeletedClasses(await api.classes()));
    setLoadError(null);
  }, []);

  useEffect(() => {
    load()
      .catch((e) => setLoadError(errorMessage(e)))
      .finally(() => setLoading(false));
  }, [load]);

  useEffect(() => {
    function onClassDeleted(event: Event) {
      const id = (event as CustomEvent<{ id?: string }>).detail?.id;
      if (!id) return;
      setClasses((previous) => previous.filter((item) => item.id !== id));
    }
    window.addEventListener(CLASS_DELETED_EVENT, onClassDeleted);
    return () => window.removeEventListener(CLASS_DELETED_EVENT, onClassDeleted);
  }, []);

  useRealtime((event) => {
    if (event.event !== "classes") return;
    const data = event.data as { class_id?: string; action?: string } | undefined;
    if (!data?.class_id) return;
    if (data.action === "deleted") {
      setClasses((previous) => previous.filter((item) => item.id !== data.class_id));
      return;
    }
    // Mensajes, tareas y eventos no cambian esta lista: no hace falta recargarla.
    if (
      ["created", "updated", "code", "member_joined", "member_left", "left"].includes(
        data.action ?? "",
      )
    ) {
      load().catch(() => undefined);
    }
  });

  const filteredClasses = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return classes;
    return classes.filter(
      (item) =>
        item.name.toLowerCase().includes(query) ||
        (item.description ?? "").toLowerCase().includes(query) ||
        item.code.toLowerCase().includes(query),
    );
  }, [classes, search]);

  async function create(event: React.FormEvent) {
    event.preventDefault();
    if (!name.trim() || creating) return;
    setCreating(true);
    setError(null);
    try {
      const created = await api.createClass({
        name: name.trim(),
        description: description.trim() || undefined,
      });
      router.push(`/classes/${created.id}`);
    } catch (e) {
      setError(errorMessage(e));
      setCreating(false);
    }
  }

  async function join(event: React.FormEvent) {
    event.preventDefault();
    if (code.trim().length < 4 || joining) return;
    setJoining(true);
    setError(null);
    try {
      const joined = await api.joinClass(code.trim().toUpperCase());
      router.push(`/classes/${joined.id}`);
    } catch (e) {
      setError(errorMessage(e));
      setJoining(false);
    }
  }

  function toggleCreate() {
    setCreateExpanded(!showCreate);
  }

  function toggleJoin() {
    setJoinExpanded(!showJoin);
  }

  return (
    <div
      data-classes-density={density}
      className={cn(
        "mx-auto w-full max-w-screen-2xl min-w-0 px-4 pb-6 pt-2 sm:px-6 lg:px-8",
        isDetailed ? "space-y-6" : "space-y-4",
      )}
    >
      <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Aulas</h1>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            className="rounded-lg aria-expanded:ring-2 aria-expanded:ring-ring/30"
            aria-expanded={showCreate}
            aria-controls="create-class-form"
            disabled={creating}
            onClick={toggleCreate}
          >
            <Plus className="h-4 w-4" />
            Crear una clase
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="rounded-lg aria-expanded:ring-2 aria-expanded:ring-ring/30"
            aria-expanded={showJoin}
            aria-controls="join-class-form"
            disabled={joining}
            onClick={toggleJoin}
          >
            <KeyRound className="h-4 w-4" />
            Unirse con código
          </Button>
        </div>
      </header>

      {error && (
        <div
          role="alert"
          className="rounded-md border-l-2 border-destructive/70 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          {error}
        </div>
      )}

      {/* Formularios plegables (permanecen montados con hidden para preservar borradores al plegar o cambiar densidad) */}
      <div
        hidden={!showCreate && !showJoin}
        className={cn(
          showCreate || showJoin ? "grid items-start gap-3" : "hidden",
          showCreate && showJoin ? "lg:grid-cols-2" : "max-w-2xl",
        )}
      >
        <section
          id="create-class-form"
          hidden={!showCreate}
          aria-label="Crear una clase"
          className="app-glass-soft rounded-xl border border-border/60 p-3 sm:p-4"
        >
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">
              Nueva aula
            </h2>
            <button
              type="button"
              onClick={() => setCreateExpanded(false)}
              aria-label="Cerrar formulario de creación"
              className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <form onSubmit={create} className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="class-name" className="text-xs font-medium">
                  Nombre
                </Label>
                <Input
                  id="class-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Grupo de estudio - Cálculo"
                  maxLength={200}
                  className="rounded-lg"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="class-description" className="text-xs font-medium">
                  Descripción (opcional)
                </Label>
                <Input
                  id="class-description"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Para qué usaréis la clase..."
                  maxLength={2000}
                  className="rounded-lg"
                />
              </div>
            </div>
            <div className="flex items-center justify-end gap-2">
              <Button
                type="submit"
                size="sm"
                className="rounded-lg"
                disabled={creating || !name.trim()}
              >
                {creating ? (
                  <Loader2 className="h-4 w-4 motion-safe:animate-spin" />
                ) : (
                  <Plus className="h-4 w-4" />
                )}
                Crear clase
              </Button>
            </div>
          </form>
        </section>

        <section
          id="join-class-form"
          hidden={!showJoin}
          aria-label="Unirse con código"
          className="app-glass-soft rounded-xl border border-border/60 p-3 sm:p-4"
        >
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">
              Código de invitación
            </h2>
            <button
              type="button"
              onClick={() => setJoinExpanded(false)}
              aria-label="Cerrar formulario de incorporación"
              className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <form onSubmit={join} className="space-y-3">
            {isDetailed && (
              <p className="text-xs text-muted-foreground">
                Introduce el código compartido por tus compañeros para acceder al aula.
              </p>
            )}
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
              <div className="min-w-0 flex-1 space-y-1">
                <Label htmlFor="class-code" className="text-xs font-medium">
                  Código de la clase
                </Label>
                <Input
                  id="class-code"
                  value={code}
                  onChange={(e) => setCode(e.target.value.toUpperCase())}
                  placeholder="ABCD2345"
                  maxLength={12}
                  className="rounded-lg font-mono tracking-widest"
                />
              </div>
              <Button
                type="submit"
                size="sm"
                variant="secondary"
                className="rounded-lg sm:shrink-0"
                disabled={joining || code.trim().length < 4}
              >
                {joining ? (
                  <Loader2 className="h-4 w-4 motion-safe:animate-spin" />
                ) : (
                  <KeyRound className="h-4 w-4" />
                )}
                Unirme a la clase
              </Button>
            </div>
          </form>
        </section>
      </div>

      {/* Barra de sección + búsqueda + vista */}
      <section aria-labelledby="my-classes-title" className="space-y-3 border-t border-border/60 pt-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <h2 id="my-classes-title" className="text-base font-semibold">Mis aulas</h2>
            {!loading && !loadError && (
              <span className="text-xs tabular-nums text-muted-foreground">
                {filteredClasses.length}
              </span>
            )}
          </div>

          {!loading && classes.length > 0 && (
            <div className="flex w-full min-w-0 items-center gap-2 sm:w-auto">
              <div className="relative min-w-0 flex-1 sm:w-60">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Buscar aulas…"
                  aria-label="Buscar aulas"
                  className="h-9 rounded-lg pl-8 pr-11 text-sm backdrop-blur-none sm:pr-8"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch("")}
                    aria-label="Limpiar búsqueda"
                    className="absolute right-0 top-1/2 grid -translate-y-1/2 place-items-center rounded text-muted-foreground hover:text-foreground sm:right-2 sm:p-0.5"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <div
                role="group"
                aria-label="Vista de aulas"
                className="inline-flex rounded-lg border border-border/60 bg-background/60 p-0.5"
              >
                <button
                  type="button"
                  onClick={() => setLayout("grid")}
                  aria-pressed={layout === "grid"}
                  aria-label="Vista en cuadrícula"
                  className={cn(
                    "inline-flex h-8 w-8 items-center justify-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                    layout === "grid"
                      ? "bg-primary/12 text-primary"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <LayoutGrid className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setLayout("list")}
                  aria-pressed={layout === "list"}
                  aria-label="Vista en lista"
                  className={cn(
                    "inline-flex h-8 w-8 items-center justify-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                    layout === "list"
                      ? "bg-primary/12 text-primary"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <List className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>

        {loading && (
          <div className={CLASS_GRID}>
            <p role="status" className="sr-only">Cargando aulas…</p>
            {[0, 1, 2].map((index) => (
              <div
                key={index}
                aria-hidden="true"
                className="space-y-3 rounded-xl border border-border/60 bg-card/60 p-4"
              >
                <div className="size-8 rounded-lg bg-muted" />
                <div className="h-3 w-1/2 rounded bg-muted" />
                <div className="h-2 w-1/3 rounded bg-muted/70" />
              </div>
            ))}
          </div>
        )}

        {!loading && loadError && (
          <div role="alert" className="rounded-md border-l-2 border-destructive/70 bg-destructive/10 px-3 py-2 text-sm">
            <p className="font-medium text-destructive">No se pudieron cargar tus aulas</p>
            <p className="mt-1 break-words text-muted-foreground">{loadError}</p>
          </div>
        )}

        {empty && (
          <div className="flex items-start gap-3 py-4">
            <Users aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <div>
              <p className="text-sm font-medium">Aún no perteneces a ninguna aula</p>
              <p className="mt-1 text-sm text-muted-foreground">
                Crea una clase o únete con el código que te hayan compartido.
              </p>
            </div>
          </div>
        )}

        {!loading && classes.length > 0 && filteredClasses.length === 0 && (
          <p role="status" className="break-words py-4 text-sm text-muted-foreground">
            No hay aulas que coincidan con «{search}».
          </p>
        )}

        {!loading && filteredClasses.length > 0 && layout === "grid" && (
          <div
            data-classes-grid
            className={CLASS_GRID}
          >
            {filteredClasses.map((item) => (
              <ClassCard
                key={item.id}
                item={item}
                isDetailed={isDetailed}
              />
            ))}
          </div>
        )}

        {!loading && filteredClasses.length > 0 && layout === "list" && (
          <div data-classes-list className="divide-y divide-border/60 border-y border-border/60">
            {filteredClasses.map((item) => (
              <ClassListRow key={item.id} item={item} isDetailed={isDetailed} />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

const ClassCard = memo(function ClassCard({
  item,
  isDetailed,
}: {
  item: SharedClass;
  isDetailed: boolean;
}) {
  const iconColor = CLASS_ICON_COLORS[hashIndex(item.id, CLASS_ICON_COLORS.length)];
  const Icon = CARD_ICONS[hashIndex(item.name, CARD_ICONS.length)];

  return (
    <Link
      href={`/classes/${item.id}`}
      data-class-card={item.id}
      className={cn(
        "group flex h-full min-w-0 flex-col rounded-xl border border-border/60 bg-card/70 hover:border-primary/35 hover:bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50",
        isDetailed ? "gap-3 p-4" : "gap-2.5 p-3.5",
      )}
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <span className={cn("flex size-8 shrink-0 items-center justify-center rounded-lg", iconColor)}>
          <Icon aria-hidden="true" className="size-4" />
        </span>
        <span className="min-w-0 flex-1 truncate text-sm font-semibold group-hover:text-primary" title={item.name}>
          {item.name}
        </span>
        <ArrowUpRight aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground group-hover:text-primary" />
      </div>
      {isDetailed && item.description?.trim() && (
        <p className="line-clamp-2 break-words text-sm leading-5 text-muted-foreground">{item.description}</p>
      )}
      <div className="mt-auto flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs text-muted-foreground">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className={cn(item.my_role === "owner" && "font-medium text-primary")}>
            {item.my_role === "owner" ? "Propietario" : "Miembro"}
          </span>
          <span aria-hidden="true">·</span>
          <span>{item.member_count} {item.member_count === 1 ? "miembro" : "miembros"}</span>
        </span>
        <span className="font-mono tabular-nums">{item.code}</span>
      </div>
    </Link>
  );
});

const ClassListRow = memo(function ClassListRow({
  item,
  isDetailed,
}: {
  item: SharedClass;
  isDetailed: boolean;
}) {
  const iconColor = CLASS_ICON_COLORS[hashIndex(item.id, CLASS_ICON_COLORS.length)];
  const Icon = CARD_ICONS[hashIndex(item.name, CARD_ICONS.length)];

  return (
    <Link
      href={`/classes/${item.id}`}
      data-class-card={item.id}
      className="group flex min-w-0 items-center justify-between gap-2 px-2 py-2.5 hover:bg-accent/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/50 sm:gap-4 sm:px-3"
    >
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <span
          className={cn(
            "flex size-8 shrink-0 items-center justify-center rounded-lg",
            iconColor,
          )}
        >
          <Icon aria-hidden="true" className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold group-hover:text-primary" title={item.name}>
            {item.name}
          </p>
          {item.my_role === "owner" && (
            <p className="text-xs font-medium text-primary sm:hidden">Propietario</p>
          )}
          {isDetailed && item.description && (
            <p className="mt-0.5 truncate text-xs text-muted-foreground">{item.description}</p>
          )}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-3 text-xs text-muted-foreground">
        <span className={cn("hidden sm:inline", item.my_role === "owner" && "font-medium text-primary")}>
          {item.my_role === "owner" ? "Propietario" : "Miembro"}
        </span>
        <span className="hidden items-center gap-1 tabular-nums sm:inline-flex">
          <Users aria-hidden="true" className="size-3.5" />
          <span className="sr-only">Miembros:</span> {item.member_count}
        </span>
        <span className="font-mono tabular-nums">{item.code}</span>
        <ArrowUpRight aria-hidden="true" className="size-3.5 group-hover:text-primary" />
      </div>
    </Link>
  );
});
