"use client";
import {useSaveStatus} from "@/hooks/use-save-status";
import { useCallback, useEffect, useRef, useState } from "react";
import { registerDesktopRestartGuard } from "@/lib/desktop-updater";
import { OfficeData, OfficeDocument, OfficeError, officeDraftKey, officeRequest } from "@/lib/office-storage";

// Un cambio de ruta monta otro editor antes de que termine el guardado saliente.
const documentSaves = new Map<string, Promise<boolean>>();
function documentData(value: OfficeData): OfficeData {
  return { title: value.title, kind: value.kind, content: value.content, schema_version: value.schema_version, settings: value.settings, folder: value.folder };
}

export function useOfficeStorage(data: OfficeData, load: (doc: OfficeData) => void) {
  const [active, setActive] = useState<OfficeDocument | null>(null);
  const [savePhase, setSavePhase] = useState<"idle" | "saving" | "error">("idle");
  const [error, setError] = useState("");
  const current = useRef(data); current.current = data;
  const loader = useRef(load); loader.current = load;
  const docRef = useRef<OfficeDocument | null>(null);
  const baseline = useRef(JSON.stringify(data));
  const checkpointRevision = useRef(0);
  const pending = useRef<Promise<boolean> | null>(null);
  const blocked = useRef(false);
  const localPersisted = useRef(true);
  const unconfirmed = useRef<{ id: string; revision: number; data: OfficeData } | null>(null);
  const persist = useCallback(() => {
    try { localStorage.setItem(officeDraftKey(docRef.current?.id || "new"), JSON.stringify({ data: current.current, revision: docRef.current?.revision, import_key: draftKey.current })); localPersisted.current = true; return true; }
    catch {
      localPersisted.current = false;
      setSavePhase((phase) => phase === "saving" ? phase : "error");
      setError("No hay espacio para conservar el borrador local. Guarda una copia en el PC.");
      return false;
    }
  }, []);
  const save = useCallback(async (checkpoint = false): Promise<boolean> => {
    if (pending.current) { await pending.current; return saveRef.current(checkpoint); }
    if (blocked.current) return false;
    const doc = docRef.current;
    const task = (async () => {
      const value = { ...current.current }; const serialized = JSON.stringify(value);
      try {
        if (serialized === baseline.current && doc) {
          if (checkpoint && checkpointRevision.current !== doc.revision) {
            await officeRequest(`/${doc.id}/checkpoint`, "POST", { revision: doc.revision }); checkpointRevision.current = doc.revision;
            setSavePhase("idle"); setError("");
          }
          return true;
        }
        persist(); setSavePhase("saving");
        let saved: OfficeDocument;
        try {
          saved = await officeRequest<OfficeDocument>(doc ? `/${doc.id}` : "", doc ? "PUT" : "POST", { ...value, ...(doc ? { revision: doc.revision, checkpoint } : { import_key: draftKey.current }) });
        } catch (e) {
          if (!(e instanceof OfficeError) && doc && !unconfirmed.current) {
            unconfirmed.current = { id: doc.id, revision: doc.revision, data: documentData(value) };
          }
          if (!(e instanceof OfficeError) || e.status !== 409 || !doc) throw e;
          // Una respuesta perdida puede ocultar un guardado ya confirmado.
          // Solo adoptar esa revisión si TODOS los datos enviados coinciden.
          const remote = await officeRequest<OfficeDocument>(`/${doc.id}`);
          const remoteData = JSON.stringify(documentData(remote));
          if (remoteData === JSON.stringify(documentData(value))) saved = remote;
          else if (unconfirmed.current?.id === doc.id && unconfirmed.current.revision === doc.revision && remote.revision === doc.revision + 1 && remoteData === JSON.stringify(unconfirmed.current.data)) {
            // El usuario pudo seguir editando tras perder la respuesta anterior.
            // La revisión remota debe ser exactamente aquel envío, sin cambios ajenos.
            saved = await officeRequest<OfficeDocument>(`/${doc.id}`, "PUT", { ...value, revision: remote.revision, checkpoint });
          } else throw e;
        }
        if (!doc && (saved.content !== value.content || saved.title !== value.title || JSON.stringify(saved.settings) !== JSON.stringify(value.settings))) {
          // Una creación anterior pudo llegar al servidor aunque se perdiera la respuesta.
          // Su respuesta idempotente no confirma que este borrador más reciente esté guardado.
          docRef.current = saved; setActive(saved);
          throw new OfficeError(409, "El servidor recuperó una creación anterior. Conservamos tu borrador más reciente; guárdalo como copia.");
        }
        unconfirmed.current = null;
        docRef.current = saved; setActive(saved); baseline.current = serialized;
        if (checkpoint || !doc) checkpointRevision.current = saved.revision;
        setSavePhase("idle"); setError("");
        if (JSON.stringify(current.current) === serialized) {
          localStorage.removeItem(officeDraftKey(doc?.id || "new"));
          localStorage.removeItem(officeDraftKey(saved.id));
        } else persist();
        return true;
      } catch (e) {
        const message = e instanceof OfficeError ? e.message : "No se pudo completar el guardado. Comprueba tu conexión y vuelve a intentarlo.";
        if (e instanceof OfficeError && e.status === 409) blocked.current = true;
        setSavePhase("error");
        setError(message); persist(); return false;
      }
    })();
    pending.current = task;
    if (doc) documentSaves.set(doc.id, task);
    try { return await task; } finally {
      if (pending.current === task) pending.current = null;
      if (doc && documentSaves.get(doc.id) === task) documentSaves.delete(doc.id);
    }
  }, [persist]);
  const draftKey = useRef(crypto.randomUUID());
  const install = useCallback((doc: OfficeDocument | null, value: OfficeData) => {
    docRef.current = doc; setActive(doc); blocked.current = false;
    unconfirmed.current = null;
    const clean = documentData(value);
    baseline.current = JSON.stringify(clean); current.current = clean;
    draftKey.current = crypto.randomUUID(); checkpointRevision.current = 0;
    loader.current(value); setSavePhase("idle"); setError("");
  }, []);
  const open = useCallback(async (id: string, signal?: AbortSignal) => {
    if (pending.current) await pending.current;
    if (signal?.aborted) return;
    if (JSON.stringify(current.current) !== baseline.current && !await save(true)) return;
    while (documentSaves.has(id)) await documentSaves.get(id);
    if (signal?.aborted) return;
    const doc = await officeRequest<OfficeDocument>(`/${id}`, "GET", undefined, false, signal);
    if (signal?.aborted) return;
    const key = officeDraftKey(id);
    const raw = localStorage.getItem(key);
    install(doc, doc);
    if (!raw) return;
    let draft: { data?: OfficeData; revision?: number } | null;
    try { draft = JSON.parse(raw); }
    catch {
      setError("No se pudo leer el borrador local. Se conserva en este dispositivo.");
      return;
    }
    if (!draft?.data) return;
    // El servidor pudo guardar el borrador aunque se perdiera la respuesta.
    // Una revisión distinta solo es un conflicto si el borrador también difiere.
    if (JSON.stringify(documentData(draft.data)) === baseline.current) {
      localStorage.removeItem(key);
      return;
    }
    if (window.confirm("Hay un borrador local pendiente. ¿Recuperarlo?")) {
      loader.current(draft.data); current.current = draft.data;
      if (draft.revision !== doc.revision) { blocked.current = true; setSavePhase("error"); setError("El servidor tiene otra revisión. Guarda el borrador como copia."); }
    }
  }, [install, save]);
  const copy = useCallback(async (title: string) => {
    try {
      if (pending.current) await pending.current;
      if (!blocked.current) await save(true); else persist();
      const doc = await officeRequest<OfficeDocument>("", "POST", { ...current.current, title });
      install(doc, doc);
    } catch (e) { setError(e instanceof Error ? e.message : "No se pudo crear la copia"); persist(); }
  }, [install, persist, save]);
  const fresh = useCallback(async (value: OfficeData) => {
    if (pending.current) await pending.current;
    if (JSON.stringify(current.current) !== baseline.current && !await save(true)) return;
    try { const doc = await officeRequest<OfficeDocument>("", "POST", value); install(doc, doc); }
    catch (e) { setError(e instanceof Error ? e.message : "No se pudo crear el documento"); }
  }, [install, save]);
  const serialized = JSON.stringify(data);
  useEffect(() => {
    if (serialized === baseline.current) return;
    persist(); const timer = setTimeout(() => { void save(); }, 1200);
    return () => clearTimeout(timer);
  }, [serialized, persist, save]);
  const saveRef = useRef(save); saveRef.current = save;
  useEffect(() => {
    const timer = setInterval(() => { if (docRef.current || JSON.stringify(current.current) !== baseline.current) void saveRef.current(true); }, 120000);
    const retry = () => { if (docRef.current || JSON.stringify(current.current) !== baseline.current) void saveRef.current(); };
    const retryTimer = setInterval(retry, 15000);
    const closing = () => {
      if (JSON.stringify(current.current) !== baseline.current) persist();
      const doc = docRef.current;
      if (doc && !blocked.current) {
        const dirty = JSON.stringify(current.current) !== baseline.current;
        const body = dirty ? { ...current.current, revision: doc.revision, checkpoint: true } : { revision: doc.revision };
        // keepalive puede fallar por tamaño o cierre abrupto; el borrador ya está a salvo.
        void officeRequest(dirty ? `/${doc.id}` : `/${doc.id}/checkpoint`, dirty ? "PUT" : "POST", body, true).catch(() => {});
      }
    };
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      const dirty = JSON.stringify(current.current) !== baseline.current;
      if (!dirty && !blocked.current) return;
      const savedLocal = persist();
      if (blocked.current || !savedLocal) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("online", retry); window.addEventListener("pagehide", closing); window.addEventListener("beforeunload", warnBeforeUnload);
    const unregister = registerDesktopRestartGuard("academic-office", async () => {
      if (blocked.current) {
        persist();
        return {
          source: "office",
          message:
            "Academic Office: el documento abierto tiene un conflicto de versión. Usa «Guardar copia» o expórtalo a tu PC antes de actualizar.",
        };
      }
      if (pending.current) {
        await pending.current.catch(() => false);
      }
      if (JSON.stringify(current.current) !== baseline.current) {
        const ok = await saveRef.current(true);
        if (!ok || blocked.current || JSON.stringify(current.current) !== baseline.current) {
          persist();
          return {
            source: "office",
            message:
              "Academic Office: hay cambios pendientes de sincronizar en el documento abierto. Pulsa Guardar o exporta una copia en tu PC antes de reiniciar.",
          };
        }
      }
      return null;
    });
    return () => { clearInterval(timer); clearInterval(retryTimer); window.removeEventListener("online", retry); window.removeEventListener("pagehide", closing); window.removeEventListener("beforeunload", warnBeforeUnload); unregister(); if (docRef.current) void saveRef.current(true); };
  }, [persist]);
  // Un PUT anterior puede terminar mientras ya hay otra edición en pantalla.
  const status =
    savePhase === "saving" ? "Guardando" :
    savePhase === "error" ? "Error de guardado" :
    active && serialized === baseline.current ? "Guardado" :
    "Cambios pendientes";
  useSaveStatus("Office",active ? status : "",()=>save(true));
  return { active, status, error, save, open, copy, fresh, install };
}
