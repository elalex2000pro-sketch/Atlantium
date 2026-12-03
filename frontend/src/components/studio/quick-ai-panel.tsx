"use client";

import Link from "next/link";
import Image from "next/image";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ChevronDown, Ellipsis, Paperclip, Send, X } from "lucide-react";

import "./studio-workspace.css";

import { CookieOrb } from "@/components/cookie-button";
import { CookieProgress } from "@/components/cookie-progress";
import { MessageBubble, TypingBubble } from "@/components/studio/message-bubble";
import { Button } from "@/components/ui/button";
import { ApiError, api } from "@/lib/api";
import { getOpenBook, subscribeOpenBook } from "@/lib/book-context";
import { COOKIE_DOCUMENT_EXTENSION, type CookieCard } from "@/lib/ai-drawer";
import { errorMessage, tempId } from "@/lib/studio";
import { GEMINI_MODEL_UNAVAILABLE } from "@/lib/ai-models";
import type {
  AssistantMessage, AssistantStatus, ChatAttachment, DocumentFile, PanelContextItem, PanelPreview, PanelPreviewRequest,
} from "@/lib/types";

const PROVIDER_LABELS: Record<string, string> = {
  local: "Motor local",
  gemini: "Gemini",
  openai: "ChatGPT (OpenAI)",
  claude: "Claude",
  openrouter: "OpenRouter",
  custom: "IA personalizada",
};

const CONTEXT_LABELS: Record<PanelContextItem, string> = {
  history: "Mensajes anteriores de esta conversación",
  tasks: "Tareas pendientes",
  schedule: "Horario y disponibilidad",
  grades: "Notas y calificaciones",
  document: "Documento o PDF abierto",
  attachments: "Adjuntos",
};
const CONTEXT_ITEMS = Object.keys(CONTEXT_LABELS) as PanelContextItem[];
type PanelMessage = AssistantMessage & { role: "user" | "assistant" };

const SUGGESTIONS: { label: string; context: PanelContextItem[] }[] = [
  { label: "¿Qué tengo mañana?", context: ["tasks", "schedule"] },
  { label: "¿Qué debería estudiar hoy?", context: ["tasks", "grades"] },
  { label: "Hazme preguntas de repaso", context: [] },
  { label: "Explícame un tema", context: [] },
  { label: "Resume la página del PDF abierto", context: ["document"] },
];

function readAttachment(file: File): Promise<ChatAttachment> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("No se pudo leer la imagen."));
    reader.onload = () => resolve({
      name: file.name.slice(0, 200),
      mime_type: file.type,
      data: String(reader.result).split(",", 2)[1],
    });
    reader.readAsDataURL(file);
  });
}

function PreviewSection({ entries }: { entries: NonNullable<PanelPreview["sections"]["message"]> }) {
  if (!entries.length) return <p className="text-xs text-muted-foreground">Sin contenido para enviar.</p>;
  return entries.map((entry, index) => (
    <div key={index} className="mb-2">
      <p className="text-xs font-medium">{entry.role === "assistant" ? "IA" : "Usuario"}</p>
      {typeof entry.content === "string" ? (
        <pre className="whitespace-pre-wrap break-words font-sans text-xs">{entry.content}</pre>
      ) : entry.content.map(({ image_url }, position) => (
        <Image key={position} src={image_url.url} alt={`Imagen ${position + 1} que se enviará`}
          unoptimized width={360} height={240} className="h-auto max-h-48 w-auto max-w-full object-contain" />
      ))}
    </div>
  ));
}

export function QuickAiPanel({ onClose, fromCookie, card, userId, reduceMotion, animateOrb, speed, celebrating, outfit }: {
  onClose: () => void;
  fromCookie: boolean;
  card: CookieCard | null;
  userId: string;
  reduceMotion: boolean;
  animateOrb: boolean;
  speed: number;
  celebrating: boolean;
  outfit: readonly string[];
}) {
  const [status, setStatus] = useState<AssistantStatus | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [draft, setDraft] = useState(card?.kind === "tasks" ? "Ayúdame a preparar esta tarea." : card ? "Resume este documento." : "");
  const [notice, setNotice] = useState("");
  const [messages, setMessages] = useState<PanelMessage[]>([]);
  const [sending, setSending] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [selected, setSelected] = useState<PanelContextItem[]>(card ? [card.kind] : ["history"]);
  const [taskId, setTaskId] = useState(card?.kind === "tasks" ? card.id : "");
  const [files, setFiles] = useState<DocumentFile[] | null>(null);
  const [documentChoice, setDocumentChoice] = useState(card?.kind === "document" ? card.id : "");
  const [attachments, setAttachments] = useState<File[]>([]);
  const [review, setReview] = useState<{ payload: PanelPreviewRequest; preview: PanelPreview; confirmed: boolean } | null>(null);
  const [previewRequested, setPreviewRequested] = useState(Boolean(card));
  const openBook = useSyncExternalStore(subscribeOpenBook, getOpenBook, () => null);
  const scroll = useRef<HTMLDivElement>(null);
  const messageField = useRef<HTMLTextAreaElement>(null);
  const secondaryMenu = useRef<HTMLDetailsElement>(null);
  const contextMenu = useRef<HTMLDetailsElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const missingKey = status && status.provider !== "local" && !status.has_api_key;
  const settingsNeeded = status && !status.configured;
  const busy = sending || reviewing;
  const documentSelected = selected.includes("document");

  useEffect(() => {
    let active = true;
    void api.assistantStatus().then(
      (value) => { if (active) setStatus(value); },
      () => { if (active) setLoadFailed(true); },
    );
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [messages, sending]);

  useEffect(() => {
    if (fromCookie) messageField.current?.focus({ preventScroll: true });
  }, [fromCookie]);

  useEffect(() => {
    if (!documentSelected) return;
    let active = true;
    void api.files().then((result) => { if (active) setFiles(result); }, () => {
      if (active) setNotice("No se pudo cargar la lista de documentos.");
    });
    return () => { active = false; };
  }, [documentSelected]);

  const approval = review?.preview.approval;
  useEffect(() => {
    if (approval) reviewHeading.current?.focus();
  }, [approval]);

  function toggle(item: PanelContextItem, checked: boolean) {
    setReview(null);
    setPreviewRequested(false);
    setNotice("");
    if (item === "attachments" && !checked) setAttachments([]);
    setSelected((items) => checked ? [...items, item] : items.filter((value) => value !== item));
  }

  function pickAttachments(event: React.ChangeEvent<HTMLInputElement>) {
    const picked = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (!picked.length) return;
    const allowed = ["image/png", "image/jpeg", "image/webp"];
    const invalid = picked.length > 6 || picked.some((file) => !allowed.includes(file.type)) ||
      picked.reduce((total, file) => total + file.size, 0) > 3 * 1024 * 1024;
    setReview(null);
    setPreviewRequested(false);
    setAttachments(invalid ? [] : picked);
    setNotice(invalid ? "Elige hasta seis imágenes PNG, JPG o WebP con un máximo de 3 MB en total." : "");
    if (!invalid) {
      setSelected((items) => items.includes("attachments") ? items : [...items, "attachments"]);
    }
  }

  const refreshStatus = useCallback(async () => {
    try {
      setStatus(await api.assistantStatus());
    } catch {
      setStatus(null);
      setLoadFailed(true);
    }
  }, []);

  const previewMessage = useCallback(async () => {
    if (!status?.configured || missingKey || !draft.trim() || busy) return;
    setNotice("");
    setReview(null);
    if (contextMenu.current) contextMenu.current.open = false;
    if (secondaryMenu.current) secondaryMenu.current.open = false;
    setReviewing(true);
    try {
      const context: PanelPreviewRequest["context"] = { selected };
      if (selected.includes("tasks") && taskId) context.task_id = taskId;
      if (selected.includes("history")) {
        if (messages.length > 120) throw new Error("Hay más de 120 mensajes. Desmarca el historial para continuar.");
        context.history = messages.map(({ role, content }) => ({ role, content }));
      }
      if (selected.includes("document")) {
        if (documentChoice === "open-pdf") {
          if (!openBook) throw new Error("Abre un PDF o selecciona un documento.");
          const { extractBookPage } = await import("@/lib/book-text");
          const page = await extractBookPage(openBook);
          context.page_text = page.text;
          context.page_label = page.label;
        } else if (documentChoice) {
          context.document_id = documentChoice;
        } else {
          throw new Error("Selecciona un documento o desmarca esta opción.");
        }
      }
      if (selected.includes("attachments")) {
        if (!attachments.length) throw new Error("Selecciona las imágenes o desmarca Adjuntos.");
        context.attachments = await Promise.all(attachments.map(readAttachment));
      }
      const payload = { message: draft.trim(), provider: status.provider, context };
      setReview({ payload, preview: await api.previewPanelChat(payload), confirmed: false });
    } catch (error) {
      setNotice(errorMessage(error));
      if (error instanceof ApiError && (error.status === 409 || error.status === 400)) await refreshStatus();
    } finally {
      setReviewing(false);
    }
  }, [status, missingKey, draft, busy, selected, taskId, messages, documentChoice, openBook, attachments, refreshStatus]);

  useEffect(() => {
    if (!previewRequested || !status?.configured || busy) return;
    setPreviewRequested(false);
    void previewMessage();
  }, [previewRequested, status, busy, previewMessage]);

  function chooseSuggestion(suggestion: (typeof SUGGESTIONS)[number]) {
    if (secondaryMenu.current) secondaryMenu.current.open = false;
    setDraft(suggestion.label);
    setSelected(suggestion.context);
    setTaskId("");
    setDocumentChoice(suggestion.context.includes("document") ? "open-pdf" : "");
    setAttachments([]);
    setNotice("");
    setReview(null);
    setPreviewRequested(true);
    messageField.current?.focus({ preventScroll: true });
  }

  async function send(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!status?.configured || missingKey || !review?.confirmed || busy) return;
    const { payload, preview } = review;
    const message = payload.message;
    setNotice("");
    setSending(true);
    try {
      const result = await api.panelChat(payload, preview.approval);
      setMessages((previous) => [
        ...previous,
        { id: tempId("panel-user"), role: "user", content: message, source: null, document_id: null, created_at: result.created_at },
        { id: tempId("panel-ai"), role: "assistant", content: result.reply, source: result.source, document_id: null, created_at: result.created_at },
      ]);
      setDraft("");
      setReview(null);
      messageField.current?.focus({ preventScroll: true });
    } catch (error) {
      setNotice(errorMessage(error));
      if (error instanceof ApiError && [400, 404, 409, 413].includes(error.status)) {
        setReview(null);
        if (error.status === 409 || error.status === 400) await refreshStatus();
      }
    } finally {
      setSending(false);
    }
  }

  const expression = celebrating && !reduceMotion ? "happy" : sending ? "thinking" : notice ? "surprised" : messages.length ? "happy" : "neutral";
  const orb = (size: "compact" | "floating") => (
    <CookieOrb size={size} reduceMotion={!animateOrb} speed={speed} outfit={outfit} expression={expression} />
  );

  return (
    <>
      <header className="relative z-10 flex min-h-12 shrink-0 items-center gap-1 border-b border-border/50 px-3 py-1 md:px-4">
        {messages.length > 0 && <div className="mr-2">{orb("compact")}</div>}
        <h2 className="min-w-0 flex-1 text-[15px] font-semibold">Cookie</h2>
        <details ref={secondaryMenu} className="group"
          onToggle={(event) => {
            if (event.currentTarget.open && contextMenu.current) contextMenu.current.open = false;
          }}>
          <summary aria-label="Opciones de Cookie"
            className="flex h-11 w-11 cursor-pointer list-none items-center justify-center rounded-[var(--ws-radius-control)] text-muted-foreground hover:bg-foreground/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring group-open:bg-foreground/5 md:h-8 md:w-8 [&::-webkit-details-marker]:hidden">
            <Ellipsis className="size-4" aria-hidden="true" />
          </summary>
          <div className="absolute inset-x-3 top-full ml-auto mt-1 max-h-[min(26rem,65dvh)] max-w-[22rem] overflow-auto overscroll-contain rounded-[var(--ws-radius-surface)] border border-border bg-background py-1 shadow-lg">
            <p className="px-4 py-2 text-xs text-muted-foreground">
              {status
                ? `Proveedor: ${PROVIDER_LABELS[status.provider] ?? status.provider}`
                : loadFailed ? "Proveedor no disponible" : "Consultando proveedor…"}
            </p>
            <CookieProgress userId={userId} outfit={outfit} />
            <details className="px-4 py-2">
              <summary className="cursor-pointer rounded-sm text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring">Sugerencias</summary>
              <ul className="mt-1">
                {SUGGESTIONS.filter(({ context }) => !context.includes("document") || openBook).map((suggestion) => (
                  <li key={suggestion.label}>
                    <Button type="button" variant="ghost" size="sm" disabled={busy}
                      onClick={() => chooseSuggestion(suggestion)} className="w-full justify-start whitespace-normal text-left">
                      {suggestion.label}
                    </Button>
                  </li>
                ))}
              </ul>
            </details>
          </div>
        </details>
        <Button type="button" variant="ghost" size="icon" aria-label="Cerrar panel de IA" onClick={onClose}
          className="rounded-[var(--ws-radius-control)] text-muted-foreground">
          <X className="size-4" aria-hidden="true" />
        </Button>
      </header>
      <div ref={scroll} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-5">
        {!messages.length && !sending && (
          <div className="flex min-h-full flex-col items-center justify-center gap-3 text-center">
            {orb("floating")}
            <div className="space-y-1">
              <p className="text-xl font-semibold leading-tight tracking-[-0.02em]">¿En qué puedo ayudarte?</p>
              <p className="text-sm text-muted-foreground">Tu asistente académico</p>
            </div>
          </div>
        )}
        <div aria-live="polite"
          className="space-y-3 [--studio-bubble-ai-bg:transparent] [--studio-bubble-ai-border:transparent] [&_.studio-bubble]:max-w-full [&_.studio-bubble-row-user>div]:max-w-[85%]">
          {messages.map((message) => <MessageBubble key={message.id} message={message} reduceMotion={!animateOrb} cookieOutfit={outfit} />)}
          {sending && <TypingBubble reduceMotion={!animateOrb} cookieOutfit={outfit} />}
        </div>
      </div>
      <form onSubmit={send} className="flex max-h-[75%] shrink-0 flex-col gap-2 border-t border-border/50 px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-4">
        {(settingsNeeded || loadFailed || notice || review) && (
          <div className="min-h-0 space-y-2 overflow-y-auto overscroll-contain px-1">
            {settingsNeeded ? (
              <p role="status" className="text-sm">
                {status.provider_block_reason ?? (missingKey ? "Falta tu clave de IA en Ajustes" : "Configura tu motor de IA en Ajustes.")}{" "}
                <Link className="underline underline-offset-4" href="/settings?tab=integrations" onClick={onClose}>
                  Abrir Ajustes de IA
                </Link>
              </p>
            ) : loadFailed ? (
              <p role="status" className="text-sm">No se pudo consultar el proveedor. Vuelve a abrir el panel.</p>
            ) : null}
            {notice && !(settingsNeeded && notice === "Falta tu clave de IA en Ajustes") && (
              <p role="alert" className="text-sm text-destructive">
                {notice}
                {notice === GEMINI_MODEL_UNAVAILABLE && (
                  <> <Link className="underline" href="/settings?tab=integrations" onClick={onClose}>Elegir otro modelo en Ajustes</Link></>
                )}
              </p>
            )}
            {review && (
              <section aria-labelledby="cookie-review-title" className="space-y-2 py-1 text-xs">
                <h3 ref={reviewHeading} id="cookie-review-title" tabIndex={-1}
                  className="rounded-sm text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring">
                  Revisión del envío
                </h3>
                <p className="break-words">
                  Destino: {PROVIDER_LABELS[review.preview.provider] ?? review.preview.provider} · Modelo: {review.preview.model}
                </p>
                <p className="text-muted-foreground">{review.preview.characters.toLocaleString("es")} caracteres de texto
                  {review.preview.image_bytes > 0 ? ` · ≈ ${Math.ceil(review.preview.image_bytes / 1024)} KB de imágenes` : ""}</p>
                {(review.preview.characters > 24_000 || review.preview.image_bytes > 2 * 1024 * 1024) && (
                  <p>El envío es grande. Puedes desmarcar elementos y revisarlo otra vez.</p>
                )}
                <div key={review.preview.approval} className="divide-y divide-border/50 rounded-[var(--ws-radius-control)] border border-border/50">
                  <details open className="p-2">
                    <summary className="cursor-pointer">Vista previa · Mensaje actual</summary>
                    <PreviewSection entries={review.preview.sections.message ?? []} />
                  </details>
                  {CONTEXT_ITEMS.map((item) => {
                    const entries = review.preview.sections[item];
                    if (!entries) return null;
                    return (
                      <details key={item} open className="p-2">
                        <summary className="cursor-pointer">Vista previa · {item === "tasks" && taskId ? "Tarea seleccionada" : CONTEXT_LABELS[item]}</summary>
                        <PreviewSection entries={entries} />
                      </details>
                    );
                  })}
                </div>
                <label className="flex min-h-8 cursor-pointer items-center gap-2 py-1 font-medium">
                  <input type="checkbox" className="size-4 shrink-0 accent-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring" checked={review.confirmed} disabled={busy}
                    onChange={(event) => setReview({ ...review, confirmed: event.target.checked })} />
                  Autorizo el envío del contenido revisado a este destino.
                </label>
              </section>
            )}
          </div>
        )}
        <div className="relative shrink-0 rounded-[var(--ws-radius-surface)] border border-border bg-background/80 p-1.5 focus-within:border-ring/60">
          <textarea
            ref={messageField}
            aria-label="Mensaje para la IA"
            rows={2}
            maxLength={4000}
            value={draft}
            onChange={(event) => { setDraft(event.target.value); setReview(null); setPreviewRequested(false); }}
            readOnly={busy}
            placeholder="Escribe tu mensaje"
            className="block w-full resize-none rounded-[var(--ws-radius-control)] bg-transparent px-2 py-1.5 text-base outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring md:text-sm"
          />
          {attachments.length > 0 && (
            <p className="mb-1 truncate px-2 text-xs text-muted-foreground" title={attachments.map((file) => file.name).join(", ")}>
              {attachments.map((file) => file.name).join(", ")}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-x-1 gap-y-1">
            <input ref={fileInput} hidden type="file" multiple accept="image/png,image/jpeg,image/webp"
              aria-label="Seleccionar imágenes" disabled={busy} onChange={pickAttachments} />
            <Button type="button" variant="ghost" size="icon" aria-label="Adjuntar imágenes" title="Adjuntar imágenes" disabled={busy}
              onClick={() => fileInput.current?.click()} className="rounded-[var(--ws-radius-control)] text-muted-foreground">
              <Paperclip className="size-4" aria-hidden="true" />
            </Button>
            <details ref={contextMenu} className="group"
              onToggle={(event) => {
                if (event.currentTarget.open && secondaryMenu.current) secondaryMenu.current.open = false;
              }}>
              <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1 rounded-[var(--ws-radius-control)] px-2 text-xs text-muted-foreground hover:bg-foreground/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring group-open:bg-foreground/5 md:min-h-8 [&::-webkit-details-marker]:hidden">
                Contexto
                <ChevronDown className="size-3.5 group-open:rotate-180" aria-hidden="true" />
              </summary>
              <div className="absolute inset-x-0 bottom-full z-10 mb-1 max-h-[min(18rem,40dvh)] overflow-auto overscroll-contain rounded-[var(--ws-radius-surface)] border border-border bg-background p-3 shadow-lg">
                <fieldset disabled={busy} className="space-y-1">
                  <legend className="mb-1 text-xs font-semibold">Contexto del envío</legend>
                  {CONTEXT_ITEMS.map((item) => (
                    <div key={item}>
                      <label className="flex min-h-8 cursor-pointer items-center gap-2 text-sm">
                        <input type="checkbox" className="size-4 shrink-0 accent-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring" checked={selected.includes(item)}
                          onChange={(event) => toggle(item, event.target.checked)} />
                        {item === "tasks" && taskId ? "Tarea seleccionada" : CONTEXT_LABELS[item]}
                      </label>
                      {item === "document" && selected.includes(item) && (
                        <select aria-label="Elegir documento o PDF" value={documentChoice}
                          onChange={(event) => { setDocumentChoice(event.target.value); setReview(null); setPreviewRequested(false); }}
                          className="mt-2 w-full rounded-lg border border-border bg-background p-2 text-sm">
                          <option value="">Elige un documento</option>
                          {openBook && <option value="open-pdf">PDF abierto · pág. {openBook.page}</option>}
                          {documentChoice && documentChoice !== "open-pdf" && !files?.some((file) => file.id === documentChoice) &&
                            <option value={documentChoice}>Documento seleccionado</option>}
                          {files?.filter((file) => COOKIE_DOCUMENT_EXTENSION.test(file.filename)).map((file) => (
                            <option key={file.id} value={file.id}>{file.filename}</option>
                          ))}
                        </select>
                      )}
                    </div>
                  ))}
                </fieldset>
              </div>
            </details>
            <Button type="button" variant="ghost" size="sm" className="ml-auto rounded-[var(--ws-radius-control)] px-2"
              onClick={() => void previewMessage()}
              disabled={!status?.configured || Boolean(missingKey) || !draft.trim() || busy}>
              {reviewing ? "Revisando…" : "Revisar envío"}
            </Button>
            <Button type="submit" size="icon" aria-label="Enviar mensaje" title="Enviar mensaje"
              className="rounded-[var(--ws-radius-control)] border border-transparent bg-foreground text-background shadow-none hover:bg-foreground/85 active:bg-foreground/75"
              disabled={!review?.confirmed || busy}>
              <Send className="size-4" aria-hidden="true" />
            </Button>
          </div>
        </div>
      </form>
    </>
  );
}
