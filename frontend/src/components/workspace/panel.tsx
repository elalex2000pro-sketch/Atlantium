"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createPortal } from "react-dom";
import { ChevronLeft, ChevronRight, Ellipsis, Star, X } from "lucide-react";
import { useDialogFocus } from "@/hooks/use-dialog-focus";
import { useSaveEntries } from "@/hooks/use-save-status";
import { LIBRARY_CATEGORIES } from "@/lib/library-categories";
import { reminderDateAfter } from "@/lib/task-snooze";
import { ALL_ITEMS } from "@/lib/navigation";
import { api, apiRequest, STUDY_DATA_CHANGED } from "@/lib/api";
import { restoreTaskExclusion } from "@/lib/task-store";
import { formatBytes } from "@/lib/local-library";
import {
  announceUndo,
  destination,
  itemKey,
  labels,
  preferences,
  shortcuts,
  updatePreferences,
  type Item,
  type Section,
} from "@/lib/workspace";
import {
  act,
  catalog,
  verifyOwner,
  type Operation,
} from "@/lib/workspace-actions";
import Preview from "./preview";

const sections: Section[] = [
  "Crear",
  "Materiales",
  "Favoritos",
  "Recientes",
  "Papelera",
  "Historial",
  "Atajos",
];
const quick = [
  ["Tarea", "/planner?new=task"],
  ["Cuaderno", "/documents?new=notebook"],
  ["Documento", "/documents?new=document"],
  ["Hoja de cálculo", "/documents?new=sheet"],
  ["Pizarra", "/documents?new=board"],
];
const button = "rounded-lg border px-3 py-2 hover:bg-muted disabled:opacity-50";
export default function Panel({
  owner,
  initial,
  close,
  target,
}: {
  owner: string;
  target: string;
  initial: Section;
  close: () => void;
}) {
  const router = useRouter();
  const dialog = useRef<HTMLDivElement>(null);
  const [section, setSection] = useState(initial);
  const [courses, setCourses] = useState<{ id: string; name: string }[]>([]);
  const requested = useRef(target);
  const [items, setItems] = useState<Item[]>([]);
  const [selected, select] = useState<string[]>([]);
  const [preview, setPreview] = useState<Item | null>(null);
  const [moving, setMoving] = useState(false);
  const [folder, setFolder] = useState("");
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [partial, setPartial] = useState(false);
  const [history, setHistory] = useState(
    () => preferences(owner).history || [],
  );
  const saves = useSaveEntries();
  const held = useRef(false);
  const long = useRef<ReturnType<typeof setTimeout>>();
  const anchor = useRef("");
  const request = useRef(0);
  const active = useRef(true);
  const inTrash = section === "Papelera";
  const listing = ["Materiales", "Recientes", "Favoritos", "Papelera"].includes(
    section,
  );
  function dismiss() {
    if (!busy) {
      if (preview) setPreview(null);
      else close();
    }
  }
  useDialogFocus({ open: true, dialog, onClose: dismiss });
  const refresh = useCallback(async () => {
    const version = ++request.current;
    void api
      .courses()
      .then((values) => {
        if (version === request.current) setCourses(values);
      })
      .catch(() => {});
    setLoading(true);
    try {
      const data = await catalog(owner);
      if (version === request.current) {
        setItems(data.items);
        setPartial(data.partial);
        if (requested.current) {
          const found = data.items.find(
            (i) => itemKey(i) === requested.current && !i.deleted,
          );
          if (found) {
            select([requested.current]);
            anchor.current = requested.current;
          } else setMessage("Este material ya no está disponible.");
          requested.current = "";
        }
      }
    } catch {
      setMessage("No se pudieron cargar los materiales.");
    } finally {
      if (version === request.current) setLoading(false);
    }
  }, [owner]);
  useEffect(() => {
    active.current = true;
    const update = () => {
      if (!busyRef.current) {
        select([]);
        void refresh();
      }
    };
    if (listing) {
      update();
      window.addEventListener("atl-refresh", update);
    }
    return () => {
      active.current = false;
      clearTimeout(long.current);
      window.removeEventListener("atl-refresh", update);
    };
  }, [listing, refresh]);
  const filtered = items
    .filter(
      (it) =>
        !!it.deleted === inTrash &&
        (!folder || it.folder === folder) &&
        (section !== "Favoritos" || it.favorite) &&
        (section !== "Recientes" || it.opened) &&
        (it.title + " " + labels[it.kind])
          .toLowerCase()
          .includes(filter.trim().toLowerCase()),
    )
    .sort((a, b) =>
      section === "Recientes"
        ? (b.opened || "").localeCompare(a.opened || "")
        : a.title.localeCompare(b.title, "es"),
    );
  const chosen = filtered.filter((it) => selected.includes(itemKey(it)));
  const dirs = Array.from(
    new Set(
      items.filter((it) => !it.deleted && it.folder).map((it) => it.folder!),
    ),
  );
  function choose(it: Item, range = false) {
    const key = itemKey(it),
      i = filtered.findIndex((t) => itemKey(t) === anchor.current),
      j = filtered.indexOf(it);
    if (range && i >= 0)
      select(filtered.slice(Math.min(i, j), Math.max(i, j) + 1).map(itemKey));
    else {
      anchor.current = key;
      select((old) =>
        old.includes(key) ? old.filter((k) => k !== key) : [...old, key],
      );
    }
  }
  function context(it: Item) {
    if (!selected.includes(itemKey(it))) select([itemKey(it)]);
    requestAnimationFrame(() =>
      dialog.current
        ?.querySelector<HTMLButtonElement>("[data-operations] button")
        ?.focus(),
    );
  }
  function go(href: string) {
    close();
    router.push(href);
  }
  async function run(op: Operation, batch = chosen, value?: string) {
    if (busy || !batch.length) return;
    if (
      batch.some((it) => it.shared) &&
      !["favorite", "unfavorite", "duplicate"].includes(op)
    ) {
      setMessage("Selecciona solo materiales personales.");
      return;
    }
    if (
      op === "purge" &&
      !confirm(
        "¿Eliminar definitivamente " +
          batch.length +
          " elementos? No se podrán recuperar.",
      )
    )
      return;
    if (
      op === "trash" &&
      batch.length > 1 &&
      !confirm("¿Mover " + batch.length + " elementos a la papelera?")
    )
      return;
    if (op === "move" && value === undefined) {
      setMoving(true);
      return;
    }
    setBusy(true);
    setMoving(false);
    setMessage("");
    const done: Item[] = [],
      failed: string[] = [];
    let reason = "";
    const remote = batch.filter(
      (it) => it.kind !== "pdf" && it.kind !== "board",
    );
    const grouped =
      remote.length > 1 &&
      ["move", "favorite", "unfavorite", "trash", "restore", "purge"].includes(
        op,
      );
    if (grouped) {
      for (let offset = 0; offset < remote.length; offset += 50) {
        const part = remote.slice(offset, offset + 50);
        try {
          verifyOwner(owner);
          const results = await apiRequest<{ ok: boolean }[]>(
            "/api/v1/workspace/batch",
            {
              method: "POST",
              body: JSON.stringify({
                items: part.map(({ kind, id }) => ({
                  kind,
                  id,
                  action: op,
                  folder: value || "",
                })),
              }),
            },
          );
          verifyOwner(owner);
          part.forEach((it, i) => {
            if (results[i]?.ok) {
              done.push(it);
              if (op === "restore" && it.kind === "task")
                restoreTaskExclusion("deleted", it.id);
            } else failed.push(itemKey(it));
          });
        } catch {
          failed.push(...part.map(itemKey));
          reason = "Comprueba el estado antes de reintentar.";
        }
      }
      window.dispatchEvent(new Event(STUDY_DATA_CHANGED));
    }
    for (const it of batch) {
      if (grouped && remote.includes(it)) continue;
      if (!active.current) break;
      try {
        await act(owner, it, op, value);
        done.push(it);
      } catch (e) {
        failed.push(itemKey(it));
        reason = e instanceof Error ? e.message : "Inténtalo de nuevo.";
      }
    }
    if (!active.current) return;
    if (done.length) window.dispatchEvent(new Event("atl-refresh"));
    if (
      done.length &&
      ["trash", "move", "date", "course", "category"].includes(op)
    ) {
      announceUndo(
        owner,
        done,
        op === "trash" ? "restore" : op,
        done.map((i) =>
          op === "date"
            ? i.due || null
            : op === "course"
              ? i.course || null
              : op === "category"
                ? i.category || null
                : i.folder || "",
        ),
      );
    }
    if (op === "move") setFolder("");
    setMessage(
      [
        done.length === 1 ? "1 elemento procesado." : done.length + " elementos procesados.",
        failed.length === 1
          ? "Falló 1 elemento y sigue seleccionado."
          : failed.length ? "Fallaron " + failed.length + " y siguen seleccionados." : "",
        reason,
      ].filter(Boolean).join(" "),
    );
    select(failed);
    setPreview(null);
    await refresh();
    setBusy(false);
  }
  function drop(e: React.DragEvent, dir: string, op: Operation = "move") {
    e.preventDefault();
    const key = e.dataTransfer.getData("application/x-atlantium");
    const it = filtered.find((i) => itemKey(i) === key);
    if (it && !it.shared)
      void run(op, selected.includes(key) ? chosen : [it], dir);
  }
  function destinationButton(label: string, op: Operation, value: string) {
    return (
      <button
        type="button"
        className={button + " max-w-full truncate"}
        key={op + value}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => drop(e, value, op)}
        onClick={() => void run(op, chosen, value)}
      >
        {label}
      </button>
    );
  }
  function open(it: Item) {
    if (it.kind === "file" && !it.shared) {
      void act(owner, it, "open").catch(() => {});
      setPreview(it);
      return;
    }
    void act(owner, it, "open").catch(() => {});
    go(destination(it));
  }
  return createPortal(
    <div
      className="fixed inset-0 z-[400] flex justify-end bg-black/30"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) dismiss();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Mi espacio"
        ref={dialog}
        tabIndex={-1}
        className="flex h-dvh w-full max-w-xl flex-col bg-background text-sm text-foreground shadow-xl"
      >
        <div className="flex items-center justify-between border-b p-4">
          <h2 className="text-lg font-semibold">Mi espacio</h2>
          <button onClick={dismiss} aria-label="Cerrar panel" className="p-2">
            <X size={18} />
          </button>
        </div>
        <nav
          aria-label="Organización"
          className="flex flex-wrap gap-0.5 border-b p-2 text-[13px]"
        >
          {sections.map((s) => (
            <button
              key={s}
              disabled={busy}
              aria-pressed={section === s}
              className="rounded-lg px-2 py-2 hover:bg-muted aria-pressed:bg-primary/10 aria-pressed:font-semibold aria-pressed:text-primary"
              onClick={() => {
                setSection(s);
                setPreview(null);
                setMoving(false);
                select([]);
                setFolder("");
                setFilter("");
                setMessage("");
              }}
            >
              {s}
            </button>
          ))}
        </nav>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
          {message && <p role="status">{message}</p>}
          {section === "Crear" && (
            <>
              <div className="grid grid-cols-2 gap-2">
                {quick.map(([title, url]) => (
                  <button
                    key={title}
                    className={button + " text-left"}
                    onClick={() => go(url)}
                  >
                    + {title}
                  </button>
                ))}
              </div>
              <form
                className="space-y-2 border-t pt-4"
                onSubmit={async (e) => {
                  e.preventDefault();
                  const form = e.currentTarget,
                    data = new FormData(form);
                  setBusy(true);
                  try {
                    verifyOwner(owner);
                    await api.createImportantDate({
                      title: String(data.get("title")).trim(),
                      date: String(data.get("date")),
                    });
                    form.reset();
                    setMessage("Fecha añadida al calendario.");
                  } catch {
                    setMessage("No se pudo guardar la fecha.");
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                <h3 className="font-semibold">Fecha importante</h3>
                <input
                  required
                  name="title"
                  maxLength={300}
                  aria-label="Nombre del evento"
                  placeholder="Nombre del evento"
                  className={button + " w-full bg-transparent"}
                />
                <input
                  required
                  type="date"
                  name="date"
                  aria-label="Día"
                  className={button + " max-w-full bg-transparent"}
                />
                <button disabled={busy} className={button}>
                  Añadir al calendario
                </button>
              </form>
            </>
          )}
          {section === "Atajos" &&
            shortcuts.map(([key, title]) => (
              <div key={key} className="flex justify-between gap-3">
                <span>{title}</span>
                <kbd>
                  {/Mac/.test(navigator.platform)
                    ? key.replace("Ctrl", "⌘")
                    : key}
                </kbd>
              </div>
            ))}
          {section === "Historial" && (
            <>
              <div className="flex flex-wrap gap-2">
                <button
                  className={button}
                  onClick={() => {
                    close();
                    router.back();
                  }}
                >
                  <ChevronLeft size={16} />
                  Anterior
                </button>
                <button
                  className={button}
                  onClick={() => {
                    close();
                    router.forward();
                  }}
                >
                  <ChevronRight size={16} />
                  Siguiente
                </button>
                <button
                  className={button}
                  onClick={() => {
                    updatePreferences(owner, { history: [] });
                    setHistory([]);
                  }}
                >
                  Borrar historial
                </button>
                <button
                  className={button}
                  onClick={() => {
                    updatePreferences(owner, { views: {}, positions: {} });
                    setMessage("Vistas restablecidas para la próxima visita.");
                  }}
                >
                  Restablecer vistas
                </button>
              </div>
              {history
                .filter((h) => ALL_ITEMS.some((i) => i.href === h.href))
                .map((h) => (
                  <button
                    className="block w-full rounded-lg p-2 text-left hover:bg-muted"
                    key={h.href}
                    onClick={() => go(h.href)}
                  >
                    {h.label}
                  </button>
                ))}
            </>
          )}
          {listing && preview ? (
            <>
              <button className={button} onClick={() => setPreview(null)}>
                Volver
              </button>
              {preview.kind !== "file" && (
                <button className={button} onClick={() => open(preview)}>
                  Abrir
                </button>
              )}
              <Preview owner={owner} item={preview} />
            </>
          ) : (
            listing && (
              <>
                {partial && (
                  <p role="alert">
                    Hay materiales sin conexión o no disponibles.{" "}
                    <button
                      className="underline"
                      onClick={() => void refresh()}
                    >
                      Reintentar
                    </button>
                  </p>
                )}
                {inTrash && (
                  <p>
                    Se eliminan a los 30 días. Archivos y PDF recuperables ·{" "}
                    {formatBytes(
                      filtered.reduce((n, it) => n + (it.size || 0), 0),
                    )}
                  </p>
                )}
                <input
                  type="search"
                  className={button + " w-full bg-transparent"}
                  value={filter}
                  placeholder="Buscar por nombre o tipo"
                  aria-label="Buscar materiales"
                  onChange={(e) => {
                    setFilter(e.target.value);
                    select([]);
                  }}
                />
                {!inTrash && dirs.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {["", ...dirs].map((dir) => (
                      <button
                        key={dir}
                        aria-pressed={folder === dir}
                        className={
                          button + " max-w-full truncate aria-pressed:bg-muted"
                        }
                        onClick={() => {
                          setFolder(dir);
                          select([]);
                        }}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={(e) => drop(e, dir)}
                      >
                        {dir || "Todo"}
                      </button>
                    ))}
                  </div>
                )}
                {loading ? (
                  <p>Cargando…</p>
                ) : !filtered.length ? (
                  <p className="text-muted-foreground">
                    No hay elementos en esta vista.
                  </p>
                ) : (
                  <>
                    <button
                      className="underline"
                      onClick={() =>
                        select(
                          chosen.length === filtered.length
                            ? []
                            : filtered.map(itemKey),
                        )
                      }
                    >
                      {chosen.length === filtered.length
                        ? "Quitar selección"
                        : "Seleccionar todo"}{" "}
                      · {filtered.length}
                    </button>
                    {!!chosen.length && (
                      <fieldset
                        disabled={busy}
                        data-operations
                        className="sticky top-0 z-10 flex flex-wrap items-center gap-1 rounded-xl border bg-background p-2 shadow-sm"
                      >
                        <legend className="max-w-full truncate bg-background px-1 text-xs">
                          {chosen.length === 1
                            ? chosen[0].title
                            : chosen.length + " seleccionados"}
                        </legend>
                        {inTrash ? (
                          <>
                            <button
                              className={button}
                              onClick={() => void run("restore")}
                            >
                              Restaurar
                            </button>
                            <button
                              className={button + " text-red-600"}
                              onClick={() => void run("purge")}
                            >
                              Eliminar definitivamente
                            </button>
                          </>
                        ) : (
                          <>
                            {chosen.length === 1 && (
                              <button
                                className={button}
                                onClick={() => setPreview(chosen[0])}
                              >
                                Vista previa
                              </button>
                            )}
                            <button
                              disabled={chosen.some((it) => !!it.shared)}
                              className={button}
                              onClick={() => setMoving(!moving)}
                            >
                              Mover
                            </button>
                            {moving && (
                              <form
                                className="flex w-full flex-wrap gap-2"
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  void run(
                                    "move",
                                    chosen,
                                    String(
                                      new FormData(e.currentTarget).get(
                                        "folder",
                                      ) || "",
                                    ).trim(),
                                  );
                                }}
                              >
                                <input
                                  className={
                                    button + " min-w-0 flex-1 bg-background"
                                  }
                                  aria-label="Carpeta de destino"
                                  name="folder"
                                  list="folders"
                                  maxLength={100}
                                  placeholder="Carpeta nueva o existente"
                                />
                                <datalist id="folders">
                                  {dirs.map((dir) => (
                                    <option key={dir} value={dir} />
                                  ))}
                                </datalist>
                                <button className={button}>Confirmar</button>
                                <button
                                  type="button"
                                  className={button}
                                  onClick={() => void run("move", chosen, "")}
                                >
                                  Quitar carpeta
                                </button>
                              </form>
                            )}
                            <button
                              className={button}
                              onClick={() => void run("duplicate")}
                            >
                              Duplicar
                            </button>
                            <button
                              className={button}
                              onClick={() =>
                                void run(
                                  chosen.every((i) => i.favorite)
                                    ? "unfavorite"
                                    : "favorite",
                                )
                              }
                            >
                              {chosen.every((i) => i.favorite)
                                ? "Quitar de favoritos"
                                : "Añadir a favoritos"}
                            </button>
                            <button
                              disabled={chosen.some((it) => !!it.shared)}
                              className={button}
                              onClick={() => void run("trash")}
                            >
                              A la papelera
                            </button>
                            {chosen.every((i) => i.kind === "pdf") && (
                              <div className="w-full space-x-1">
                                <span>Sección PDF </span>
                                {LIBRARY_CATEGORIES.map((c) =>
                                  destinationButton(c.label, "category", c.id),
                                )}
                              </div>
                            )}
                            {chosen.every((i) => i.manual) && (
                              <div className="w-full space-x-1">
                                {destinationButton(
                                  "Para mañana",
                                  "date",
                                  new Date(
                                    reminderDateAfter(1) + "T12:00",
                                  ).toISOString(),
                                )}
                                {courses.map((c) =>
                                  destinationButton(c.name, "course", c.id),
                                )}
                              </div>
                            )}
                            {chosen.every((i) => i.manual) && (
                              <label className="text-xs">
                                Cambiar fecha{" "}
                                <input
                                  aria-label="Nueva fecha"
                                  className="bg-transparent"
                                  type="date"
                                  onChange={(e) => {
                                    if (e.target.value)
                                      void run(
                                        "date",
                                        chosen,
                                        new Date(
                                          e.target.value + "T12:00",
                                        ).toISOString(),
                                      );
                                  }}
                                />
                              </label>
                            )}
                          </>
                        )}
                      </fieldset>
                    )}
                    {filtered.map((it) => {
                      const key = itemKey(it);
                      return (
                        <div
                          key={key}
                          className="flex items-center gap-1 rounded-lg border-b p-1 hover:bg-muted"
                          draggable={!inTrash && !busy && !it.shared}
                          onDragStart={(e) => {
                            if (!selected.includes(key)) select([key]);
                            e.dataTransfer.setData(
                              "application/x-atlantium",
                              key,
                            );
                          }}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            context(it);
                          }}
                          onKeyDown={(e) => {
                            if (e.shiftKey && e.key === "F10") {
                              e.preventDefault();
                              context(it);
                            }
                          }}
                          onClickCapture={(e) => {
                            if (held.current) {
                              e.preventDefault();
                              e.stopPropagation();
                              held.current = false;
                            }
                          }}
                          onTouchStart={() => {
                            held.current = false;
                            long.current = setTimeout(() => {
                              held.current = true;
                              context(it);
                            }, 550);
                          }}
                          onTouchMove={() => clearTimeout(long.current)}
                          onTouchEnd={() => clearTimeout(long.current)}
                        >
                          <input
                            type="checkbox"
                            disabled={busy}
                            aria-label={"Seleccionar " + it.title}
                            checked={selected.includes(key)}
                            onChange={(e) =>
                              choose(it, (e.nativeEvent as MouseEvent).shiftKey)
                            }
                          />
                          <button
                            disabled={busy}
                            className="min-w-0 flex-1 p-2 text-left"
                            onClick={() => (inTrash ? choose(it) : open(it))}
                          >
                            <span className="block truncate">{it.title}</span>
                            <span className="block truncate text-xs text-muted-foreground">
                              {labels[it.kind]} {it.shared && " · Aula"}{" "}
                              {it.folder && " · " + it.folder}{" "}
                              {it.deleted &&
                                " · Hasta " +
                                  new Date(
                                    Date.parse(it.deleted) + 30 * 86400000,
                                  ).toLocaleDateString("es-ES")}
                            </span>
                          </button>
                          {!inTrash && (
                            <button
                              disabled={busy}
                              className="p-2"
                              aria-label={"Favorito · " + it.title}
                              aria-pressed={!!it.favorite}
                              onClick={() =>
                                void run(
                                  it.favorite ? "unfavorite" : "favorite",
                                  [it],
                                )
                              }
                            >
                              <Star
                                size={16}
                                fill={it.favorite ? "currentColor" : "none"}
                              />
                            </button>
                          )}
                          <button
                            className="p-2"
                            aria-label={"Opciones · " + it.title}
                            onClick={() => context(it)}
                          >
                            <Ellipsis size={18} />
                          </button>
                        </div>
                      );
                    })}
                  </>
                )}
              </>
            )
          )}
        </div>
        {!!saves.length && (
          <footer className="border-t p-3">
            {saves.map((s) => (
              <button key={s.label} className={button} onClick={s.save}>
                {s.label} · {s.status} · Guardar
              </button>
            ))}
          </footer>
        )}
      </div>
    </div>,
    document.body,
  );
}
