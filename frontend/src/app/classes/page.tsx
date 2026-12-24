"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { memo, useCallback, useEffect, useMemo, useState } from "react";
import {
  Check,
  ChevronRight,
  Copy,
  KeyRound,
  Loader2,
  Plus,
  Search,
  Users,
  X,
} from "lucide-react";

import { usePreferences } from "@/components/preferences-provider";
import { useRealtime } from "@/components/realtime-provider";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PageHeader } from "@/components/ui/page-header";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { ViewToggle } from "@/components/ui/view-toggle";
import { api, ApiError } from "@/lib/api";
import { CLASS_DELETED_EVENT, filterDeletedClasses } from "@/lib/class-cache";
import { getClassIdentity } from "@/lib/class-identity";
import type { SharedClass } from "@/lib/types";
import { cn } from "@/lib/utils";

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return "Error inesperado";
}

type RoleFilter = "all" | "owner" | "member";

const CLASS_GRID = "grid auto-rows-fr gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4";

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
  const [roleFilter, setRoleFilter] = useState<RoleFilter>("all");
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
    return classes.filter((item) => {
      if (roleFilter === "owner" && item.my_role !== "owner") return false;
      if (roleFilter === "member" && item.my_role === "owner") return false;
      if (!query) return true;
      return (
        item.name.toLowerCase().includes(query) ||
        (item.description ?? "").toLowerCase().includes(query) ||
        item.code.toLowerCase().includes(query)
      );
    });
  }, [classes, roleFilter, search]);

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

  const showGhostCard =
    layout === "grid" &&
    !search.trim() &&
    roleFilter === "all" &&
    filteredClasses.length > 0 &&
    filteredClasses.length <= 2;

  return (
    <div
      data-classes-density={density}
      className={cn(
        "mx-auto w-full max-w-screen-2xl min-w-0 px-4 pb-8 pt-2 sm:px-6 lg:px-8",
        isDetailed ? "space-y-6" : "space-y-4",
      )}
    >
      <PageHeader
        title="Aulas"
        subtitle={
          isDetailed
            ? "Comparte apuntes, exámenes y avisos con tu clase."
            : undefined
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              className="h-8 rounded-[7px] bg-primary text-primary-foreground hover:bg-primary/90 aria-expanded:ring-2 aria-expanded:ring-ring/30"
              aria-expanded={showCreate}
              aria-controls="create-class-form"
              disabled={creating}
              onClick={toggleCreate}
            >
              <Plus className="h-4 w-4" />
              Crear aula
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="h-8 rounded-[7px] aria-expanded:ring-2 aria-expanded:ring-ring/30"
              aria-expanded={showJoin}
              aria-controls="join-class-form"
              disabled={joining}
              onClick={toggleJoin}
            >
              <KeyRound className="h-4 w-4" />
              Unirse con código
            </Button>
          </div>
        }
      />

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
          aria-label="Crear aula"
          className="ws-surface p-3.5 sm:p-4"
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
                  placeholder="Para qué usaréis el aula…"
                  maxLength={2000}
                  className="rounded-lg"
                />
              </div>
            </div>
            <div className="flex items-center justify-end gap-2">
              <Button
                type="submit"
                size="sm"
                className="h-8 rounded-[7px]"
                disabled={creating || !name.trim()}
              >
                {creating ? (
                  <Loader2 className="h-4 w-4 motion-safe:animate-spin" />
                ) : (
                  <Plus className="h-4 w-4" />
                )}
                Crear aula
              </Button>
            </div>
          </form>
        </section>

        <section
          id="join-class-form"
          hidden={!showJoin}
          aria-label="Unirse con código"
          className="ws-surface p-3.5 sm:p-4"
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
                  Código del aula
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
                className="h-8 rounded-[7px] sm:shrink-0"
                disabled={joining || code.trim().length < 4}
              >
                {joining ? (
                  <Loader2 className="h-4 w-4 motion-safe:animate-spin" />
                ) : (
                  <KeyRound className="h-4 w-4" />
                )}
                Unirme al aula
              </Button>
            </div>
          </form>
        </section>
      </div>

      {/* Barra de sección + filtro + búsqueda + vista */}
      <section aria-labelledby="my-classes-title" className="space-y-3.5 border-t border-[var(--ws-border)] pt-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <h2 id="my-classes-title" className="text-base font-semibold">Mis aulas</h2>
              {!loading && !loadError && (
                <span className="rounded-full bg-black/[0.045] px-2 py-0.5 text-[11.5px] font-medium tabular-nums text-muted-foreground dark:bg-white/[0.08]">
                  {filteredClasses.length}
                </span>
              )}
            </div>
            {!loading && classes.length > 0 && (
              <SegmentedControl<RoleFilter>
                ariaLabel="Filtrar aulas"
                layoutId="classes-role-filter"
                size="sm"
                value={roleFilter}
                onChange={setRoleFilter}
                options={[
                  { value: "all", label: "Todas" },
                  { value: "owner", label: "Creadas por mí" },
                  { value: "member", label: "Unidas" },
                ]}
              />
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
                  className="h-8 rounded-[7px] pl-8 pr-9 text-sm backdrop-blur-none sm:pr-8"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch("")}
                    aria-label="Limpiar búsqueda"
                    className="absolute right-0 top-1/2 grid -translate-y-1/2 place-items-center rounded p-1.5 text-muted-foreground hover:text-foreground sm:right-1 sm:p-1"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <ViewToggle
                value={layout}
                onChange={setLayout}
                layoutId="classes-view-toggle"
                ariaLabel="Vista de aulas"
              />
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
                className="ws-surface space-y-3 p-4"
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
          <EmptyState
            icon={<Users className="h-5 w-5" aria-hidden="true" />}
            title="Aún no perteneces a ninguna aula"
            description="Crea un aula o únete con el código que te hayan compartido."
            action={
              <Button
                type="button"
                size="sm"
                className="h-8 rounded-[7px]"
                onClick={() => setCreateExpanded(true)}
              >
                <Plus className="h-4 w-4" />
                Crear aula
              </Button>
            }
            secondaryAction={
              <Button
                type="button"
                size="sm"
                variant="secondary"
                className="h-8 rounded-[7px]"
                onClick={() => setJoinExpanded(true)}
              >
                <KeyRound className="h-4 w-4" />
                Unirse con código
              </Button>
            }
          />
        )}

        {!loading && classes.length > 0 && filteredClasses.length === 0 && (
          <p role="status" className="break-words py-6 text-center text-sm text-muted-foreground">
            {search.trim()
              ? `No hay aulas que coincidan con «${search}».`
              : "No hay aulas en este filtro."}
          </p>
        )}

        {!loading && filteredClasses.length > 0 && layout === "grid" && (
          <div data-classes-grid className={CLASS_GRID}>
            {filteredClasses.map((item) => (
              <ClassCard
                key={item.id}
                item={item}
                isDetailed={isDetailed}
              />
            ))}
            {showGhostCard && (
              <button
                type="button"
                onClick={() => setCreateExpanded(true)}
                className="group flex h-full min-h-[126px] flex-col items-center justify-center gap-2 rounded-[12px] border border-dashed border-[var(--ws-border)] bg-transparent p-4 text-center text-muted-foreground transition-colors hover:border-foreground/25 hover:bg-black/[0.02] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:hover:bg-white/[0.03]"
              >
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-black/[0.04] transition-colors group-hover:bg-black/[0.07] dark:bg-white/[0.06] dark:group-hover:bg-white/[0.1]">
                  <Plus className="h-4 w-4" aria-hidden="true" />
                </span>
                <span className="text-[13px] font-medium">Crear o unirse a un aula</span>
              </button>
            )}
          </div>
        )}

        {!loading && filteredClasses.length > 0 && layout === "list" && (
          <div data-classes-list className="ws-surface divide-y divide-[var(--ws-border)] overflow-hidden">
            {filteredClasses.map((item) => (
              <ClassListRow key={item.id} item={item} isDetailed={isDetailed} />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function CopyCodePill({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);

  async function handleCopy(event: React.MouseEvent<HTMLButtonElement>) {
    event.preventDefault();
    event.stopPropagation();
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  }

  return (
    <button
      type="button"
      onClick={(event) => void handleCopy(event)}
      aria-label={copied ? `Código ${code} copiado` : `Copiar código ${code}`}
      title={copied ? "Copiado" : "Copiar código del aula"}
      className="relative z-10 inline-flex h-6 items-center gap-1 rounded-[6px] border border-[var(--ws-border)] bg-black/[0.03] px-1.5 font-mono text-[11px] tabular-nums text-muted-foreground transition-colors hover:bg-black/[0.06] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:bg-white/[0.05] dark:hover:bg-white/[0.1]"
    >
      {copied ? (
        <>
          <Check className="h-3 w-3 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
          <span className="font-sans text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
            Copiado
          </span>
        </>
      ) : (
        <>
          <span>{code}</span>
          <Copy className="h-2.5 w-2.5 opacity-70" aria-hidden="true" />
        </>
      )}
    </button>
  );
}

const ClassCard = memo(function ClassCard({
  item,
  isDetailed,
}: {
  item: SharedClass;
  isDetailed: boolean;
}) {
  const { Icon, iconClass, barClass } = getClassIdentity(item.id, item.name);

  return (
    <div
      data-class-card={item.id}
      className="ws-surface group relative flex h-full min-w-0 flex-col overflow-hidden transition-colors hover:border-foreground/20"
    >
      <span aria-hidden="true" className={cn("h-[3px] w-full shrink-0", barClass)} />
      <div className={cn("flex flex-1 flex-col", isDetailed ? "gap-3 p-4" : "gap-2.5 p-3.5")}>
        <div className="flex min-w-0 items-center gap-2.5">
          <span className={cn("flex size-8 shrink-0 items-center justify-center rounded-lg", iconClass)}>
            <Icon aria-hidden="true" className="size-4" />
          </span>
          <Link
            href={`/classes/${item.id}`}
            className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground after:absolute after:inset-0 focus-visible:outline-none"
            title={item.name}
          >
            {item.name}
          </Link>
          <ChevronRight
            aria-hidden="true"
            className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-foreground"
          />
        </div>
        {isDetailed && item.description?.trim() && (
          <p className="line-clamp-2 break-words text-[13px] leading-5 text-muted-foreground">
            {item.description}
          </p>
        )}
        <div className="mt-auto flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 text-xs text-muted-foreground">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            {item.my_role === "owner" ? (
              <span className="rounded-full bg-black/[0.05] px-2 py-0.5 text-[11px] font-medium text-foreground/80 dark:bg-white/[0.08]">
                Propietario
              </span>
            ) : (
              <span>Miembro</span>
            )}
            <span className="inline-flex items-center gap-1 tabular-nums">
              <Users className="size-3" aria-hidden="true" />
              {item.member_count} {item.member_count === 1 ? "miembro" : "miembros"}
            </span>
          </span>
          <CopyCodePill code={item.code} />
        </div>
      </div>
    </div>
  );
});

const ClassListRow = memo(function ClassListRow({
  item,
  isDetailed,
}: {
  item: SharedClass;
  isDetailed: boolean;
}) {
  const { Icon, iconClass } = getClassIdentity(item.id, item.name);

  return (
    <div
      data-class-card={item.id}
      className="group relative flex min-w-0 items-center justify-between gap-2 px-3 py-2.5 transition-colors hover:bg-black/[0.025] dark:hover:bg-white/[0.04] sm:gap-4 sm:px-4"
    >
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <span className={cn("flex size-8 shrink-0 items-center justify-center rounded-lg", iconClass)}>
          <Icon aria-hidden="true" className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <Link
            href={`/classes/${item.id}`}
            className="block truncate text-sm font-semibold text-foreground after:absolute after:inset-0 focus-visible:outline-none"
            title={item.name}
          >
            {item.name}
          </Link>
          {item.my_role === "owner" && (
            <span className="mt-0.5 inline-block rounded-full bg-black/[0.05] px-1.5 py-px text-[10.5px] font-medium text-foreground/80 dark:bg-white/[0.08] sm:hidden">
              Propietario
            </span>
          )}
          {isDetailed && item.description && (
            <p className="mt-0.5 truncate text-xs text-muted-foreground">{item.description}</p>
          )}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-3 text-xs text-muted-foreground">
        {item.my_role === "owner" ? (
          <span className="hidden rounded-full bg-black/[0.05] px-2 py-0.5 text-[11px] font-medium text-foreground/80 dark:bg-white/[0.08] sm:inline">
            Propietario
          </span>
        ) : (
          <span className="hidden sm:inline">Miembro</span>
        )}
        <span className="hidden items-center gap-1 tabular-nums sm:inline-flex">
          <Users aria-hidden="true" className="size-3.5" />
          <span className="sr-only">Miembros:</span> {item.member_count}
        </span>
        <CopyCodePill code={item.code} />
        <ChevronRight
          aria-hidden="true"
          className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-foreground"
        />
      </div>
    </div>
  );
});
