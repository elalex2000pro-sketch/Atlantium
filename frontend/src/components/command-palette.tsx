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
import { api } from "@/lib/api";
import { listBooks } from "@/lib/local-library";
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
  const { user } = useAuth();
  const { cycleTheme } = useTheme();
  const prefersReducedMotion = useReducedMotion();
  const inputRef = useRef<HTMLInputElement>(null);
  const [mounted, setMounted] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [dynamicItems, setDynamicItems] = useState<CommandItem[]>([]);
  const loadedUserRef = useRef<string | null>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  // Atajo global Ctrl+K / Cmd+K (respetando editores enriquecidos donde Ctrl+K inserta enlaces).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        const target = event.target as HTMLElement | null;
        if (
          target?.isContentEditable ||
          target?.closest?.(".ck-content, .ProseMirror, [data-editor-shortcut='link']")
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
    const frame = window.requestAnimationFrame(() => inputRef.current?.focus());
    const userId = user?.id ? String(user.id) : null;
    if (loadedUserRef.current !== userId) {
      loadedUserRef.current = userId;
      setDynamicItems([]);
      void Promise.allSettled([
        api.courses(),
        api.tasks(),
        api.notebooks(),
        userId ? listBooks(userId) : Promise.resolve([]),
      ]).then(([coursesRes, tasksRes, notebooksRes, booksRes]) => {
        if (loadedUserRef.current !== userId) return;
        const next: CommandItem[] = [];
        if (coursesRes.status === "fulfilled") {
          for (const course of coursesRes.value.slice(0, 12)) {
            next.push({
              id: `course-${course.id}`,
              group: "Asignaturas",
              label: course.name,
              meta: course.teacher ?? undefined,
              icon: GraduationCap,
              onSelect: () => navigate("/academics"),
            });
          }
        }
        if (tasksRes.status === "fulfilled") {
          for (const task of tasksRes.value
            .filter((t) => t.status !== "completed" && t.status !== "archived")
            .slice(0, 12)) {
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
          for (const nb of notebooksRes.value.slice(0, 12)) {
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
          for (const book of booksRes.value.slice(0, 10)) {
            next.push({
              id: `book-${book.id}`,
              group: "Biblioteca",
              label: book.title,
              icon: BookOpen,
              onSelect: () => navigate(`/library/${book.id}`),
            });
          }
        }
        setDynamicItems(next);
      });
    }
    return () => window.cancelAnimationFrame(frame);
  }, [open, navigate, user?.id]);

  const staticItems = useMemo<CommandItem[]>(
    () => [
      ...ALL_ITEMS.map((item) => ({
        id: `nav-${item.href}`,
        group: "Secciones",
        label: item.label,
        keywords: item.href === "/localsend" ? "localsend wifi" : item.href === "/office" ? "office word excel" : undefined,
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
        keywords: "crear añadir planificador",
        icon: CalendarPlus,
        onSelect: () => navigate("/planner"),
      },
      {
        id: "act-focus",
        group: "Acciones rápidas",
        label: "Iniciar sesión de enfoque",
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
    [navigate, cycleTheme, onOpenChange],
  );

  const filtered = useMemo(() => {
    const q = normalize(query);
    const pool = q ? [...staticItems, ...dynamicItems] : staticItems;
    if (!q) return pool.slice(0, 14);
    return pool
      .filter((item) => {
        const hay = normalize(`${item.label} ${item.group} ${item.meta ?? ""} ${item.keywords ?? ""}`);
        return hay.includes(q);
      })
      .slice(0, 18);
  }, [query, staticItems, dynamicItems]);

  useEffect(() => {
    if (activeIndex >= filtered.length) setActiveIndex(0);
  }, [filtered.length, activeIndex]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onOpenChange(false);
      } else if (event.key === "ArrowDown") {
        event.preventDefault();
        setActiveIndex((prev) => (filtered.length ? (prev + 1) % filtered.length : 0));
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        setActiveIndex((prev) => (filtered.length ? (prev - 1 + filtered.length) % filtered.length : 0));
      } else if (event.key === "Enter" && filtered[activeIndex]) {
        event.preventDefault();
        filtered[activeIndex].onSelect();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, filtered, activeIndex, onOpenChange]);

  const grouped = useMemo(() => {
    const map = new Map<string, Array<{ item: CommandItem; flatIndex: number }>>();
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
            role="dialog"
            aria-modal="true"
            aria-label="Buscador rápido"
            initial={prefersReducedMotion ? false : { opacity: 0, scale: 0.98, y: -8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.98, y: -6 }}
            transition={{ duration: prefersReducedMotion ? 0 : 0.16, ease: [0.22, 1, 0.36, 1] }}
            onClick={(event) => event.stopPropagation()}
            className="ws-surface w-full max-w-lg overflow-hidden rounded-[12px] border border-black/[0.1] !bg-white/[0.96] shadow-2xl backdrop-blur-xl dark:border-white/[0.12] dark:!bg-[#202020]/[0.96]"
          >
            <div className="flex items-center gap-2.5 border-b border-[var(--ws-border)] px-3.5 py-2.5">
              <Search aria-hidden className="h-4 w-4 shrink-0 text-muted-foreground" />
              <input
                ref={inputRef}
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
                          <Icon aria-hidden className="h-4 w-4 shrink-0 text-muted-foreground" strokeWidth={1.7} />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-medium">{item.label}</span>
                            {item.meta ? (
                              <span className="block truncate text-[11px] text-muted-foreground">{item.meta}</span>
                            ) : null}
                          </span>
                          {active ? (
                            <CornerDownLeft aria-hidden className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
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
