"use client";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { Plus, FolderOpen } from "lucide-react";
import { ALL_ITEMS } from "@/lib/navigation";
import { apiRequest, sessionAccountId, tokenStore } from "@/lib/api";
import {
  openSection,
  preferences,
  updatePreferences,
  changeLocal,
  type Item,
  type Section,
} from "@/lib/workspace";
import { useSaveEntries } from "@/hooks/use-save-status";

const Panel = lazy(() => import("./panel"));
type Undo = {
  owner: string;
  items: Item[];
  action: "restore" | "move" | "date" | "category" | "course";
  values?: (string | null)[];
};
export function WorkspaceButtons() {
  const saves = useSaveEntries();
  const state =
    saves.find((s) => /error|conflicto/i.test(s.status)) ??
    saves.find((s) => /pendiente|guardando/i.test(s.status)) ??
    saves[0];
  return (
    <>
      {state && (
        <button
          className="hidden max-w-36 truncate text-xs text-muted-foreground lg:block"
          title={saves.map((s) => s.label + " · " + s.status).join("\n")}
          onClick={() => saves.forEach((s) => s.save())}
        >
          {state.status}
        </button>
      )}
      <button
        className="rounded-lg p-1.5 hover:bg-muted"
        aria-label="Mis materiales y favoritos"
        title="Mis materiales, favoritos e historial"
        onClick={() => openSection("Materiales")}
      >
        <FolderOpen size={17} />
      </button>
      <button
        className="rounded-lg p-1.5 hover:bg-muted"
        aria-label="Creación rápida"
        title="Crear · Ctrl Alt N"
        onClick={() => openSection("Crear")}
      >
        <Plus size={18} />
      </button>
    </>
  );
}

export default function WorkspaceController({ owner }: { owner: string }) {
  const [section, setSection] = useState<Section | null>(null);
  const [target, setTarget] = useState("");
  const [undo, setUndo] = useState<Undo | null>(null);
  const [error, setError] = useState("");
  const busy = useRef(false);
  const saves = useSaveEntries();
  const path = usePathname();
  useEffect(() => {
    const clean = () => {
      void import("@/lib/workspace-actions")
        .then((m) => m.cleanup(owner))
        .catch(() => {});
    };
    const timeout = setTimeout(clean, 15000);
    const interval = setInterval(clean, 86400000);
    return () => {
      clearTimeout(timeout);
      clearInterval(interval);
    };
  }, [owner]);
  const params = useSearchParams();
  const note = params.get("notebook");
  const board = params.get("board");
  useEffect(() => {
    const show = (event: Event) => {
      setTarget((event as CustomEvent).detail?.target || "");
      setSection(
        (event as CustomEvent).detail?.section ||
          (event as CustomEvent<Section>).detail,
      );
    };
    const menu = (event: MouseEvent | KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        !(event.target instanceof Element) ||
        event.target.closest(
          "input,textarea,[contenteditable=true],[aria-modal=true]",
        )
      )
        return;
      if (
        event instanceof KeyboardEvent &&
        (!event.shiftKey || event.key !== "F10")
      )
        return;
      const key =
        event.target.closest<HTMLElement>("[data-material]")?.dataset.material;
      if (!key) return;
      event.preventDefault();
      setTarget(key);
      setSection("Materiales");
    };
    document.addEventListener("contextmenu", menu);
    document.addEventListener("keydown", menu);
    const offer = (event: Event) => {
      const action = (event as CustomEvent<Undo>).detail;
      if (action.owner === owner) {
        setUndo(action);
        setError("");
      }
    };
    window.addEventListener("atl-workspace", show);
    window.addEventListener("atl-undo", offer);
    return () => {
      document.removeEventListener("contextmenu", menu);
      document.removeEventListener("keydown", menu);
      window.removeEventListener("atl-workspace", show);
      window.removeEventListener("atl-undo", offer);
    };
  }, [owner]);
  useEffect(() => {
    if (!undo) return;
    const timer = setTimeout(() => setUndo(null), 10000);
    return () => clearTimeout(timer);
  }, [undo]);
  const revert = useCallback(async () => {
    if (!undo || busy.current) return;
    busy.current = true;
    try {
      const { act } = await import("@/lib/workspace-actions");
      for (const [i, item] of undo.items.entries())
        await act(owner, item, undo.action, undo.values?.[i]);
      setUndo(null);
      window.dispatchEvent(new Event("atl-refresh"));
    } catch {
      setError("No se pudo deshacer todo. Revisa Mis materiales.");
    } finally {
      busy.current = false;
    }
  }, [owner, undo]);
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if (
        e.defaultPrevented ||
        e.isComposing ||
        e.repeat ||
        !(e.ctrlKey || e.metaKey)
      )
        return;
      const key = e.key.toLowerCase();
      if (
        e.altKey &&
        e.code === "KeyN" &&
        !document.querySelector('[aria-modal="true"]')
      ) {
        e.preventDefault();
        openSection("Crear");
      }
      if (!e.altKey && !e.shiftKey && key === "s" && saves.length) {
        e.preventDefault();
        saves.forEach((s) => s.save());
      }
      if (
        key === "z" &&
        undo &&
        !e.shiftKey &&
        !e.altKey &&
        !(e.target as HTMLElement)?.closest?.(
          "input,textarea,[contenteditable=true],.react-flow",
        )
      ) {
        e.preventDefault();
        void revert();
      }
    }
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  }, [saves, revert, undo]);
  useEffect(() => {
    if (sessionAccountId(tokenStore.get()) !== owner) return;
    const link = ALL_ITEMS.find((i) => i.href === path);
    const kind = path.startsWith("/library/")
      ? "pdf"
      : path.startsWith("/office/")
        ? "office"
        : path === "/documents" && note
          ? "note"
          : path === "/documents" && board
            ? "board"
            : null;
    const id =
      kind === "note" ? note : kind === "board" ? board : path.split("/")[2];
    if (kind && id && /^[\w-]+$/.test(id)) {
      if (kind === "pdf" || kind === "board") {
        try {
          changeLocal(owner, kind, id, { opened: new Date().toISOString() });
        } catch {}
      } else
        void apiRequest("/api/v1/workspace/" + kind + "/" + id, {
          method: "POST",
          body: JSON.stringify({ action: "open" }),
        }).catch(() => {});
    }
    if (!link) return;
    const history = preferences(owner).history || [];
    try {
      updatePreferences(owner, {
        history: [
          { href: path, label: link.label },
          ...history.filter((h) => h.href !== path),
        ].slice(0, 20),
      });
    } catch {}
    const top = preferences(owner).positions?.[path];
    const timer =
      top && !location.search && !location.hash
        ? setTimeout(() => window.scrollTo(0, top), 350)
        : undefined;
    let last = top || 0;
    const record = () => {
      last = window.scrollY;
    };
    window.addEventListener("scroll", record, { passive: true });
    return () => {
      clearTimeout(timer);
      window.removeEventListener("scroll", record);
      if (sessionAccountId(tokenStore.get()) === owner)
        try {
          updatePreferences(owner, {
            positions: { ...preferences(owner).positions, [path]: last },
          });
        } catch {}
    };
  }, [owner, path, note, board]);
  return (
    <>
      {section && (
        <Suspense fallback={null}>
          <Panel
            key={section + target}
            owner={owner}
            target={target}
            initial={section}
            close={() => setSection(null)}
          />
        </Suspense>
      )}
      {(undo || error) && (
        <div
          role="status"
          className="fixed bottom-24 left-1/2 z-[500] flex max-w-[94vw] -translate-x-1/2 items-center gap-3 rounded-xl border bg-background px-4 py-3 text-sm shadow-lg md:bottom-6"
        >
          {error ||
            (undo?.action === "restore"
              ? "En la papelera · 30 días"
              : "Cambio guardado")}
          <button
            className="font-semibold text-primary"
            onClick={() => (error ? setError("") : void revert())}
          >
            {error ? "Cerrar" : "Deshacer"}
          </button>
        </div>
      )}
    </>
  );
}
