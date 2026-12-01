"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { memo, useCallback, useEffect, useMemo, useState } from "react";
import {
  BookOpen,
  ChevronDown,
  ChevronUp,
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

interface BannerTheme {
  surface: string;
  gradientSurface: string;
  iconBg: string;
  iconColor: string;
  accentBar: string;
}

const BANNER_THEMES: BannerTheme[] = [
  {
    surface: "bg-sky-500/[0.08] dark:bg-sky-400/[0.12]",
    gradientSurface: "bg-gradient-to-br from-sky-500/18 via-sky-500/8 to-transparent",
    iconBg: "bg-sky-500/12 text-sky-700 dark:bg-sky-400/20 dark:text-sky-200",
    iconColor: "text-sky-700/20 dark:text-sky-300/20",
    accentBar: "bg-sky-500/50",
  },
  {
    surface: "bg-emerald-500/[0.08] dark:bg-emerald-400/[0.12]",
    gradientSurface: "bg-gradient-to-br from-emerald-500/18 via-emerald-500/8 to-transparent",
    iconBg: "bg-emerald-500/12 text-emerald-700 dark:bg-emerald-400/20 dark:text-emerald-200",
    iconColor: "text-emerald-700/20 dark:text-emerald-300/20",
    accentBar: "bg-emerald-500/50",
  },
  {
    surface: "bg-violet-500/[0.08] dark:bg-violet-400/[0.12]",
    gradientSurface: "bg-gradient-to-br from-violet-500/18 via-violet-500/8 to-transparent",
    iconBg: "bg-violet-500/12 text-violet-700 dark:bg-violet-400/20 dark:text-violet-200",
    iconColor: "text-violet-700/20 dark:text-violet-300/20",
    accentBar: "bg-violet-500/50",
  },
  {
    surface: "bg-amber-500/[0.09] dark:bg-amber-400/[0.12]",
    gradientSurface: "bg-gradient-to-br from-amber-500/18 via-amber-500/8 to-transparent",
    iconBg: "bg-amber-500/14 text-amber-800 dark:bg-amber-400/20 dark:text-amber-200",
    iconColor: "text-amber-700/20 dark:text-amber-300/20",
    accentBar: "bg-amber-500/50",
  },
  {
    surface: "bg-rose-500/[0.08] dark:bg-rose-400/[0.12]",
    gradientSurface: "bg-gradient-to-br from-rose-500/18 via-rose-500/8 to-transparent",
    iconBg: "bg-rose-500/12 text-rose-700 dark:bg-rose-400/20 dark:text-rose-200",
    iconColor: "text-rose-700/20 dark:text-rose-300/20",
    accentBar: "bg-rose-500/50",
  },
  {
    surface: "bg-teal-500/[0.08] dark:bg-teal-400/[0.12]",
    gradientSurface: "bg-gradient-to-br from-teal-500/18 via-teal-500/8 to-transparent",
    iconBg: "bg-teal-500/12 text-teal-700 dark:bg-teal-400/20 dark:text-teal-200",
    iconColor: "text-teal-700/20 dark:text-teal-300/20",
    accentBar: "bg-teal-500/50",
  },
];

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
  const { density, gradients } = usePreferences();
  const isDetailed = density === "detailed";

  const [classes, setClasses] = useState<SharedClass[]>([]);
  const [loading, setLoading] = useState(true);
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

  const empty = !loading && classes.length === 0;
  const showCreate = createExpanded ?? empty;
  const showJoin = joinExpanded ?? empty;

  const load = useCallback(async () => {
    setClasses(filterDeletedClasses(await api.classes()));
  }, []);

  useEffect(() => {
    load()
      .catch((e) => setError(errorMessage(e)))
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
        "mx-auto w-full max-w-[1680px] px-4 py-5 sm:px-6",
        isDetailed ? "space-y-6" : "space-y-4",
      )}
    >
      <header className="flex flex-col gap-4 border-b border-border/60 pb-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-border/60 bg-primary/10 text-primary">
            <Users className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h1 className="text-2xl font-semibold tracking-tight">Aulas</h1>
            {isDetailed && (
              <p className="mt-0.5 text-sm text-muted-foreground">
                Tus clases, trabajos, calendario y materiales compartidos en un solo lugar.
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            className="rounded-lg"
            aria-expanded={showCreate}
            aria-controls="create-class-form"
            disabled={creating}
            onClick={toggleCreate}
          >
            <Plus className="h-4 w-4" />
            Crear una clase
            {showCreate ? (
              <ChevronUp className="h-3.5 w-3.5 opacity-80" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5 opacity-80" />
            )}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="rounded-lg"
            aria-expanded={showJoin}
            aria-controls="join-class-form"
            disabled={joining}
            onClick={toggleJoin}
          >
            <KeyRound className="h-4 w-4" />
            Unirse con código
            {showJoin ? (
              <ChevronUp className="h-3.5 w-3.5 opacity-70" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5 opacity-70" />
            )}
          </Button>
        </div>
      </header>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-2.5 text-sm text-destructive"
        >
          {error}
        </div>
      )}

      {/* Formularios plegables (permanecen montados con hidden para preservar borradores al plegar o cambiar densidad) */}
      <div
        hidden={!showCreate && !showJoin}
        className={cn(
          "grid gap-4",
          showCreate && showJoin ? "lg:grid-cols-2" : "grid-cols-1 max-w-2xl",
        )}
      >
        <section
          id="create-class-form"
          hidden={!showCreate}
          aria-label="Crear una clase"
          className="app-glass rounded-xl border border-border/60 p-4 shadow-sm"
        >
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              <Plus className="h-4 w-4 text-primary" />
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
                  <Loader2 className="h-4 w-4 animate-spin" />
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
          className="app-glass rounded-xl border border-border/60 p-4 shadow-sm"
        >
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              <KeyRound className="h-4 w-4 text-primary" />
              Incorporarse mediante código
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
                  <Loader2 className="h-4 w-4 animate-spin" />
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
      <section className="space-y-3" aria-label="Mis aulas">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <h2 className="text-base font-semibold tracking-tight">Mis aulas</h2>
            {!loading && (
              <span className="rounded-md border border-border/60 bg-muted/50 px-2 py-0.5 text-xs text-muted-foreground">
                {filteredClasses.length}
              </span>
            )}
          </div>

          {!loading && classes.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-full sm:w-60">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Buscar aulas…"
                  aria-label="Buscar aulas"
                  className="h-8 rounded-lg pl-8 pr-7 text-xs"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch("")}
                    aria-label="Limpiar búsqueda"
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground"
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
                    "inline-flex h-7 w-7 items-center justify-center rounded-md transition-colors",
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
                    "inline-flex h-7 w-7 items-center justify-center rounded-md transition-colors",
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
          <div className="grid auto-rows-fr gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
            {[0, 1, 2].map((index) => (
              <div
                key={index}
                className="app-glass h-44 animate-pulse rounded-xl border border-border/50"
              />
            ))}
          </div>
        )}

        {!loading && classes.length === 0 && (
          <div className="app-glass rounded-xl border border-border/60 p-6 text-center">
            <p className="text-sm font-medium">Aún no perteneces a ninguna aula</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Crea una y comparte el código con tus compañeros, o únete con el código que te hayan
              pasado.
            </p>
          </div>
        )}

        {!loading && classes.length > 0 && filteredClasses.length === 0 && (
          <div className="app-glass rounded-xl border border-border/60 p-5 text-sm text-muted-foreground">
            No hay aulas que coincidan con «{search}».
          </div>
        )}

        {!loading && filteredClasses.length > 0 && layout === "grid" && (
          <div
            data-classes-grid
            className="grid auto-rows-fr gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4"
          >
            {filteredClasses.map((item) => (
              <ClassCard
                key={item.id}
                item={item}
                isDetailed={isDetailed}
                gradients={gradients}
              />
            ))}
          </div>
        )}

        {!loading && filteredClasses.length > 0 && layout === "list" && (
          <div data-classes-list className="space-y-2">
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
  gradients,
}: {
  item: SharedClass;
  isDetailed: boolean;
  gradients: boolean;
}) {
  const theme = BANNER_THEMES[hashIndex(item.id, BANNER_THEMES.length)];
  const Icon = CARD_ICONS[hashIndex(item.name, CARD_ICONS.length)];

  return (
    <Link
      href={`/classes/${item.id}`}
      data-class-card={item.id}
      className={cn(
        "app-glass group flex h-full flex-col overflow-hidden rounded-xl border border-border/60 shadow-sm transition-colors hover:border-primary/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50",
        isDetailed ? "min-h-[212px]" : "min-h-[164px]",
      )}
    >
      {/* Cabecera visual sobria y uniforme */}
      <div
        className={cn(
          "relative flex shrink-0 items-start justify-between border-b border-border/40 px-4 py-3",
          isDetailed ? "h-20" : "h-14",
          gradients ? theme.gradientSurface : theme.surface,
        )}
      >
        <span
          aria-hidden="true"
          className={cn("absolute inset-x-0 top-0 h-0.5", theme.accentBar)}
        />
        <span
          className={cn(
            "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border/40",
            theme.iconBg,
          )}
        >
          <Icon className="h-4 w-4" />
        </span>
        {item.my_role === "owner" ? (
          <span className="rounded-md border border-primary/25 bg-background/85 px-2 py-0.5 text-[11px] font-medium text-primary">
            Propietario
          </span>
        ) : (
          <span className="rounded-md border border-border/60 bg-background/80 px-2 py-0.5 text-[11px] text-muted-foreground">
            Miembro
          </span>
        )}
      </div>

      {/* Cuerpo con altura homogénea */}
      <div className="flex flex-1 flex-col justify-between gap-3 p-4">
        <div className="min-w-0 space-y-1">
          <p className="line-clamp-1 font-semibold tracking-tight text-foreground group-hover:text-primary">
            {item.name}
          </p>
          {isDetailed && (
            <p className="line-clamp-2 min-h-[2.25rem] text-xs leading-relaxed text-muted-foreground">
              {item.description?.trim() || "Espacio compartido de clase y materiales."}
            </p>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-border/40 pt-2.5 text-xs text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <Users className="h-3.5 w-3.5 shrink-0" />
            {item.member_count} {item.member_count === 1 ? "miembro" : "miembros"}
          </span>
          <span className="rounded bg-muted/60 px-1.5 py-0.5 font-mono text-[11px] tracking-wider text-foreground/80">
            {item.code}
          </span>
        </div>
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
  const theme = BANNER_THEMES[hashIndex(item.id, BANNER_THEMES.length)];
  const Icon = CARD_ICONS[hashIndex(item.name, CARD_ICONS.length)];

  return (
    <Link
      href={`/classes/${item.id}`}
      data-class-card={item.id}
      className="app-glass group flex items-center justify-between gap-4 rounded-xl border border-border/60 px-4 py-3 transition-colors hover:border-primary/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
    >
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <span
          className={cn(
            "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border/40",
            theme.iconBg,
          )}
        >
          <Icon className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <p className="truncate font-semibold text-foreground group-hover:text-primary">
              {item.name}
            </p>
            {item.my_role === "owner" && (
              <span className="shrink-0 rounded-md border border-primary/25 bg-primary/10 px-1.5 py-0.5 text-[11px] font-medium text-primary">
                Propietario
              </span>
            )}
          </div>
          {isDetailed && item.description && (
            <p className="mt-0.5 truncate text-xs text-muted-foreground">{item.description}</p>
          )}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-3 text-xs text-muted-foreground">
        <span className="hidden items-center gap-1 sm:inline-flex">
          <Users className="h-3.5 w-3.5" />
          {item.member_count}
        </span>
        <span className="rounded bg-muted/60 px-2 py-0.5 font-mono text-[11px] tracking-wider text-foreground/80">
          {item.code}
        </span>
      </div>
    </Link>
  );
});
