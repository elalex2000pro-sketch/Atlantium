"use client";

import {useWorkspaceRefresh,useWorkspaceView} from "@/hooks/use-workspace-view";
import {useSaveStatus} from "@/hooks/use-save-status";
import { announceUndo,preferences,updatePreferences } from "@/lib/workspace";
import { motion } from "framer-motion";
import { pageItem, pageStagger } from "@/components/page-animated-wrapper";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  BookOpen,
  Check,
  ChevronDown,
  Download,
  FileSpreadsheet,
  FileText,
  HardDrive,
  LayoutTemplate,
  Loader2,
  MoreHorizontal,
  NotebookPen,
  Plus,
  Search,
  Settings2,
  Share2,
  Trash2,
  Users,
  X,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { SelectMenu } from "@/components/ui/select-menu";
import { NotebookHistory } from "@/components/notebook-history";
import { ViewLoading } from "@/components/view-loading";
import { useDialogFocus } from "@/hooks/use-dialog-focus";
import { useAuth } from "@/components/auth-provider";
import { api, ApiError, tokenStore } from "@/lib/api";
import { replaceNotebookLocation } from "@/lib/documents";
import { registerDesktopRestartGuard } from "@/lib/desktop-updater";
import {
  deleteNotebookDraft,
  getNotebookDraft,
  isNotebookDraftPersisted,
  persistNotebookDraft,
  rememberNotebookDraft,
  type NotebookDraft,
} from "@/lib/local-cache";
import type { Book, DocumentFile, Notebook, NotebookSource, SharedClass, User } from "@/lib/types";
import { cn, formatRelativeDateEs, stripMarkdownPreview } from "@/lib/utils";

const COLORS = [
  "#6366f1",
  "#8b5cf6",
  "#0ea5e9",
  "#10b981",
  "#f59e0b",
  "#ef4444",
  "#ec4899",
  "#14b8a6",
];

const TEMPLATES: { name: string; description: string; title: string; content: string }[] = [
  {
    name: "Cuaderno en blanco",
    description: "Empieza desde cero.",
    title: "Cuaderno sin título",
    content: "",
  },
  {
    name: "Método Cornell",
    description: "Secciones para preguntas, notas y resumen.",
    title: "Apuntes Cornell",
    content:
      "# Tema\n\n## Preguntas clave\n- \n- \n\n## Notas\n\n\n## Resumen\n\n",
  },
  {
    name: "Apuntes de clase",
    description: "Ideal para tomar notas en directo.",
    title: "Apuntes de clase",
    content:
      "# Título de la clase\n\n**Fecha:** \n**Profesor/a:** \n\n## Ideas clave\n- \n- \n\n## Desarrollo\n\n\n## Dudas para preguntar\n- \n",
  },
  {
    name: "Práctica de laboratorio",
    description: "Objetivo, materiales, pasos y conclusiones.",
    title: "Práctica de laboratorio",
    content:
      "# Práctica: título\n\n## Objetivo\n\n## Materiales\n- \n- \n\n## Procedimiento\n1. \n2. \n\n## Resultados\n\n## Conclusiones\n\n",
  },
  {
    name: "Preparar un examen",
    description: "Temario, preguntas y puntos débiles.",
    title: "Preparación de examen",
    content:
      "# Examen de ...\n\n**Fecha:** \n\n## Temario\n- \n- \n\n## Preguntas clave\n1. \n2. \n\n## Resumen\n\n## Puntos débiles\n- \n",
  },
  {
    name: "Proyecto",
    description: "Planificación, tareas y entregables.",
    title: "Proyecto",
    content:
      "# Nombre del proyecto\n\n## Objetivo\n\n## Tareas\n- [ ] \n- [ ] \n\n## Entregables\n- \n\n## Notas\n\n",
  },
];

type Draft = { title: string; color: string; content: string };

function toDraft(notebook: Notebook): Draft {
  return {
    title: notebook.title,
    color: notebook.color || "#6366f1",
    content: notebook.content || "",
  };
}

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return "Error inesperado";
}

function formatBytes(bytes: number): string {
  if (!bytes) return "0 B";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function sessionAccount(token: string | null): string | null {
  try {
    const encoded = token?.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return encoded ? JSON.parse(atob(encoded)).sub : null;
  } catch {
    return null;
  }
}

export default function NotebooksPage() {
  const { user } = useAuth();
  const token = useSyncExternalStore(tokenStore.subscribe, tokenStore.get, () => null);
  if (!user || sessionAccount(token) !== user.id) return null;
  return (
    <Suspense fallback={<ViewLoading label="Cargando cuadernos…" />}>
      <NotebookWorkspace key={user.id} user={user} />
    </Suspense>
  );
}

function NotebookWorkspace({ user }: { user: User }) {
  const accountId = user.id;
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const lastNavigation = useRef<string | null>(null);
  const studying = pathname?.startsWith("/library/");
  const isEmbedded = studying || pathname?.startsWith("/documents");
  const [notebooks, setNotebooks] = useState<Notebook[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const editorRef = useRef<HTMLElement>(null);
  useWorkspaceRefresh(()=>setLoadAttempt(n=>n+1));
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const activeId = useRef<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  useEffect(() => {
    activeId.current = selectedId;
    return () => { activeId.current = null; };
  }, [selectedId]);
  const [draft, setDraft] = useState<Draft>({ title: "", color: "#6366f1", content: "" });
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [localOnly, setLocalOnly] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [showTemplates, setShowTemplates] = useState(false);
  const [templateError, setTemplateError] = useState<string | null>(null);
  const templatesRef = useRef<HTMLDivElement>(null);
  const openTemplates = () => {
    setTemplateError(null);
    setShowTemplates(true);
  };
  useDialogFocus({
    open: showTemplates,
    dialog: templatesRef,
    onClose: () => { if (!creating) setShowTemplates(false); },
  });
  const [showTools, setShowTools] = useState(false);
  const [notebookQuery, setNotebookQuery] = useState("");
  const [notebookSort, setNotebookSort] = useState<"recent" | "title">("recent");
  useWorkspaceView(accountId,"notebookList",{notebookSort},saved=>setNotebookSort(saved.notebookSort==="title"?"title":"recent"));
  const [colorOpen, setColorOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const colorRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLDivElement>(null);
  const [classes, setClasses] = useState<SharedClass[]>([]);
  const [shareClassId, setShareClassId] = useState("");
  const [sharePermission, setSharePermission] = useState<"read" | "edit">("read");
  const [sharing, setSharing] = useState(false);
  const [sources, setSources] = useState<NotebookSource[]>([]);
  const [sourcesLoading, setSourcesLoading] = useState(false);
  const [showSourcePicker, setShowSourcePicker] = useState(false);
  const [sourceTab, setSourceTab] = useState<"book" | "file">("book");
  const [sourceBooks, setSourceBooks] = useState<Book[]>([]);
  const [sourceFiles, setSourceFiles] = useState<DocumentFile[]>([]);
  const [sourceBooksLoading, setSourceBooksLoading] = useState(false);
  const [sourceFilesLoading, setSourceFilesLoading] = useState(false);
  const [sourceSearch, setSourceSearch] = useState("");
  const [pickedBook, setPickedBook] = useState("");
  const [pickedDocument, setPickedDocument] = useState("");
  const [addingSource, setAddingSource] = useState(false);
  const sourcePickerRef = useRef<HTMLDivElement>(null);
  const [sourceError, setSourceError] = useState<string | null>(null);
  function closeSourcePicker() {
    if (addingSource) return;
    setShowSourcePicker(false);
    if (params.get("addSource")) replaceNotebookLocation(selectedId);
  }
  useDialogFocus({ open: showSourcePicker, dialog: sourcePickerRef, onClose: closeSourcePicker });
  const [readyNotebookId, setReadyNotebookId] = useState<string | null>(null);
  const [restoreSync, setRestoreSync] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const pendingRef = useRef<NotebookDraft | null>(null);
  const baseUpdatedAt = useRef("");
  const savingRef = useRef(false);
  const attempted = useRef<string | null>(null);
  const revalidate = useRef(new Set<string>());

  const draftRef = useRef<Draft>(draft);
  draftRef.current = draft;

  const selected = useMemo(
    () => notebooks.find((notebook) => notebook.id === selectedId) ?? null,
    [notebooks, selectedId],
  );

  const filteredNotebooks = useMemo(() => {
    const needle = notebookQuery.trim().toLowerCase();
    const list = needle
      ? notebooks.filter(
          (nb) =>
            nb.title.toLowerCase().includes(needle) ||
            nb.content.toLowerCase().includes(needle),
        )
      : notebooks;
    if (notebookSort === "title") {
      return [...list].sort((a, b) =>
        a.title.localeCompare(b.title, "es", { sensitivity: "base" }),
      );
    }
    return [...list].sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  }, [notebooks, notebookQuery, notebookSort]);

  const wordCount = useMemo(() => {
    const trimmed = draft.content.trim();
    return trimmed ? trimmed.split(/\s+/).length : 0;
  }, [draft.content]);

  useEffect(() => {
    if (!colorOpen && !moreOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (colorOpen && colorRef.current && !colorRef.current.contains(target)) {
        setColorOpen(false);
      }
      if (moreOpen && moreRef.current && !moreRef.current.contains(target)) {
        setMoreOpen(false);
        setConfirmDelete(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setColorOpen(false);
        setMoreOpen(false);
        setConfirmDelete(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [colorOpen, moreOpen]);

  useEffect(() => {
    let active = true;
    setNotice(null);
    api.notebooks().then((items) => {
      if (!active) return;
      setNotebooks(items.filter((item) => item.user_id === accountId));
      setLoaded(true);
    }).catch((error) => {
      if (active) setNotice(errorMessage(error));
    });
    api
      .classes()
      .then(items => { if (active) setClasses(items); })
      .catch(() => { if (active) setClasses([]); });
    return () => { active = false; };
  }, [accountId, loadAttempt]);

  // Recuperar el borrador antes de habilitar la edición del cuaderno.
  useEffect(() => {
    if (!selected) return;
    const id = selected.id;
    const base = toDraft(selected);
    let cancelled = false;
    pendingRef.current = null;
    baseUpdatedAt.current = selected.updated_at;
    revalidate.current.add(id);
    setDraft(base);
    setDirty(false);
    setLocalOnly(false);
    setConflict(false);
    setRestoreSync(null);
    setSavedAt(null);
    setShareClassId(selected.shared_class_id ?? "");
    setSharePermission(selected.share_permission === "edit" ? "edit" : "read");

    void getNotebookDraft(accountId, id).then((saved) => {
      if (cancelled) return;
      setReadyNotebookId(id);
      if (!saved) return;
      const { title, color, content, version } = saved.draft;
      const local = { title, color, content };
      if (JSON.stringify(local) === JSON.stringify(base)) {
        void deleteNotebookDraft(accountId, id, version);
        return;
      }
      pendingRef.current = saved.draft;
      baseUpdatedAt.current = saved.draft.baseUpdatedAt;
      const changedRemotely = selected.updated_at !== saved.draft.baseUpdatedAt;
      setDraft(local);
      setDirty(!saved.persisted);
      setLocalOnly(saved.persisted);
      setConflict(changedRemotely);
      setNotice(changedRemotely
        ? "El cuaderno cambió en el servidor. Tu borrador sigue disponible. Revisa antes de guardarlo."
        : saved.persisted
          ? "Recuperados cambios guardados en este dispositivo."
          : "Recuperados cambios pendientes en esta pestaña. Vuelve a intentar guardarlos.");
      if (!changedRemotely && navigator.onLine) setRestoreSync(version);
    });
    return () => {
      cancelled = true;
      const pending = pendingRef.current;
      if (pending?.notebookId === id) void persistNotebookDraft(pending);
    };
  }, [accountId, selectedId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!selectedId) {
      setSources([]);
      return;
    }
    let cancelled = false;
    setSourcesLoading(true);
    api
      .notebookSources(selectedId)
      .then((data) => {
        if (!cancelled) setSources(data);
      })
      .catch((error) => {
        if (!cancelled) setNotice(errorMessage(error));
      })
      .finally(() => {
        if (!cancelled) setSourcesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedId]);

  useEffect(() => {
    if (!showSourcePicker) return;
    let active = true;
    setSourceError(null);
    setSourceBooks([]);
    setSourceFiles([]);
    setSourceBooksLoading(true);
    setSourceFilesLoading(true);
    setPickedBook("");
    setPickedDocument("");
    setSourceSearch("");
    api
      .books()
      .then(items => { if (active) setSourceBooks(items); })
      .catch(error => { if (active) setSourceError(errorMessage(error)); })
      .finally(() => { if (active) setSourceBooksLoading(false); });
    api
      .files()
      .then(items => { if (active) setSourceFiles(items); })
      .catch(error => { if (active) setSourceError(errorMessage(error)); })
      .finally(() => { if (active) setSourceFilesLoading(false); });
    return () => { active = false; };
  }, [showSourcePicker]);

  const canManageSources = Boolean(selected && user && selected.user_id === user.id);

  const filteredSourceBooks = useMemo(() => {
    const term = sourceSearch.trim().toLowerCase();
    if (!term) return sourceBooks;
    return sourceBooks.filter((book) =>
      `${book.title} ${book.author ?? ""}`.toLowerCase().includes(term),
    );
  }, [sourceBooks, sourceSearch]);

  const filteredSourceFiles = useMemo(() => {
    const term = sourceSearch.trim().toLowerCase();
    if (!term) return sourceFiles;
    return sourceFiles.filter((file) => file.filename.toLowerCase().includes(term));
  }, [sourceFiles, sourceSearch]);

  const save = useCallback(async (pending: NotebookDraft, replaceRemote = false) => {
    const isAccountActive = () => sessionAccount(tokenStore.get()) === accountId;
    if (savingRef.current || !isAccountActive()) return;
    const id = pending.notebookId;
    const isCurrent = () => isAccountActive() && pendingRef.current === pending;
    const { title, color, content } = pending;
    attempted.current = pending.version;
    savingRef.current = true;
    setSaving(true);
    setNotice(null);
    const localWrite = persistNotebookDraft(pending);
    try {
      const payload = { title, color, content };
      const remote = !replaceRemote && revalidate.current.has(id)
        ? await api.notebook(id, "no-store")
        : null;
      if (!isAccountActive()) return;
      const alreadySaved = remote && JSON.stringify(toDraft(remote)) === JSON.stringify(payload);
      if (remote && !alreadySaved && remote.updated_at !== pending.baseUpdatedAt) {
        const persisted = await localWrite;
        if (isCurrent()) {
          setConflict(true);
          setLocalOnly(persisted);
          setDirty(!persisted);
          setNotice(persisted
            ? "El cuaderno cambió en el servidor. Tu borrador sigue disponible. Revisa antes de guardarlo."
            : "El cuaderno cambió en el servidor. El borrador sigue abierto, pero no se pudo guardar en este dispositivo.");
        }
        return;
      }
      const updated = alreadySaved ? remote : await api.updateNotebook(id, payload);
      revalidate.current.delete(id);
      const latest = pendingRef.current;
      if (isCurrent()) {
        pendingRef.current = null;
        baseUpdatedAt.current = updated.updated_at;
        setDirty(false);
        setLocalOnly(false);
        setConflict(false);
        setSavedAt(new Date().toLocaleTimeString("es-ES", {
          hour: "2-digit",
          minute: "2-digit",
        }));
      } else if (latest?.notebookId === id && latest !== pending &&
        latest.baseUpdatedAt === pending.baseUpdatedAt) {
        // El siguiente guardado parte de la versión que acaba de confirmar la API.
        baseUpdatedAt.current = updated.updated_at;
        pendingRef.current = rememberNotebookDraft(accountId, id, latest, updated.updated_at);
        void persistNotebookDraft(pendingRef.current);
      }
      await deleteNotebookDraft(accountId, id, pending.version);
      if (isAccountActive()) {
        setNotebooks((prev) => prev.map((notebook) => notebook.id === id ? updated : notebook));
      }
    } catch (error) {
      revalidate.current.add(id);
      const persisted = await localWrite;
      if (!isCurrent()) return;
      setLocalOnly(persisted);
      setDirty(!persisted);
      const offline = error instanceof ApiError && [0, 502, 503, 504].includes(error.status);
      setNotice(!persisted
        ? "No se pudo guardar en este dispositivo. Los cambios siguen abiertos. Vuelve a intentar guardarlos."
        : offline
          ? "Sin conexión con el servidor. El borrador está guardado en este dispositivo."
          : errorMessage(error));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }, [accountId]);

  // Reintentar al recuperar la red. Una versión en conflicto requiere una decisión explícita.
  useEffect(() => {
    const retry = () => {
      if (pendingRef.current && !conflict) void save(pendingRef.current);
    };
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, [conflict, save]);

  useEffect(() => {
    const pending = pendingRef.current;
    if (!pending || pending.notebookId !== selectedId) return;
    const local = dirty ? setTimeout(() => {
      void persistNotebookDraft(pending).then((persisted) => {
        if (!persisted && pendingRef.current === pending) {
          setNotice("No se pudo guardar en este dispositivo. Los cambios siguen abiertos.");
        }
      });
    }, 300) : undefined;
    const sync = !conflict && !saving && (dirty || restoreSync === pending.version) &&
      attempted.current !== pending.version
      ? setTimeout(() => {
          if (pendingRef.current === pending) void save(pending);
        }, 1200)
      : undefined;
    return () => {
      clearTimeout(local);
      clearTimeout(sync);
    };
  }, [conflict, dirty, draft, restoreSync, save, saving, selectedId]);

  useEffect(() => {
    const flush = () => {
      if (pendingRef.current) void persistNotebookDraft(pendingRef.current);
    };
    const warn = (event: BeforeUnloadEvent) => {
      const pending = pendingRef.current;
      if (!pending || isNotebookDraftPersisted(pending)) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("pagehide", flush);
    if (dirty) window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("pagehide", flush);
      window.removeEventListener("beforeunload", warn);
    };
  }, [dirty]);

  const conflictStateRef = useRef(conflict);
  conflictStateRef.current = conflict;
  const dirtyStateRef = useRef(dirty);
  dirtyStateRef.current = dirty;
  const localOnlyStateRef = useRef(localOnly);
  localOnlyStateRef.current = localOnly;
  const saveActionRef = useRef(save);
  saveActionRef.current = save;

  useEffect(() => {
    return registerDesktopRestartGuard("notebooks", async () => {
      const deadline = Date.now() + 4000;
      while (savingRef.current && Date.now() < deadline) {
        await new Promise((resolve) => window.setTimeout(resolve, 50));
      }
      if (conflictStateRef.current) {
        if (pendingRef.current) await persistNotebookDraft(pendingRef.current);
        return {
          source: "notebooks",
          message:
            "Cuadernos: hay un conflicto de versión pendiente en el cuaderno abierto. Resuélvelo y pulsa Guardar antes de actualizar.",
        };
      }
      if (pendingRef.current) {
        await saveActionRef.current(pendingRef.current);
      }
      if (
        savingRef.current ||
        conflictStateRef.current ||
        pendingRef.current !== null ||
        dirtyStateRef.current
      ) {
        if (pendingRef.current) await persistNotebookDraft(pendingRef.current);
        return {
          source: "notebooks",
          message: localOnlyStateRef.current
            ? "Cuadernos: tus últimos cambios se guardaron solo en este dispositivo porque falló la sincronización. Comprueba la conexión y pulsa Guardar antes de reiniciar."
            : "Cuadernos: quedan cambios pendientes de guardar en el cuaderno abierto. Pulsa Guardar antes de reiniciar y actualizar.",
        };
      }
      return null;
    });
  }, []);

  function updateDraft(patch: Partial<Draft>) {
    if (!selectedId || readyNotebookId !== selectedId || sessionAccount(tokenStore.get()) !== accountId) return;
    const next = { ...draftRef.current, ...patch };
    if (!navigator.onLine) revalidate.current.add(selectedId);
    pendingRef.current = rememberNotebookDraft(accountId, selectedId, next, baseUpdatedAt.current);
    draftRef.current = next;
    setDraft(next);
    setDirty(true);
    setLocalOnly(false);
  }

  function saveSelectedNotebook() {
    const pending = pendingRef.current;
    if (!pending) return;
    if (conflict && !window.confirm("El cuaderno cambió en el servidor. ¿Guardar tu borrador en su lugar?")) return;
    void save(pending, conflict);
  }

  const [pageLinks, setPageLinks] = useState<{ book: string; page: number; label: string }[]>([]);
  useEffect(() => {
    setPageLinks(selectedId ? preferences(accountId).citations?.[selectedId] ?? [] : []);
  }, [accountId, selectedId]);
  useSaveStatus("Cuaderno", !readyNotebookId ? "" : conflict ? "Conflicto" : saving ? "Guardando" : dirty ? "Cambios pendientes" : localOnly ? "Pendiente de sincronizar" : "Guardado", saveSelectedNotebook);
  useEffect(()=>{
    if(!studying || !selectedId || readyNotebookId!==selectedId)return;
    const cite=(event:Event)=>{
      const {title,bookId,page}=(event as CustomEvent).detail;
      if(typeof title!=="string"||!Number.isSafeInteger(page)||bookId!==pathname.split("/")[2])return;
      const label=title+" · pág. "+page;
      try{
        const citations=preferences(accountId).citations||{};
        const entries=citations[selectedId]||[];
        citations[selectedId]=[...entries.filter(c=>c.book!==bookId||c.page!==page),{book:bookId,page,label}];
        updatePreferences(accountId,{citations});
        setPageLinks(citations[selectedId]);
      }catch{setNotice("Solo se ha insertado la referencia de texto. No se pudo guardar el enlace local.")}
      updateDraft({content:draftRef.current.content+"\n"+label+"\n"});
    };
    window.addEventListener("atl-cite",cite);
    return ()=>window.removeEventListener("atl-cite",cite);
  });
  const selectNotebook = useCallback((id: string | null) => {
    if (id === selectedId) return;
    const pending = pendingRef.current;
    if (pending) {
      void persistNotebookDraft(pending);
      if (dirty && !conflict) void save(pending);
    }
    setNotice(null);
    setShowSourcePicker(false);
    setMoreOpen(false);
    setConfirmDelete(false);
    setReadyNotebookId(null);
    setSelectedId(id);
  }, [selectedId, dirty, conflict, save]);

  // Procesar cada navegación una vez. Un autoguardado también cambia la lista y no
  // debe volver a seleccionar el primer apunte ni abrir de nuevo un diálogo.
  useEffect(() => {
    const navigation = params.toString();
    if (!loaded || lastNavigation.current === navigation) return;
    lastNavigation.current = navigation;
    const source = params.get("addSource");
    const requested = source ?? params.get("notebook");
    if (!source && params.get("new") === "notebook") {
      openTemplates();
      replaceNotebookLocation(requested);
      return;
    }
    if (requested !== null && !notebooks.some(item => item.id === requested)) {
      selectNotebook(null);
      setNotice("Este cuaderno no está disponible en tu cuenta. Elige otro de la lista.");
      return;
    }
    selectNotebook(requested ?? notebooks[0]?.id ?? null);
    if(studying&&!requested&&notebooks[0])replaceNotebookLocation(notebooks[0].id);
    if (source) setShowSourcePicker(true);
  }, [loaded, notebooks, params, selectNotebook, studying]);

  // En móvil el editor queda debajo del listado. Desplazar solo ante una selección
  // explícita y una vez recuperado el borrador, sin abrir el teclado en pantalla.
  function revealEditor() {
    if (!location.pathname.startsWith("/library/") && window.matchMedia("(max-width: 1023px)").matches) {
      editorRef.current?.scrollIntoView({ block: "start" });
    }
  }

  const linkedId = params.get("notebook");
  useEffect(() => {
    if (!linkedId || linkedId !== readyNotebookId || showTemplates || showSourcePicker) return;
    const frame = window.requestAnimationFrame(revealEditor);
    return () => window.cancelAnimationFrame(frame);
  }, [linkedId, readyNotebookId, showTemplates, showSourcePicker]);

  async function createNotebook(templateIndex = 0) {
    setCreating(true);
    setTemplateError(null);
    const template = TEMPLATES[templateIndex] ?? TEMPLATES[0];
    try {
      const created = await api.createNotebook({
        title: template.title,
        color: COLORS[notebooks.length % COLORS.length],
        content: template.content,
      });
      setNotebooks((prev) => [created, ...prev]);
      selectNotebook(created.id);
      replaceNotebookLocation(created.id);
      setLocalOnly(false);
      setShowTemplates(false);
    } catch (error) {
      setTemplateError(errorMessage(error));
    } finally {
      setCreating(false);
    }
  }

  async function shareWithClass() {
    if (!selected || !shareClassId) {
      setNotice("Selecciona una clase para compartir el cuaderno.");
      return;
    }
    setSharing(true);
    try {
      const updated = await api.shareNotebook(selected.id, {
        class_id: shareClassId,
        permission: sharePermission,
      });
      setNotebooks((prev) =>
        prev.map((notebook) => (notebook.id === updated.id ? updated : notebook)),
      );
      setNotice(
        `Compartido con la clase en modo ${
          sharePermission === "edit" ? "edición" : "solo lectura"
        }. Tus compañeros lo verán en la pestaña Cuadernos de la clase.`,
      );
    } catch (error) {
      setNotice(errorMessage(error));
    } finally {
      setSharing(false);
    }
  }

  async function stopSharing() {
    if (!selected) return;
    setSharing(true);
    try {
      const updated = await api.unshareNotebook(selected.id);
      setNotebooks((prev) =>
        prev.map((notebook) => (notebook.id === updated.id ? updated : notebook)),
      );
      setShareClassId("");
      setNotice("El cuaderno ha dejado de estar compartido.");
    } catch (error) {
      setNotice(errorMessage(error));
    } finally {
      setSharing(false);
    }
  }

  async function removeNotebook() {
    if (!selected || !confirmDelete || deletingId || savingRef.current) return;
    const id = selected.id;
    setDeletingId(id);
    setNotice(null);
    try {
      await api.deleteNotebook(id);
      if (!selected.shared_class_id) announceUndo(accountId,[{kind:"note",id}]);
      if (pendingRef.current?.notebookId === id) pendingRef.current = null;
      await deleteNotebookDraft(accountId, id);
      setNotebooks((prev) => prev.filter((notebook) => notebook.id !== id));
      // Si el usuario siguió trabajando, conservar el editor, la ruta y el borrador actuales.
      if (activeId.current !== id || sessionAccount(tokenStore.get()) !== accountId) return;
      const nextId = notebooks.find((notebook) => notebook.id !== id)?.id ?? null;
      setReadyNotebookId(null);
      setSelectedId(nextId);
      replaceNotebookLocation(nextId);
      setDraft({ title: "", color: "#6366f1", content: "" });
      setLocalOnly(false);
      setDirty(false);
      setConflict(false);
    } catch (error) {
      setNotice(errorMessage(error));
    } finally {
      setDeletingId(null);
    }
  }

  async function downloadWord() {
    if (!selected) return;
    try {
      await api.downloadNotebookWord(selected.id, `${selected.title || "cuaderno"}.docx`);
    } catch (error) {
      setNotice(errorMessage(error));
    }
  }

  async function downloadExcel() {
    try {
      await api.exportNotebooksExcel();
    } catch (error) {
      setNotice(errorMessage(error));
    }
  }

  async function addSource() {
    if (!selected) return;
    if (sourceTab === "book" && !pickedBook) {
      setSourceError("Elige un libro.");
      return;
    }
    if (sourceTab === "file" && !pickedDocument) {
      setSourceError("Elige un archivo ya subido.");
      return;
    }
    setAddingSource(true);
    setSourceError(null);
    setNotice(null);
    try {
      const created = await api.addNotebookSource(
        selected.id,
        sourceTab === "book" ? { book_id: pickedBook } : { document_id: pickedDocument },
      );
      setSources((current) => [...current, created]);
      setShowSourcePicker(false);
      if (new URLSearchParams(window.location.search).get("addSource") === selected.id) {
        router.push(`/review?notebook=${selected.id}`);
      }
      setNotice(`"${created.title}" se añadió como fuente del cuaderno.`);
    } catch (error) {
      setSourceError(errorMessage(error));
    } finally {
      setAddingSource(false);
    }
  }

  async function removeSource(source: NotebookSource) {
    if (!selected) return;
    try {
      await api.removeNotebookSource(selected.id, source.id);
      setSources((current) => current.filter((item) => item.id !== source.id));
      setNotice(`"${source.title}" se quitó del cuaderno. El libro o archivo sigue guardado.`);
    } catch (error) {
      setNotice(errorMessage(error));
    }
  }

  async function downloadSourceFile(source: NotebookSource) {
    if (!source.document_id) return;
    try {
      await api.downloadFile(source.document_id, source.title);
    } catch (error) {
      setNotice(errorMessage(error));
    }
  }

  return (
    <motion.div
      variants={pageStagger}
      className={cn(isEmbedded ? "space-y-4" : "mx-auto max-w-6xl space-y-6 p-5 sm:p-7")}
    >
      {!isEmbedded ? (
        <motion.header
          variants={pageItem}
          className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-900/[0.06] pb-4 dark:border-white/[0.07]"
        >
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[#0066FF]/10 text-[#0066FF] dark:text-[#8ab9ff]">
              <NotebookPen className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <h1 className="text-[22px] font-semibold tracking-[-0.03em] text-slate-900 dark:text-white/95">
                Cuadernos
              </h1>
              <p className="text-[11.5px] text-slate-500 dark:text-white/40">
                Los cambios se guardan automáticamente.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button asChild variant="ghost" size="sm">
              <Link href="/files#materiales-anteriores">Materiales anteriores</Link>
            </Button>
            <Button variant="ghost" size="sm" onClick={downloadExcel} disabled={notebooks.length === 0}>
              <FileSpreadsheet className="h-4 w-4" /> Excel
            </Button>
            <Button size="sm" onClick={openTemplates} disabled={creating || !loaded}>
              {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
              Nuevo cuaderno
            </Button>
          </div>
        </motion.header>
      ) : studying ? null : (
        <div className="flex flex-wrap items-center justify-end gap-1.5">
          <Button asChild variant="ghost" size="sm">
            <Link href="/files#materiales-anteriores">Materiales anteriores</Link>
          </Button>
          {notebooks.length > 0 ? (
            <Button variant="ghost" size="sm" onClick={downloadExcel}>
              <FileSpreadsheet className="h-4 w-4" /> Excel
            </Button>
          ) : null}
        </div>
      )}

      {notice && (
        <p role="status" className="rounded-xl bg-rose-500/10 px-3 py-2 text-[12px] text-rose-700 dark:text-rose-200">
          {notice}
        </p>
      )}

      {!loaded ? (
        notice ? <Button variant="secondary" onClick={() => setLoadAttempt(value => value + 1)}>Volver a intentar</Button>
          : <ViewLoading label="Cargando cuadernos…" />
      ) : notebooks.length === 0 ? (
        <motion.div variants={pageItem} className="rounded-3xl bg-white/45 p-12 text-center backdrop-blur-xl dark:bg-white/[0.03]">
          <NotebookPen className="mx-auto h-10 w-10 text-indigo-400" />
          <h2 className="mt-3 text-lg font-semibold">Todavía no tienes cuadernos</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
            {isEmbedded
              ? "Usa «Nuevo» arriba para crear tu primer cuaderno y organizar tus apuntes."
              : "Crea tu primer cuaderno para organizar apuntes, guardar resúmenes o preparar un examen."}
          </p>
          {(!isEmbedded || studying) ? (
            <Button className="mt-4" onClick={openTemplates}>
              <Plus className="h-4 w-4" /> Crear mi primer cuaderno
            </Button>
          ) : null}
        </motion.div>
      ) : (
        <motion.div variants={pageItem} className={studying?"grid min-w-0 gap-2":"grid gap-5 lg:grid-cols-[264px_minmax(0,1fr)]"}>
          {studying ? <div data-study-switch className="flex items-center gap-1"><select className="min-w-0 flex-1 truncate rounded-lg border bg-background p-2" aria-label="Cuaderno de estudio activo" value={selectedId||""} onChange={e=>{selectNotebook(e.target.value);replaceNotebookLocation(e.target.value)}}><option value="" disabled>Elige cuaderno</option>{notebooks.map(n=><option key={n.id} value={n.id}>{n.title}</option>)}</select><Button onClick={openTemplates}>Nuevo</Button></div> : (
          <aside className="ws-surface flex min-h-0 flex-col gap-2 p-2.5">
            <div className="flex items-center justify-between gap-2 px-1">
              <p className="text-[12px] font-semibold text-foreground">
                Tus cuadernos
                <span className="ml-1.5 text-[11px] font-normal tabular-nums text-muted-foreground">
                  {notebooks.length}
                </span>
              </p>
              <button
                type="button"
                onClick={openTemplates}
                aria-label="Nuevo cuaderno"
                title="Nuevo cuaderno"
                className="flex h-6 w-6 items-center justify-center rounded-[6px] text-muted-foreground transition-colors hover:bg-black/[0.06] hover:text-foreground dark:hover:bg-white/[0.09]"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <div className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-muted-foreground" />
                <input
                  type="search"
                  value={notebookQuery}
                  onChange={(event) => setNotebookQuery(event.target.value)}
                  placeholder="Buscar…"
                  aria-label="Buscar cuadernos"
                  className="h-7 w-full rounded-[6px] border border-[var(--ws-border)] bg-background/60 pl-7 pr-2 text-[12px] text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
                />
              </div>
              <SelectMenu
                value={notebookSort}
                onValueChange={(value) => setNotebookSort(value as "recent" | "title")}
                ariaLabel="Ordenar cuadernos"
                options={[
                  { value: "recent", label: "Recientes" },
                  { value: "title", label: "Nombre" },
                ]}
                triggerClassName="h-7 min-w-[5.75rem] px-2 text-[11.5px]"
              />
            </div>

            <div className="max-h-[min(34dvh,18rem)] space-y-0.5 overflow-y-auto pr-0.5 lg:max-h-[65vh]">
              {filteredNotebooks.map((notebook) => (
                <button
                  data-material={notebook.shared_class_id?undefined:"note:"+notebook.id}
                  key={notebook.id}
                  type="button"
                  onClick={() => {
                    if (linkedId === notebook.id && readyNotebookId === notebook.id) revealEditor();
                    selectNotebook(notebook.id);
                    replaceNotebookLocation(notebook.id);
                  }}
                  aria-current={notebook.id === selectedId ? "true" : undefined}
                  className={cn(
                    "w-full rounded-[8px] px-2.5 py-2 text-left transition-colors",
                    notebook.id === selectedId
                      ? "bg-black/[0.065] text-foreground dark:bg-white/[0.1]"
                      : "hover:bg-black/[0.035] dark:hover:bg-white/[0.05]",
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-2">
                      <span
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: notebook.color }}
                      />
                      <span className="truncate text-[13px] font-medium text-foreground">
                        {notebook.title}
                      </span>
                    </span>
                    <span className="shrink-0 text-[10.5px] tabular-nums text-muted-foreground">
                      {formatRelativeDateEs(notebook.updated_at)}
                    </span>
                  </div>
                  <span className="mt-0.5 block truncate pl-4 text-[11.5px] text-muted-foreground">
                    {stripMarkdownPreview(notebook.content, 72) || "Cuaderno vacío"}
                  </span>
                </button>
              ))}
              {filteredNotebooks.length === 0 ? (
                <p className="px-2 py-4 text-center text-[12px] text-muted-foreground">
                  Sin coincidencias.
                </p>
              ) : null}
            </div>
          </aside>)}

          <section ref={editorRef} className="ws-surface reading-surface min-w-0 scroll-mt-20 p-4 sm:p-6">
            {selected ? (
              <div className="space-y-4">
                <div className="space-y-2 border-b border-[var(--ws-border)] pb-3">
                  <div className="flex items-center gap-2">
                    <div ref={colorRef} className="relative shrink-0">
                      <button
                        type="button"
                        onClick={() => setColorOpen((open) => !open)}
                        aria-label="Cambiar color del cuaderno"
                        title="Cambiar color del cuaderno"
                        className="flex h-7 w-7 items-center justify-center rounded-full border border-[var(--ws-border)] transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <span
                          className="h-3.5 w-3.5 rounded-full"
                          style={{ backgroundColor: draft.color }}
                        />
                      </button>
                      {colorOpen ? (
                        <div
                          role="menu"
                          aria-label="Colores del cuaderno"
                          className="ws-surface absolute left-0 top-full z-30 mt-1.5 grid grid-cols-4 items-center gap-1.5 rounded-[10px] border border-black/[0.09] !bg-white/[0.96] p-2 shadow-lg md:flex dark:border-white/[0.11] dark:!bg-[#242424]/[0.98]"
                        >
                          {COLORS.map((color) => (
                            <button
                              key={color}
                              type="button"
                              aria-label={`Color ${color}`}
                              onClick={() => {
                                updateDraft({ color });
                                setColorOpen(false);
                              }}
                              className={cn(
                                "h-10 w-10 rounded-full transition-transform hover:scale-110 md:h-6 md:w-6",
                                draft.color === color && "ring-2 ring-foreground/60 ring-offset-1 ring-offset-background",
                              )}
                              style={{ backgroundColor: color }}
                            />
                          ))}
                        </div>
                      ) : null}
                    </div>

                    <input
                      aria-label="Título del cuaderno"
                      value={draft.title}
                      readOnly={readyNotebookId !== selected.id || deletingId === selected.id}
                      onChange={(event) => updateDraft({ title: event.target.value })}
                      className="min-w-0 flex-1 bg-transparent px-1 py-0.5 text-[22px] font-semibold tracking-[-0.025em] text-foreground outline-none placeholder:text-muted-foreground/50 sm:text-[24px]"
                      placeholder="Cuaderno sin título"
                    />

                    <div ref={moreRef} className="relative shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setMoreOpen((open) => !open);
                          setConfirmDelete(false);
                        }}
                        aria-label="Opciones del cuaderno"
                        disabled={Boolean(deletingId)}
                        aria-expanded={moreOpen}
                        className="flex h-8 w-8 items-center justify-center rounded-[7px] text-muted-foreground transition-colors hover:bg-black/[0.05] hover:text-foreground dark:hover:bg-white/[0.08]"
                      >
                        <MoreHorizontal className="h-4 w-4" />
                      </button>
                      {moreOpen ? (
                        <div
                          role="menu"
                          className="ws-surface absolute right-0 top-full z-30 mt-1 w-48 rounded-[10px] border border-black/[0.09] !bg-white/[0.96] p-1 shadow-lg dark:border-white/[0.11] dark:!bg-[#242424]/[0.98]"
                        >
                          {confirmDelete ? (
                            <div className="space-y-1.5 p-1.5">
                              <p className="text-[11.5px] text-muted-foreground">
                                ¿Eliminar «<span className="break-words">{draft.title || "Cuaderno sin título"}</span>» y sus apuntes? {selected.shared_class_id ? "Esta acción no se puede deshacer." : "Podrás recuperarlo en la papelera durante 30 días."}
                              </p>
                              <div className="flex gap-1.5">
                                <button
                                  type="button"
                                  disabled={saving}
                                  onClick={() => {
                                    setMoreOpen(false);
                                    setConfirmDelete(false);
                                    void removeNotebook();
                                  }}
                                  className="flex-1 rounded-[6px] bg-rose-600 px-2 py-1 text-[11.5px] font-medium text-white hover:bg-rose-700"
                                >
                                  Eliminar
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDelete(false)}
                                  className="rounded-[6px] px-2 py-1 text-[11.5px] font-medium text-muted-foreground hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
                                >
                                  Cancelar
                                </button>
                              </div>
                            </div>
                          ) : (
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => setConfirmDelete(true)}
                              className="flex w-full items-center gap-2 rounded-[7px] px-2.5 py-1.5 text-[12.5px] font-medium text-rose-600 hover:bg-rose-500/10 dark:text-rose-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              Eliminar cuaderno
                            </button>
                          )}
                        </div>
                      ) : null}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pl-9">
                    <span className="text-[11.5px] tabular-nums text-muted-foreground">
                      {wordCount} {wordCount === 1 ? "palabra" : "palabras"}
                    </span>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setShowTools((value) => !value)}
                      aria-expanded={showTools}
                      className="h-7 rounded-[6px] px-2 text-[12px] text-muted-foreground hover:text-foreground"
                    >
                      <Settings2 className="h-3.5 w-3.5" />
                      Fuentes y aula
                      <ChevronDown
                        className={cn("h-3.5 w-3.5 transition-transform", showTools && "rotate-180")}
                      />
                    </Button>
                  </div>
                </div>

                {showTools && (
                  <div className="space-y-3 rounded-xl border border-[var(--ws-border)] bg-black/[0.02] p-3 dark:bg-white/[0.025]">
                    <div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="flex items-center gap-1.5 text-[12px] font-semibold text-foreground">
                            <BookOpen className="h-3.5 w-3.5 text-muted-foreground" /> Fuentes del cuaderno
                          </p>
                          <p className="mt-0.5 text-[11px] text-muted-foreground">
                            Libros y archivos que quieres tener a mano mientras estudias.
                          </p>
                        </div>
                        {canManageSources && (
                          <Button size="sm" variant="secondary" className="h-7 rounded-[6px] text-[12px]" onClick={() => setShowSourcePicker(true)}>
                            <Plus className="h-3.5 w-3.5" /> Añadir fuente
                          </Button>
                        )}
                      </div>

                      {sourcesLoading ? (
                        <div className="flex items-center gap-2 py-3 text-xs text-muted-foreground">
                          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Cargando fuentes...
                        </div>
                      ) : sources.length === 0 ? (
                        <p className="mt-2 rounded-lg bg-black/[0.025] px-3 py-2.5 text-[11.5px] text-muted-foreground dark:bg-white/[0.03]">
                          Aún no hay fuentes. {canManageSources
                            ? "Añade un libro de la Biblioteca o un archivo de Archivos para tenerlo junto a tus apuntes."
                            : "El propietario del cuaderno todavía no ha añadido libros ni archivos."}
                        </p>
                      ) : (
                        <div className="mt-2 grid gap-2 md:grid-cols-2">
                          {sources.map((source) => (
                            <div
                              key={source.id}
                              className="rounded-lg border border-[var(--ws-border)] bg-background/60 p-2.5"
                            >
                              <div className="flex items-start gap-2">
                                <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
                                  {source.kind === "book" ? (
                                    <BookOpen className="h-3.5 w-3.5" />
                                  ) : (
                                    <FileText className="h-3.5 w-3.5" />
                                  )}
                                </span>
                                <div className="min-w-0 flex-1">
                                  <p className="truncate text-xs font-semibold" title={source.title}>
                                    {source.title}
                                  </p>
                                  <p className="truncate text-[10.5px] text-muted-foreground">
                                    {source.format ? `${source.format} · ` : ""}
                                    {source.subtitle || (source.kind === "book" ? "Libro" : "Archivo")}
                                  </p>
                                </div>
                              </div>
                              <div className="mt-2 flex flex-wrap items-center gap-1">
                                {source.kind === "book" && source.book_id ? (
                                  canManageSources ? (
                                    <Link href={`/library/${source.book_id}`}>
                                      <Button size="sm" variant="ghost" className="h-7 px-2 text-[11px]">
                                        Abrir libro
                                      </Button>
                                    </Link>
                                  ) : (
                                    <span className="px-1 text-[10.5px] text-muted-foreground">
                                      Fuente compartida
                                    </span>
                                  )
                                ) : source.document_id ? (
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    className="h-7 px-2 text-[11px]"
                                    onClick={() => void downloadSourceFile(source)}
                                  >
                                    <Download className="h-3 w-3" /> Abrir archivo
                                  </Button>
                                ) : null}
                                {canManageSources && (
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    className="ml-auto h-7 px-2 text-[11px] text-rose-600 hover:text-rose-700 dark:text-rose-400"
                                    onClick={() => void removeSource(source)}
                                    aria-label={`Quitar ${source.title}`}
                                  >
                                    <X className="h-3 w-3" /> Quitar
                                  </Button>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="border-t border-[var(--ws-border)] pt-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="flex items-center gap-1.5 text-[12px] font-semibold text-foreground">
                          <Users className="h-3.5 w-3.5 text-muted-foreground" /> Compartir con un aula
                        </span>
                        {selected.shared_class_id && (
                          <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10.5px] font-medium text-emerald-700 dark:text-emerald-300">
                            {selected.share_permission === "edit" ? "Edición" : "Solo lectura"}
                          </span>
                        )}
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <SelectMenu
                          value={shareClassId}
                          onValueChange={setShareClassId}
                          placeholder="Selecciona un aula"
                          ariaLabel="Aula para compartir"
                          options={[
                            { value: "", label: "Selecciona un aula" },
                            ...classes.map((sharedClass) => ({
                              value: sharedClass.id,
                              label: sharedClass.name,
                            })),
                          ]}
                          triggerClassName="min-w-[12rem]"
                        />
                        <SelectMenu
                          value={sharePermission}
                          onValueChange={(value) => setSharePermission(value === "edit" ? "edit" : "read")}
                          ariaLabel="Permiso al compartir"
                          options={[
                            { value: "read", label: "Solo lectura" },
                            { value: "edit", label: "Pueden editar" },
                          ]}
                          triggerClassName="min-w-[9rem]"
                        />
                        <Button size="sm" className="h-8 rounded-[7px]" onClick={shareWithClass} disabled={sharing || !shareClassId}>
                          {sharing ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Share2 className="h-3.5 w-3.5" />
                          )}
                          Compartir
                        </Button>
                        {selected.shared_class_id && (
                          <Button size="sm" variant="ghost" className="h-8 rounded-[7px]" onClick={stopSharing} disabled={sharing}>
                            Dejar de compartir
                          </Button>
                        )}
                      </div>
                      {classes.length === 0 && (
                        <p className="mt-2 text-[11px] text-muted-foreground">
                          Aún no perteneces a ningún aula.{" "}
                          <Link href="/classes" className="font-semibold underline">
                            Crea o únete a un aula
                          </Link>{" "}
                          para compartir apuntes.
                        </p>
                      )}
                    </div>
                  </div>
                )}

                {pageLinks.filter(c=>draft.content.includes(c.label)).map(c=>
                  <Link data-citation={c.page} className="mr-3 text-xs text-primary underline" href={"/library/"+encodeURIComponent(c.book)+"?page="+c.page} key={c.book+":"+c.page}>{c.label}</Link>
                )}
                <textarea
                  aria-label="Contenido del cuaderno"
                  value={draft.content}
                  readOnly={readyNotebookId !== selected.id || deletingId === selected.id}
                  onChange={(event) => updateDraft({ content: event.target.value })}
                  placeholder={
                    "Escribe aquí tus apuntes...\n\n# Título de sección\n## Subtítulo\n- Idea o dato clave"
                  }
                  className="min-h-[520px] w-full resize-none bg-transparent px-1 py-2 text-[14.5px] leading-7 text-foreground/90 outline-none placeholder:text-muted-foreground/45"
                />

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--ws-border)] pt-3">
                  <span className="flex items-center gap-2 text-[11.5px] text-muted-foreground">
                    {saving ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" /> Guardando…
                      </>
                    ) : dirty ? (
                      "Cambios sin guardar"
                    ) : localOnly ? (
                      <>
                        <HardDrive className="h-3.5 w-3.5 text-amber-500" /> Guardado en este
                        dispositivo · pendiente de sincronizar
                      </>
                    ) : savedAt ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-500" /> Guardado a las {savedAt}
                      </>
                    ) : (
                      "Autoguardado activo"
                    )}
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {dirty || localOnly ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        className="h-8 rounded-[7px]"
                        onClick={saveSelectedNotebook}
                        disabled={saving}
                      >
                        <Check className="h-3.5 w-3.5" /> {localOnly ? "Sincronizar" : "Guardar"}
                      </Button>
                    ) : null}
                    <NotebookHistory key={selected.id} notebookId={selected.id} />
                    <Button variant="ghost" size="sm" className="h-8 rounded-[7px]" onClick={downloadWord}>
                      <Download className="h-3.5 w-3.5" /> Exportar a Word
                    </Button>
                  </div>
                </div>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                Selecciona un cuaderno de la lista para empezar a escribir.
              </p>
            )}
          </section>
        </motion.div>
      )}

      {showSourcePicker && createPortal(
        <div
          className="fixed inset-0 z-[85] flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-sm"
          onClick={closeSourcePicker}
        >
          <div
            ref={sourcePickerRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-labelledby="notebook-source-title"
            className="animate-pop max-h-[88vh] w-full max-w-2xl overflow-y-auto rounded-3xl border border-slate-300/40 bg-slate-100/85 p-6 shadow-[0_28px_80px_-36px_rgba(32,39,48,0.45)] backdrop-blur-3xl dark:border-white/10 dark:bg-[#0b0f18]/92 dark:shadow-[0_28px_80px_-36px_rgba(0,0,0,0.9)]"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="notebook-source-title" className="flex items-center gap-2 text-lg font-bold">
                  <BookOpen className="h-5 w-5 text-indigo-600" /> Añadir una fuente
                </h2>
                <p className="text-sm text-muted-foreground">
                  Enlaza un libro o archivo guardado en el servidor sin duplicarlo.
                </p>
              </div>
              <button
                type="button"
                disabled={addingSource}
                onClick={closeSourcePicker}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:text-white/40 dark:hover:bg-white/10"
                aria-label="Cerrar"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {sourceError && <p role="alert" className="mt-3 text-sm text-rose-700 dark:text-rose-200">{sourceError}</p>}
            <div className="mt-4 flex rounded-xl bg-slate-100 p-1 text-xs font-semibold dark:bg-white/[0.06]">
              <button
                type="button"
                onClick={() => setSourceTab("book")}
                className={cn(
                  "flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2",
                  sourceTab === "book"
                    ? "bg-slate-100/90 text-indigo-700 shadow-sm dark:bg-white/10 dark:text-blue-200"
                    : "text-slate-500 dark:text-white/50",
                )}
              >
                <BookOpen className="h-3.5 w-3.5" /> Libros ({sourceBooks.length})
              </button>
              <button
                type="button"
                onClick={() => setSourceTab("file")}
                className={cn(
                  "flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2",
                  sourceTab === "file"
                    ? "bg-slate-100/90 text-indigo-700 shadow-sm dark:bg-white/10 dark:text-blue-200"
                    : "text-slate-500 dark:text-white/50",
                )}
              >
                <FileText className="h-3.5 w-3.5" /> Archivos ({sourceFiles.length})
              </button>
            </div>

            <input
              value={sourceSearch}
              aria-label={sourceTab === "book" ? "Buscar un libro" : "Buscar un archivo"}
              onChange={(event) => setSourceSearch(event.target.value)}
              placeholder={sourceTab === "book" ? "Buscar un libro..." : "Buscar un archivo..."}
              className="mt-3 w-full rounded-xl border border-slate-300/40 bg-slate-100/70 px-3 py-2 text-sm outline-none focus:border-indigo-400 dark:border-white/10 dark:bg-white/[0.06] dark:text-white/80"
            />

            <div className="mt-3 max-h-72 space-y-1.5 overflow-y-auto pr-1">
              {sourceTab === "book" ? (
                sourceBooksLoading ? (
                  <p className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
                    <Loader2 className="h-4 w-4 animate-spin" /> Cargando libros...
                  </p>
                ) : filteredSourceBooks.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-slate-200 p-6 text-center text-sm text-muted-foreground dark:border-white/10">
                    {sourceBooks.length === 0 ? (
                      <>
                        Los PDF de la Biblioteca se guardan en este dispositivo. Para enlazar un PDF,{" "}
                        <Link href="/files" className="font-semibold text-indigo-600 underline">
                          súbelo a Archivos
                        </Link>
                        .
                      </>
                    ) : (
                      "Ningún libro coincide con la búsqueda."
                    )}
                  </div>
                ) : (
                  filteredSourceBooks.map((book) => {
                    const selectedBook = pickedBook === book.id;
                    return (
                      <button
                        key={book.id}
                        type="button"
                        disabled={book.status !== "ready"}
                        onClick={() => setPickedBook(book.id)}
                        className={cn(
                          "flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors disabled:opacity-55",
                          selectedBook
                            ? "border-indigo-400 bg-indigo-50/70 ring-1 ring-indigo-200 dark:border-blue-500/60 dark:bg-blue-500/10 dark:ring-blue-500/30"
                            : "border-slate-300/40 bg-slate-100/70 hover:border-indigo-200 hover:bg-slate-100/85 dark:border-white/10 dark:bg-white/[0.04] dark:hover:border-blue-500/40 dark:hover:bg-white/[0.07]",
                        )}
                      >
                        <span
                          className="flex h-9 w-7 shrink-0 items-center justify-center rounded-md text-white"
                          style={{ background: `linear-gradient(145deg, ${book.cover_color}, #0f172a)` }}
                        >
                          <BookOpen className="h-3.5 w-3.5" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-semibold">{book.title}</span>
                          <span className="block truncate text-[11px] text-muted-foreground">
                            {book.author || "Sin autor"} · {book.total_sections} secciones
                            {book.status === "processing" ? " · Preparando..." : ""}
                            {book.status === "error" ? " · No se pudo abrir" : ""}
                          </span>
                        </span>
                        {selectedBook && <Check className="h-4 w-4 shrink-0 text-indigo-600" />}
                      </button>
                    );
                  })
                )
              ) : sourceFilesLoading ? (
                <p className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" /> Cargando archivos...
                </p>
              ) : filteredSourceFiles.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-200 p-6 text-center text-sm text-muted-foreground dark:border-white/10">
                  {sourceFiles.length === 0 ? (
                    <>
                      Todavía no tienes archivos.{" "}
                      <Link href="/files" className="font-semibold text-indigo-600 underline">
                        Sube uno en Archivos
                      </Link>
                      .
                    </>
                  ) : (
                    "Ningún archivo coincide con la búsqueda."
                  )}
                </div>
              ) : (
                filteredSourceFiles.map((file) => {
                  const selectedFile = pickedDocument === file.id;
                  return (
                    <button
                      key={file.id}
                      type="button"
                      onClick={() => setPickedDocument(file.id)}
                      className={cn(
                        "flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors",
                        selectedFile
                          ? "border-indigo-400 bg-indigo-50/70 ring-1 ring-indigo-200"
                          : "border-slate-300/40 bg-slate-100/70 hover:border-indigo-200 hover:bg-slate-100/85 dark:border-white/10 dark:bg-white/[0.04] dark:hover:border-blue-500/40 dark:hover:bg-white/[0.07]",
                      )}
                    >
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-500 dark:bg-white/[0.06] dark:text-white/50">
                        <FileText className="h-4 w-4" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold">{file.filename}</span>
                        <span className="block text-[11px] text-muted-foreground">
                          {formatBytes(file.size_bytes)} ·{" "}
                          {file.created_at
                            ? new Date(file.created_at).toLocaleDateString("es-ES", {
                                day: "2-digit",
                                month: "short",
                              })
                            : "Archivo"}
                        </span>
                      </span>
                      {selectedFile && <Check className="h-4 w-4 shrink-0 text-indigo-600" />}
                    </button>
                  );
                })
              )}
            </div>

            <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
              <p className="text-[11px] text-muted-foreground">
                {sourceTab === "book"
                  ? "Elige un libro de la lista para adjuntarlo al cuaderno."
                  : "Puedes adjuntar cualquier archivo que ya esté en Archivos."}
              </p>
              <div className="flex gap-2">
                <Button variant="ghost" disabled={addingSource} onClick={closeSourcePicker}>
                  Cancelar
                </Button>
                <Button
                  onClick={() => void addSource()}
                  disabled={
                    addingSource ||
                    (sourceTab === "book" ? !pickedBook : !pickedDocument)
                  }
                >
                  {addingSource ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Plus className="h-4 w-4" />
                  )}
                  Añadir al cuaderno
                </Button>
              </div>
            </div>
          </div>
        </div>,
        document.body,
      )}

      {showTemplates && createPortal(
        <div
          className="fixed inset-0 z-[85] flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-sm"
          onClick={() => { if (!creating) setShowTemplates(false); }}
        >
          <div
            ref={templatesRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-labelledby="notebook-template-title"
            className="animate-pop max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-3xl border border-slate-300/40 bg-slate-100/85 p-6 shadow-[0_28px_80px_-36px_rgba(32,39,48,0.45)] backdrop-blur-3xl dark:border-white/10 dark:bg-[#0b0f18]/92 dark:shadow-[0_28px_80px_-36px_rgba(0,0,0,0.9)]"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="notebook-template-title" className="flex items-center gap-2 text-lg font-bold">
                  <LayoutTemplate className="h-5 w-5 text-indigo-600" /> Elige una plantilla
                </h2>
                <p className="text-sm text-muted-foreground">
                  Empieza con una estructura lista para rellenar.
                </p>
              </div>
              <button
                type="button"
                disabled={creating}
                onClick={() => setShowTemplates(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:text-white/40 dark:hover:bg-white/10"
                aria-label="Cerrar"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            {templateError && <p role="alert" className="mt-3 text-sm text-rose-700 dark:text-rose-200">{templateError}</p>}
            <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
              {TEMPLATES.map((template, index) => (
                <button
                  key={template.name}
                  type="button"
                  disabled={creating}
                  onClick={() => void createNotebook(index)}
                  className="group rounded-2xl border border-slate-300/40 bg-slate-100/50 p-4 text-left transition-all hover:-translate-y-0.5 hover:border-indigo-300 hover:bg-slate-100/75 hover:shadow-md disabled:opacity-60 dark:border-white/10 dark:bg-white/[0.04] dark:hover:border-blue-500/40 dark:hover:bg-white/[0.07]"
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-800 dark:text-white/85">{template.name}</span>
                    {creating ? (
                      <Loader2 className="h-4 w-4 animate-spin text-indigo-500" />
                    ) : (
                      <Plus className="h-4 w-4 text-slate-300 group-hover:text-indigo-500" />
                    )}
                  </span>
                  <span className="mt-1 block text-xs text-muted-foreground">
                    {template.description}
                  </span>
                  <span className="mt-2 block truncate rounded-lg bg-slate-100/70 px-2 py-1 font-mono text-[10px] text-slate-500 ring-1 ring-slate-300/40 dark:bg-white/[0.05] dark:text-white/45 dark:ring-white/10">
                    {template.content.split("\n")[0] || "Página en blanco"}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>,
        document.body,
      )}
    </motion.div>
  );
}
