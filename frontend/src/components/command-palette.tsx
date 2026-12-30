"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  BookOpen,
  CalendarPlus,
  CheckSquare,
  CornerDownLeft,
  FilePlus2,
  GraduationCap,
  NotebookPen,
  Search,
  Sparkles,
  SunMoon,
  Target,
} from "lucide-react";

import { useAuth } from "@/components/auth-provider";
import { useTheme } from "@/components/theme-provider";
import { useDialogFocus } from "@/hooks/use-dialog-focus";
import { api, apiRequest, STUDY_DATA_CHANGED } from "@/lib/api";
import { LIBRARY_CATALOG_CHANGED, listBooks } from "@/lib/local-library";
import { openSection, destination, type Item } from "@/lib/workspace";
import { useFocusTimer } from "./focus/focus-timer-provider";
import { ALL_ITEMS } from "@/lib/navigation";
import { cn } from "@/lib/utils";

interface CommandItem {
  id: string;
  group: string;
  label: string;
  meta?: string;
  keywords?: string;
  icon: typeof Search;
  onSelect: () => void;
}

function normalize(value: string): string {
  return value.trim().normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

export function CommandPalette({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const timer = useFocusTimer();
  const { user } = useAuth();
  const { cycleTheme } = useTheme();
  const prefersReducedMotion = useReducedMotion();
  const inputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const [mounted, setMounted] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [index, setIndex] = useState<{
    owner: string;
    items: CommandItem[];
  } | null>(null);
  const [revision, setRevision] = useState(0);
  const lookup = useRef<{ owner: string; expires: number } | null>(null);
  useDialogFocus({
    open: open && mounted,
    dialog: dialogRef,
    initialFocus: inputRef,
    onClose: () => onOpenChange(false),
  });

  useEffect(() => {
    setMounted(true);
    const invalidate = () => {
      lookup.current = null;
      setRevision((value) => value + 1);
    };
    window.addEventListener(STUDY_DATA_CHANGED, invalidate);
    window.addEventListener(LIBRARY_CATALOG_CHANGED, invalidate);
    window.addEventListener("online", invalidate);
    return () => {
      window.removeEventListener(STUDY_DATA_CHANGED, invalidate);
      window.removeEventListener(LIBRARY_CATALOG_CHANGED, invalidate);
      window.removeEventListener("online", invalidate);
    };
  }, []);

  useEffect(() => {
    lookup.current = null;
    setIndex(null);
  }, [user?.id]);

  // Atajo global Ctrl+K / Cmd+K (respetando editores enriquecidos donde Ctrl+K inserta enlaces).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        const target = event.target as HTMLElement | null;
        if (
          target?.isContentEditable ||
          (!open && target?.closest('[aria-modal="true"]')) ||
          target?.closest?.(
            ".ck-content, .ProseMirror, [data-editor-shortcut='link']",
          )
        ) {
          return;
        }
        event.preventDefault();
        onOpenChange(!open);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onOpenChange]);

  const navigate = useCallback(
    (href: string) => {
      onOpenChange(false);
      router.push(href);
    },
    [onOpenChange, router],
  );

  // Carga diferida de cursos, tareas, cuadernos y libros locales aislados por cuenta.
  useEffect(() => {
    if (!open) {
      setQuery("");
      setActiveIndex(0);
      return;
    }
    const userId = user?.id;
    if (!userId) return;
    if (
      lookup.current?.owner !== userId ||
      lookup.current.expires <= Date.now()
    ) {
      // Limitar las consultas repetidas y renovar también cambios hechos en otra pestaña.
      const request = { owner: userId, expires: Date.now() + 60_000 };
      lookup.current = request;
      setIndex(null);
      void Promise.allSettled([
        api.courses(),
        api.tasks(),
        api.notebooks(),
        listBooks(userId),
        apiRequest<Item[]>("/api/v1/workspace", { cache: "no-store" }),
        import("@/lib/canvas-store").then((m) => m.listCanvasBoards(userId)),
      ]).then(
        ([
          coursesRes,
          tasksRes,
          notebooksRes,
          booksRes,
          materialsRes,
          boardsRes,
        ]) => {
          if (lookup.current !== request) return;
          const next: CommandItem[] = [];
          if (coursesRes.status === "fulfilled") {
            for (const course of coursesRes.value) {
              next.push({
                id: `course-${course.id}`,
                group: "Asignaturas",
                label: course.name,
                meta: course.teacher ?? undefined,
                icon: GraduationCap,
                onSelect: () => navigate(`/academics?course=${course.id}`),
              });
            }
          }
          if (tasksRes.status === "fulfilled") {
            for (const task of tasksRes.value.filter(
              (t) => t.status !== "completed" && t.status !== "archived",
            )) {
              next.push({
                id: `task-${task.id}`,
                group: "Tareas",
                label: task.title,
                icon: CheckSquare,
                onSelect: () => navigate(`/planner?task=${task.id}`),
              });
            }
          }
          if (notebooksRes.status === "fulfilled") {
            for (const nb of notebooksRes.value) {
              if (nb.user_id !== userId) continue;
              next.push({
                id: `nb-${nb.id}`,
                group: "Cuadernos",
                label: nb.title || "Cuaderno sin título",
                icon: NotebookPen,
                onSelect: () => navigate(`/documents?notebook=${nb.id}`),
              });
            }
          }
          if (booksRes.status === "fulfilled") {
            for (const book of booksRes.value) {
              next.push({
                id: `book-${book.id}`,
                group: "Biblioteca",
                label: book.title,
                icon: BookOpen,
                onSelect: () => navigate(`/library/${book.id}`),
              });
            }
          }
          if (materialsRes.status === "fulfilled") {
            for (const material of materialsRes.value) {
              if (
                material.deleted ||
                (!material.shared &&
                  material.kind !== "office" &&
                  material.kind !== "file")
              )
                continue;
              next.push({
                id: "material-" + material.id,
                group: material.shared ? "Aulas" : "Documentos",
                label: material.title,
                icon: FilePlus2,
                onSelect: () => {
                  if (material.kind === "file" && !material.shared) {
                    onOpenChange(false);
                    window.dispatchEvent(
                      new CustomEvent("atl-workspace", {
                        detail: {
                          section: "Materiales",
                          target: "file:" + material.id,
                        },
                      }),
                    );
                  } else navigate(destination(material));
                },
              });
            }
          }
          if (boardsRes.status === "fulfilled")
            for (const board of boardsRes.value) {
              next.push({
                id: "board-" + board.id,
                group: "Pizarras",
                label: board.name,
                icon: FilePlus2,
                onSelect: () =>
                  navigate("/documents?board=" + encodeURIComponent(board.id)),
              });
            }
          setIndex({ owner: userId, items: next });
          if (
            [coursesRes, tasksRes, notebooksRes, booksRes].some(
              (result) => result.status === "rejected",
            )
          ) {
            lookup.current = null;
          }
        },
      );
    }
  }, [open, navigate, onOpenChange, user?.id, revision]);

  const staticItems = useMemo<CommandItem[]>(
    () => [
      ...(
        [
          "Crear",
          "Favoritos",
          "Papelera",
          "Materiales",
          "Historial",
          "Recientes",
          "Atajos",
        ] as const
      ).map((section) => ({
        id: "space-" + section,
        group: "Acciones rápidas",
        label: section,
        keywords: "abrir " + section,
        meta: section === "Crear" ? "Ctrl Alt N" : undefined,
        icon: FilePlus2,
        onSelect: () => {
          onOpenChange(false);
          openSection(section);
        },
      })),
      {
        id: "new-note",
        label: "Nuevo cuaderno",
        keywords: "crear apunte",
        group: "Acciones rápidas",
        icon: NotebookPen,
        onSelect: () => navigate("/documents?new=notebook"),
      },
      {
        id: "start-study",
        label:
          timer.running || timer.paused
            ? "Volver a la sesión de estudio"
            : "Iniciar una sesión de 25 minutos",
        group: "Acciones rápidas",
        icon: Target,
        onSelect: () => {
          timer.startStudy();
          navigate("/focus");
        },
      },
      {
        id: "new-document",
        label: "Nuevo documento",
        keywords: "crear documento",
        group: "Acciones rápidas",
        icon: FilePlus2,
        onSelect: () => navigate("/documents?new=document"),
      },
      {
        id: "new-sheet",
        label: "Nueva hoja de cálculo",
        keywords: "crear hoja",
        group: "Acciones rápidas",
        icon: FilePlus2,
        onSelect: () => navigate("/documents?new=sheet"),
      },
      {
        id: "new-board",
        label: "Nueva pizarra",
        keywords: "crear pizarra",
        group: "Acciones rápidas",
        icon: FilePlus2,
        onSelect: () => navigate("/documents?new=board"),
      },
      {
        id: "pending",
        label: "Consultar tareas pendientes",
        group: "Acciones rápidas",
        icon: CheckSquare,
        onSelect: () => navigate("/planner"),
      },
      ...ALL_ITEMS.map((item) => ({
        id: `nav-${item.href}`,
        group: "Secciones",
        label: item.label,
        keywords:
          item.href === "/localsend"
            ? "localsend wifi"
            : item.href === "/office"
              ? "office word excel"
              : undefined,
        icon: item.icon,
        onSelect: () => navigate(item.href),
      })),
      {
        id: "nav-office",
        group: "Secciones",
        label: "Documentos y hojas",
        meta: "Ofimática",
        keywords: "office word excel academic",
        icon: FilePlus2,
        onSelect: () => navigate("/office"),
      },
      {
        id: "act-task",
        group: "Acciones rápidas",
        label: "Nueva tarea",
        keywords: "crear tarea añadir planificador",
        icon: CalendarPlus,
        onSelect: () => navigate("/planner?new=task"),
      },
      {
        id: "act-focus",
        group: "Acciones rápidas",
        label: "Abrir el temporizador de enfoque",
        keywords: "pomodoro temporizador",
        icon: Target,
        onSelect: () => navigate("/focus"),
      },
      {
        id: "act-theme",
        group: "Acciones rápidas",
        label: "Cambiar tema (claro / oscuro / sistema)",
        keywords: "apariencia modo oscuro",
        icon: SunMoon,
        onSelect: () => {
          cycleTheme();
          onOpenChange(false);
        },
      },
      {
        id: "act-review",
        group: "Acciones rápidas",
        label: "Abrir repaso de cuadernos",
        keywords: "tarjetas mazos cuestionario",
        icon: Sparkles,
        onSelect: () => navigate("/review"),
      },
    ],
    [navigate, cycleTheme, onOpenChange, timer],
  );

  const filtered = useMemo(() => {
    const q = normalize(query);
    const pool =
      q && index && index.owner === user?.id
        ? [...staticItems, ...index.items]
        : staticItems;
    if (!q) return pool;
    return pool
      .filter((item) => {
        const hay = normalize(
          `${item.label} ${item.group} ${item.meta ?? ""} ${item.keywords ?? ""}`,
        );
        return hay.includes(q);
      })
      .slice(0, 18);
  }, [query, staticItems, index, user?.id]);

  useEffect(() => {
    if (activeIndex >= filtered.length) setActiveIndex(0);
  }, [filtered.length, activeIndex]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing || event.target !== inputRef.current) return;
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setActiveIndex((prev) =>
          filtered.length ? (prev + 1) % filtered.length : 0,
        );
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        setActiveIndex((prev) =>
          filtered.length ? (prev - 1 + filtered.length) % filtered.length : 0,
        );
      } else if (event.key === "Enter" && filtered[activeIndex]) {
        event.preventDefault();
        filtered[activeIndex].onSelect();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, filtered, activeIndex]);

  useEffect(() => {
    if (open)
      dialogRef.current
        ?.querySelector("[data-active-result]")
        ?.scrollIntoView({ block: "nearest" });
  }, [open, activeIndex]);

  const grouped = useMemo(() => {
    const map = new Map<
      string,
      Array<{ item: CommandItem; flatIndex: number }>
    >();
    filtered.forEach((item, flatIndex) => {
      const list = map.get(item.group) ?? [];
      list.push({ item, flatIndex });
      map.set(item.group, list);
    });
    return Array.from(map.entries());
  }, [filtered]);

  if (!mounted) return null;

  return createPortal(
    <AnimatePresence>
      {open ? (
        <motion.div
          key="command-palette-backdrop"
          initial={prefersReducedMotion ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: prefersReducedMotion ? 0 : 0.14 }}
          onClick={() => onOpenChange(false)}
          className="fixed inset-0 z-[95] flex items-start justify-center bg-black/35 px-4 pt-[14vh] backdrop-blur-[2px] dark:bg-black/55"
        >
          <motion.section
            ref={dialogRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label="Buscador rápido"
            initial={
              prefersReducedMotion ? false : { opacity: 0, scale: 0.98, y: -8 }
            }
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={
              prefersReducedMotion
                ? { opacity: 0 }
                : { opacity: 0, scale: 0.98, y: -6 }
            }
            transition={{
              duration: prefersReducedMotion ? 0 : 0.16,
              ease: [0.22, 1, 0.36, 1],
            }}
            onClick={(event) => event.stopPropagation()}
            className="ws-surface w-full max-w-lg overflow-hidden rounded-[12px] border border-black/[0.1] !bg-white/[0.96] shadow-2xl backdrop-blur-xl dark:border-white/[0.12] dark:!bg-[#202020]/[0.96]"
          >
            <div className="flex items-center gap-2.5 border-b border-[var(--ws-border)] px-3.5 py-2.5">
              <Search
                aria-hidden
                className="h-4 w-4 shrink-0 text-muted-foreground"
              />
              <input
                ref={inputRef}
                aria-label="Buscar en Atlantium"
                type="text"
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setActiveIndex(0);
                }}
                placeholder="Ir a sección, asignatura, tarea o apunte…"
                className="min-w-0 flex-1 bg-transparent text-[13.5px] text-foreground placeholder:text-muted-foreground focus:outline-none"
              />
              <kbd className="hidden rounded-[5px] border border-[var(--ws-border)] bg-black/[0.03] px-1.5 py-0.5 text-[10.5px] font-medium text-muted-foreground dark:bg-white/[0.05] sm:inline">
                Esc
              </kbd>
            </div>

            <div className="max-h-[min(56vh,380px)] overflow-y-auto p-1.5">
              {grouped.length === 0 ? (
                <p className="px-3 py-8 text-center text-[13px] text-muted-foreground">
                  No se encontraron resultados para «{query}».
                </p>
              ) : (
                grouped.map(([group, entries]) => (
                  <div key={group} className="mb-1.5 last:mb-0">
                    <p className="px-2.5 py-1 text-[11px] font-medium text-muted-foreground">
                      {group}
                    </p>
                    {entries.map(({ item, flatIndex }) => {
                      const Icon = item.icon;
                      const active = flatIndex === activeIndex;
                      return (
                        <button
                          key={item.id}
                          data-active-result={active ? "" : undefined}
                          type="button"
                          onMouseEnter={() => setActiveIndex(flatIndex)}
                          onClick={item.onSelect}
                          className={cn(
                            "flex w-full items-center gap-2.5 rounded-[7px] px-2.5 py-2 text-left text-[13px] transition-colors",
                            active
                              ? "bg-black/[0.06] text-foreground dark:bg-white/[0.1]"
                              : "text-foreground/85 hover:bg-black/[0.04] dark:hover:bg-white/[0.06]",
                          )}
                        >
                          <Icon
                            aria-hidden
                            className="h-4 w-4 shrink-0 text-muted-foreground"
                            strokeWidth={1.7}
                          />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-medium">
                              {item.label}
                            </span>
                            {item.meta ? (
                              <span className="block truncate text-[11px] text-muted-foreground">
                                {item.meta}
                              </span>
                            ) : null}
                          </span>
                          {active ? (
                            <CornerDownLeft
                              aria-hidden
                              className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
                            />
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                ))
              )}
            </div>
          </motion.section>
        </motion.div>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
}
