"use client";

import "@/components/studio/studio-workspace.css";
import { StudioDocumentPanel } from "@/components/studio/studio-document-panel";
import { StudioAudioPanel } from "@/components/studio/studio-audio-panel";
import { StudioChatPanel } from "@/components/studio/studio-chat-panel";
import { StudioHeader } from "@/components/studio/studio-header";
import { StudioHistoryPanel } from "@/components/studio/studio-history-panel";
import { StudioSourcesPanel } from "@/components/studio/studio-sources-panel";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Sparkles, X } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { usePreferences } from "@/components/preferences-provider";
import { api, ApiError, tokenStore } from "@/lib/api";
import { getOpenBook, subscribeOpenBook, type OpenBookContext } from "@/lib/book-context";
import { COOKIE_OUTFIT_EVENT, getEquippedCookieRewards, XP_EVENT } from "@/lib/gamification";
import { MAX_ATTACHMENTS, MAX_PDF_PAGES, isSupportedAttachment, prepareAttachmentFile } from "@/lib/pdf-to-images";
import type { AiOutput, AssistantMessage, AssistantStatus, ChatAttachment, DocumentFile, PendingAction } from "@/lib/types";
import { cn } from "@/lib/utils";
import {
  buildAcademicModeContext,
  clearPendingStudioOperation,
  currentStudioUserKey,
  DEMO_DURATION_SECONDS,
  DEMO_TRANSCRIPT,
  attachmentPreviews,
  buildSegments,
  errorMessage,
  probeAudioDuration,
  readPendingStudioOperation,
  recognitionConstructor,
  slugify,
  tempId,
  writePendingStudioOperation,
  type AcademicModeId,
  type Kind,
  type PersistedStudioOperation,
  type SpeechRecognitionLike,
  type StudioMode,
} from "@/lib/studio";

function subscribeCookieOutfit(onChange: () => void) {
  const events = [COOKIE_OUTFIT_EVENT, XP_EVENT, "storage"];
  events.forEach((event) => window.addEventListener(event, onChange));
  return () => events.forEach((event) => window.removeEventListener(event, onChange));
}

type AssistantSend = {
  args: Parameters<typeof api.chat>;
  mode: "chat" | "document";
  token: string | null;
};

export function IAStudio({
  initialMode = "chat",
  embedded = false,
  onClose,
}: {
  initialMode?: StudioMode;
  /** Dentro del drawer: ocupa el alto del panel en vez de la ventana entera. */
  embedded?: boolean;
  onClose?: () => void;
}) {
  const chatScrollRef = useRef<HTMLDivElement>(null);
  const docScrollRef = useRef<HTMLDivElement>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const importInputRef = useRef<HTMLInputElement>(null);
  const docInputRef = useRef<HTMLInputElement>(null);
  const audioInputRef = useRef<HTMLInputElement>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordStartedAtRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const bookAbortRef = useRef<AbortController | null>(null);
  const sendLock = useRef(false);
  const confirmLock = useRef(false);
  const activeUserKeyRef = useRef<string | null>(currentStudioUserKey(tokenStore.get()));

  const [mode, setMode] = useState<StudioMode>(initialMode);
  const [academicMode, setAcademicMode] = useState<AcademicModeId>("general");
  const [isWideDesktop, setIsWideDesktop] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const { user } = useAuth();
  const { animationLevel, systemReducedMotion } = usePreferences();
  const reduceMotion = animationLevel === "reduced" || Boolean(systemReducedMotion);
  const studioUserId = user?.id ?? "";
  const readOutfit = useCallback(() => getEquippedCookieRewards(studioUserId).join(","), [studioUserId]);
  const outfitKey = useSyncExternalStore(subscribeCookieOutfit, readOutfit, () => "");
  const cookieOutfit = useMemo(() => (outfitKey ? outfitKey.split(",") : []), [outfitKey]);
  const [messages, setMessages] = useState<AssistantMessage[]>([]);
  const [docMessages, setDocMessages] = useState<AssistantMessage[]>([]);
  const [files, setFiles] = useState<DocumentFile[]>([]);
  const [outputs, setOutputs] = useState<AiOutput[]>([]);
  const [status, setStatus] = useState<AssistantStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const [retrySend, setRetrySend] = useState<AssistantSend | null>(null);
  const [recoverableOp, setRecoverableOp] = useState<PersistedStudioOperation | null>(null);
  const [checkingRecovery, setCheckingRecovery] = useState(false);

  const [chatInput, setChatInput] = useState("");
  const [docInput, setDocInput] = useState("");
  const [chatAttachments, setChatAttachments] = useState<ChatAttachment[]>([]);
  const [docAttachments, setDocAttachments] = useState<ChatAttachment[]>([]);
  const [attachingMode, setAttachingMode] = useState<"chat" | "document" | null>(null);
  const [sendingMode, setSendingMode] = useState<"chat" | "document" | null>(null);
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [pendingContext, setPendingContext] = useState<{
    mode: "chat" | "document";
    documentId: string | null;
  } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [clearDialogOpen, setClearDialogOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [listening, setListening] = useState(false);
  const [chatDocumentId, setChatDocumentId] = useState("");
  const [docId, setDocId] = useState("");
  const [uploadingDoc, setUploadingDoc] = useState(false);
  const [docDragging, setDocDragging] = useState(false);
  const [busyKind, setBusyKind] = useState<string | null>(null);
  const [openBook, setOpenBook] = useState<OpenBookContext | null>(null);
  const [useBookContext, setUseBookContext] = useState(true);
  const [extractingBook, setExtractingBook] = useState(false);
  const [changingModel, setChangingModel] = useState(false);

  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [audioText, setAudioText] = useState("");
  const [audioTitle, setAudioTitle] = useState("");
  const [audioDuration, setAudioDuration] = useState(0);
  const [audioLoading, setAudioLoading] = useState(false);
  const [audioDragging, setAudioDragging] = useState(false);
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [savingNotebook, setSavingNotebook] = useState(false);
  const [notebookSaved, setNotebookSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  const [summarizing, setSummarizing] = useState(false);
  const [summaryOutput, setSummaryOutput] = useState<AiOutput | null>(null);
  const [responsePulse, setResponsePulse] = useState(false);
  const responsePulseTimer = useRef<number | null>(null);

  const applyRecoveredResponse = useCallback(
    async (
      targetMode: "chat" | "document",
      documentId: string | null,
      response: import("@/lib/types").ChatResponse,
      userKey: string | null,
      messageId?: string,
    ) => {
      if (userKey !== currentStudioUserKey(tokenStore.get())) return;
      setPending(response.pending_action);
      if (response.pending_action) {
        const resolvedDocId = response.document_id ?? documentId ?? null;
        setPendingContext({ mode: targetMode, documentId: resolvedDocId });
        writePendingStudioOperation(userKey, {
          kind: "confirm",
          proposalId: response.pending_action.proposal_id,
          approve: null,
          mode: targetMode,
          documentId: resolvedDocId,
          tool: response.pending_action.tool,
          elementLabel:
            typeof response.pending_action.args?.elemento === "string"
              ? response.pending_action.args.elemento
              : null,
          startedAt: Date.now(),
        });
      } else {
        setPendingContext(null);
        clearPendingStudioOperation(userKey);
      }
      if (targetMode === "chat") {
        const history = await api.assistantMessages(120);
        if (userKey !== currentStudioUserKey(tokenStore.get())) return;
        setMessages(history);
      } else {
        const nextId = messageId || tempId("doc-rec");
        setDocMessages((current) => {
          if (
            current.some(
              (item) =>
                item.id === nextId ||
                (item.role === "assistant" &&
                  item.content === response.reply &&
                  item.created_at === response.created_at),
            )
          ) {
            return current;
          }
          return [
            ...current,
            {
              id: nextId,
              role: "assistant",
              content: response.reply,
              source: response.source,
              document_id: response.document_id ?? documentId,
              created_at: response.created_at || new Date().toISOString(),
            },
          ];
        });
      }
      markResponsePulse();
    },
    [],
  );

  const recoverOperation = useCallback(
    async (operation: PersistedStudioOperation, userKey: string) => {
      setCheckingRecovery(true);
      try {
        if (operation.kind === "chat") {
          const response = await api.assistantOperation(operation.requestId, operation.documentId);
          if (userKey !== currentStudioUserKey(tokenStore.get())) return;
          if (response.error_code === "ai_operation_interrupted") {
            clearPendingStudioOperation(userKey);
            setRecoverableOp(null);
            setNotice(response.reply);
            return;
          }
          setRecoverableOp(null);
          if (operation.mode === "document" && operation.documentId) {
            setMode("document");
            setDocId(operation.documentId);
          }
          await applyRecoveredResponse(
            operation.mode,
            operation.documentId,
            response,
            userKey,
            operation.requestId,
          );
          setNotice("Se ha recuperado el resultado del último envío.");
          return;
        }

        const proposal = await api.assistantProposal(operation.proposalId, operation.documentId);
        if (userKey !== currentStudioUserKey(tokenStore.get())) return;
        if (proposal.status === "pending" && proposal.pending_action) {
          if (operation.mode === "document" && operation.documentId) {
            setMode("document");
            setDocId(operation.documentId);
          }
          setPending(proposal.pending_action);
          setPendingContext({ mode: operation.mode, documentId: operation.documentId });
          setRecoverableOp(null);
          if (operation.approve !== null) {
            setNotice("La confirmación anterior no se completó. Pulsa de nuevo para confirmar o cancelar.");
          }
          return;
        }
        if (proposal.status === "decided" && proposal.response) {
          clearPendingStudioOperation(userKey);
          setRecoverableOp(null);
          setPending(null);
          setPendingContext(null);
          if (operation.mode === "document" && operation.documentId) {
            setMode("document");
            setDocId(operation.documentId);
          }
          await applyRecoveredResponse(operation.mode, operation.documentId, proposal.response, userKey);
          setNotice("Se ha recuperado el resultado de tu confirmación.");
        }
      } catch (error) {
        if (userKey !== currentStudioUserKey(tokenStore.get())) return;
        if (error instanceof ApiError) {
          if (error.status === 409) {
            setRecoverableOp(operation);
            setNotice(
              "El último envío sigue ejecutándose en el servidor. Pulsa «Comprobar estado» en unos segundos.",
            );
            return;
          }
          if (error.status === 404) {
            if (error.message === "Not Found") return;
            clearPendingStudioOperation(userKey);
            setRecoverableOp(null);
            if (operation.kind === "confirm") {
              setPending(null);
              setPendingContext(null);
            }
            if (operation.kind === "chat") {
              setNotice("El último envío no llegó al servidor. Escríbelo de nuevo si quieres enviarlo.");
            }
            return;
          }
          if (error.status === 410) {
            clearPendingStudioOperation(userKey);
            setRecoverableOp(null);
            if (operation.kind === "confirm") {
              setPending(null);
              setPendingContext(null);
            }
            setNotice(error.message);
            return;
          }
        }
        setRecoverableOp(operation);
        setNotice("No se pudo comprobar el estado de la operación pendiente. Pulsa «Comprobar estado».");
      } finally {
        setCheckingRecovery(false);
      }
    },
    [applyRecoveredResponse],
  );

  const load = useCallback(async () => {
    setLoading(true);
    const userKey = currentStudioUserKey(tokenStore.get());
    if (activeUserKeyRef.current !== userKey) {
      activeUserKeyRef.current = userKey;
      setRetrySend(null);
      setRecoverableOp(null);
      setPending(null);
      setPendingContext(null);
      setClearDialogOpen(false);
      setDocMessages([]);
      setNotice(null);
    }
    try {
      const [history, fileList, outputList, assistantStatus] = await Promise.all([
        api.assistantMessages(120),
        api.files(),
        api.studioOutputs(),
        api.assistantStatus(),
      ]);
      setMessages(history);
      setFiles(fileList);
      setOutputs(outputList);
      setStatus(assistantStatus);
      const persisted = readPendingStudioOperation(userKey);
      if (persisted && userKey) {
        await recoverOperation(persisted, userKey);
      }
    } catch (error) {
      setNotice(errorMessage(error));
    } finally {
      setLoading(false);
    }
  }, [recoverOperation]);

  useEffect(() => {
    void load();
  }, [load]);

  // El lector de la Biblioteca y este panel comparten el PDF abierto.
  useEffect(() => {
    setOpenBook(getOpenBook());
    return subscribeOpenBook(setOpenBook);
  }, []);

  useEffect(() => {
    if (embedded) {
      setIsWideDesktop(false);
      setHistoryOpen(false);
      setSourcesOpen(false);
      return;
    }
    const media = window.matchMedia("(min-width: 1280px)");
    const sync = (matches: boolean) => {
      setIsWideDesktop(matches);
      setHistoryOpen(matches);
      setSourcesOpen(matches);
    };
    sync(media.matches);
    const onChange = (event: MediaQueryListEvent) => sync(event.matches);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [embedded]);

  useEffect(() => {
    return () => bookAbortRef.current?.abort();
  }, []);

  useEffect(() => {
    const element = mode === "document" ? docScrollRef.current : chatScrollRef.current;
    if (!element) return;
    const hasContent =
      mode === "document"
        ? docMessages.length > 0 || pending !== null
        : messages.length > 0 || pending !== null;
    if (!hasContent) {
      element.scrollTop = 0;
      return;
    }
    element.scrollTo({ top: element.scrollHeight, behavior: "smooth" });
  }, [messages, docMessages, sendingMode, pending, mode]);

  useEffect(() => {
    if (!recording) {
      if (timerRef.current) clearInterval(timerRef.current);
      timerRef.current = null;
      return;
    }
    timerRef.current = setInterval(() => setSeconds((value) => value + 1), 1000);
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      timerRef.current = null;
    };
  }, [recording]);

  useEffect(() => {
    return () => {
      recognitionRef.current?.stop();
      mediaRecorderRef.current?.stop();
      mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
      if (responsePulseTimer.current) window.clearTimeout(responsePulseTimer.current);
    };
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    if (mode === "chat") url.searchParams.delete("mode");
    else url.searchParams.set("mode", mode);
    window.history.replaceState(null, "", `${url.pathname}${url.search}`);
  }, [mode]);

  const sourceFiles = useMemo(
    () => files.filter((file) => !outputs.some((output) => output.output_document_id === file.id)),
    [files, outputs],
  );

  const selectedDocument = useMemo(
    () => sourceFiles.find((file) => file.id === docId) ?? null,
    [sourceFiles, docId],
  );

  const audioSegments = useMemo(
    () => buildSegments(audioText, audioDuration || 240),
    [audioText, audioDuration],
  );

  useEffect(() => {
    if (mode !== "document") return;
    if (docId && !sourceFiles.some((file) => file.id === docId)) {
      setDocId("");
      setDocMessages([]);
      return;
    }
    if (!docId && sourceFiles[0]) setDocId(sourceFiles[0].id);
  }, [mode, docId, sourceFiles]);

  useEffect(() => {
    if (chatDocumentId && !sourceFiles.some((file) => file.id === chatDocumentId)) {
      setChatDocumentId("");
    }
  }, [chatDocumentId, sourceFiles]);

  function changeMode(next: StudioMode) {
    if (next === mode) return;
    if (mode === "audio") stopRecording();
    setMode(next);
    setNotice(null);
  }

  async function changeModel(model: string) {
    if (!status || status.provider === "local" || changingModel || model === status.model) return;
    setChangingModel(true);
    setNotice(null);
    try {
      const updated = await api.updateAiProfile({
        provider: status.provider, model, expected_provider: status.provider,
      });
      setStatus(updated);
      setNotice(`Modelo de IA actualizado: ${updated.model}`);
    } catch (error) {
      setNotice(errorMessage(error));
    } finally {
      setChangingModel(false);
    }
  }

  function toggleMicrophone(target: "chat" | "document") {
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }
    const Constructor = recognitionConstructor();
    if (!Constructor) {
      setNotice("Tu navegador no permite dictado por voz. Escribe tu pregunta.");
      return;
    }
    const recognition = new Constructor();
    recognition.lang = "es-ES";
    recognition.interimResults = false;
    recognition.continuous = false;
    recognition.onresult = (event) => {
      let transcript = "";
      for (let index = 0; index < event.results.length; index += 1) {
        transcript += event.results[index]?.[0]?.transcript ?? "";
      }
      const clean = transcript.trim();
      if (!clean) return;
      if (target === "document") {
        setDocInput((current) => `${current}${current ? " " : ""}${clean}`);
      } else {
        setChatInput((current) => `${current}${current ? " " : ""}${clean}`);
      }
    };
    recognition.onend = () => setListening(false);
    recognition.onerror = () => {
      setListening(false);
      setNotice("No se pudo escuchar el micrófono.");
    };
    recognitionRef.current = recognition;
    recognition.start();
    setListening(true);
  }

  async function attachFiles(
    files: FileList | File[] | null | undefined,
    target: "chat" | "document",
  ) {
    const list = files ? Array.from(files) : [];
    if (list.length === 0) return;

    const current = target === "chat" ? chatAttachments : docAttachments;
    const room = MAX_ATTACHMENTS - current.length;
    if (room <= 0) {
      setNotice(`Puedes adjuntar hasta ${MAX_ATTACHMENTS} imágenes por mensaje.`);
      return;
    }

    const supported = list.filter(isSupportedAttachment);
    const rejected = list.length - supported.length;
    const valid = supported.slice(0, room);
    const ignored = supported.length - valid.length;
    const warnings: string[] = [];
    if (ignored > 0) {
      warnings.push(
        `Se han ignorado ${ignored} archivo(s): el máximo es ${MAX_ATTACHMENTS} adjuntos por mensaje.`,
      );
    }
    if (rejected > 0) {
      warnings.push("Solo se admiten imágenes PNG, JPG, WEBP o PDF.");
    }
    if (valid.length === 0) {
      if (warnings.length > 0) setNotice(warnings.join(" "));
      return;
    }

    setAttachingMode(target);
    setNotice(warnings.length > 0 ? warnings.join(" ") : null);
    try {
      const prepared: ChatAttachment[] = [];
      for (const file of valid) {
        prepared.push(...(await prepareAttachmentFile(file)));
      }

      const next = prepared.slice(0, room);
      if (prepared.length > room) {
        warnings.push(
          `Se han añadido los primeros ${room} adjuntos: el máximo es ${MAX_ATTACHMENTS} por mensaje.`,
        );
      } else {
        const truncated = new Set(
          prepared
            .filter((item) => item.total_pages && item.total_pages > MAX_PDF_PAGES)
            .map((item) => item.name),
        );
        if (truncated.size > 0) {
          const names = [...truncated].map((name) => `«${name}»`).join(" y ");
          warnings.push(
            `Se han añadido las primeras ${MAX_PDF_PAGES} páginas de ${names}.`,
          );
        }
      }
      setNotice(warnings.length > 0 ? warnings.join(" ") : null);
      if (next.length === 0) return;

      if (target === "chat") {
        setChatAttachments((previous) => [...previous, ...next]);
      } else {
        setDocAttachments((previous) => [...previous, ...next]);
      }
    } catch (error) {
      setNotice(errorMessage(error));
    } finally {
      setAttachingMode(null);
    }
  }

  function removeAttachment(target: "chat" | "document", index: number) {
    const setter = target === "chat" ? setChatAttachments : setDocAttachments;
    setter((current) => current.filter((_, position) => position !== index));
  }

  /** Destello breve del fondo cuando la IA termina de responder. */
  function markResponsePulse() {
    setResponsePulse(true);
    if (responsePulseTimer.current) window.clearTimeout(responsePulseTimer.current);
    responsePulseTimer.current = window.setTimeout(() => setResponsePulse(false), 1800);
  }

  async function sendChat(override?: string) {
    if (pending !== null || confirming) {
      setNotice("Confirma o cancela la acción pendiente antes de enviar otro mensaje.");
      return;
    }
    if (clearing) return;
    const content = (override ?? chatInput).trim();
    const attachments = chatAttachments;
    if ((!content && attachments.length === 0) || sendLock.current) return;
    sendLock.current = true;
    const token = tokenStore.get();
    const userKey = currentStudioUserKey(token);
    let request: AssistantSend | null = null;
    setRetrySend(null);
    setRecoverableOp(null);

    const optimistic: AssistantMessage = {
      id: tempId("temp"),
      role: "user",
      content,
      source: null,
      document_id: chatDocumentId || null,
      attachments: attachmentPreviews(attachments),
      created_at: new Date().toISOString(),
    };
    setMessages((current) => [...current, optimistic]);
    setChatInput("");
    setChatAttachments([]);
    setSendingMode("chat");
    setNotice(null);

    // Contexto invisible: el texto se extrae en el navegador y viaja al modelo
    // en un campo aparte, así ni la burbuja ni el historial guardado lo muestran.
    let pageContext: string | null = null;
    let pageContextLabel: string | null = null;
    const book = openBook;
    const abort = book && useBookContext ? new AbortController() : null;
    let abortTimer: ReturnType<typeof setTimeout> | null = null;

    try {
      if (book && abort) {
        bookAbortRef.current = abort;
        abortTimer = setTimeout(() => abort.abort(), 20_000);
        setExtractingBook(true);
        try {
          const { extractBookText } = await import("@/lib/book-text");
          const extracted = await extractBookText(book, { signal: abort.signal });
          if (extracted.hasText) {
            pageContext = extracted.text;
            const chapter = extracted.chapterTitle
              ? `«${extracted.chapterTitle}» · `
              : "";
            pageContextLabel = `${extracted.bookTitle} · ${chapter}págs. ${extracted.startPage}-${extracted.endPage}`;
          } else {
            setNotice(
              "Este PDF no tiene texto seleccionable (parece escaneado). Adjunta la página como imagen para que la IA pueda leerla.",
            );
          }
        } catch (error) {
          setNotice(
            abort.signal.aborted
              ? "La lectura del PDF tardó demasiado: he enviado tu pregunta sin el texto."
              : `No se pudo leer el PDF: ${errorMessage(error)}`,
          );
        } finally {
          if (abortTimer) clearTimeout(abortTimer);
          if (bookAbortRef.current === abort) bookAbortRef.current = null;
          setExtractingBook(false);
        }
      }

      if (token !== tokenStore.get()) return;
      const modeContext = buildAcademicModeContext(academicMode, pageContext, pageContextLabel);
      const requestId = crypto.randomUUID();
      request = {
        args: [
          requestId,
          content,
          chatDocumentId || null,
          attachments,
          modeContext.pageContext,
          modeContext.pageContextLabel,
        ],
        mode: "chat",
        token,
      };
      writePendingStudioOperation(userKey, {
        kind: "chat",
        requestId,
        mode: "chat",
        documentId: chatDocumentId || null,
        startedAt: Date.now(),
      });
      await deliver(request);
    } catch (error) {
      setMessages((current) => current.filter((message) => message.id !== optimistic.id));
      if (token === tokenStore.get()) {
        if (!rememberRetry(request, error)) {
          setChatInput(content);
          setChatAttachments(attachments);
        }
      }
    } finally {
      sendLock.current = false;
      setSendingMode(null);
    }
  }

  function askAboutBook(prompt: string) {
    if (pending !== null || confirming) {
      setNotice("Confirma o cancela la acción pendiente antes de enviar otro mensaje.");
      return;
    }
    if (sendingMode !== null || clearing) return;
    void sendChat(prompt);
  }

  async function sendDocument() {
    if (pending !== null || confirming) {
      setNotice("Confirma o cancela la acción pendiente antes de enviar otro mensaje.");
      return;
    }
    if (clearing) return;
    const content = docInput.trim();
    const attachments = docAttachments;
    if ((!content && attachments.length === 0) || !docId || sendLock.current) return;
    sendLock.current = true;
    const token = tokenStore.get();
    const userKey = currentStudioUserKey(token);
    const requestId = crypto.randomUUID();
    const request: AssistantSend = {
      args: [requestId, content, docId, attachments],
      mode: "document",
      token,
    };
    setRetrySend(null);
    setRecoverableOp(null);
    writePendingStudioOperation(userKey, {
      kind: "chat",
      requestId,
      mode: "document",
      documentId: docId,
      startedAt: Date.now(),
    });
    const optimistic: AssistantMessage = {
      id: tempId("doc"),
      role: "user",
      content,
      source: null,
      document_id: docId,
      attachments: attachmentPreviews(attachments),
      created_at: new Date().toISOString(),
    };
    setDocMessages((current) => [...current, optimistic]);
    setDocInput("");
    setDocAttachments([]);
    setSendingMode("document");
    setNotice(null);
    try {
      await deliver(request);
    } catch (error) {
      setDocMessages((current) => current.filter((message) => message.id !== optimistic.id));
      if (request.token === tokenStore.get() && !rememberRetry(request, error)) {
        setDocInput(content);
        setDocAttachments(attachments);
      }
    } finally {
      sendLock.current = false;
      setSendingMode(null);
    }
  }

  function rememberRetry(request: AssistantSend | null, error: unknown) {
    setNotice(errorMessage(error));
    const retryable = Boolean(
      request && (
        !(error instanceof ApiError) || error.status === 0 || error.status === 409 || error.status >= 500
      ),
    );
    setRetrySend(retryable ? request : null);
    if (!retryable && request) {
      clearPendingStudioOperation(currentStudioUserKey(request.token));
      setRecoverableOp(null);
    }
    return retryable;
  }

  async function deliver(request: AssistantSend) {
    const response = await api.chat(...request.args);
    if (request.token !== tokenStore.get()) return;
    if (!response || typeof response.reply !== "string") {
      throw new Error("La respuesta se recibió incompleta. Puedes recuperar el resultado del mismo envío.");
    }
    const userKey = currentStudioUserKey(request.token);
    await applyRecoveredResponse(
      request.mode,
      request.args[2] ?? null,
      response,
      userKey,
      request.args[0],
    );
  }

  async function retryLastSend() {
    if (!retrySend || sendLock.current || clearing || pending !== null || confirming || retrySend.token !== tokenStore.get()) return;
    sendLock.current = true;
    setSendingMode(retrySend.mode);
    setRetrySend(null);
    setNotice(null);
    try {
      await deliver(retrySend);
    } catch (error) {
      if (retrySend.token === tokenStore.get()) rememberRetry(retrySend, error);
    } finally {
      sendLock.current = false;
      setSendingMode(null);
    }
  }

  async function confirmPending(approve: boolean) {
    if (!pending || confirmLock.current) return;
    confirmLock.current = true;
    const token = tokenStore.get();
    const userKey = currentStudioUserKey(token);
    const targetMode: "chat" | "document" =
      pendingContext?.mode ?? (mode === "document" ? "document" : "chat");
    const activeDocumentId = pendingContext
      ? pendingContext.documentId
      : targetMode === "document"
        ? docId || null
        : chatDocumentId || null;
    writePendingStudioOperation(userKey, {
      kind: "confirm",
      proposalId: pending.proposal_id,
      approve,
      mode: targetMode,
      documentId: activeDocumentId,
      tool: pending.tool,
      elementLabel: typeof pending.args?.elemento === "string" ? pending.args.elemento : null,
      startedAt: Date.now(),
    });
    setConfirming(true);
    setNotice(null);
    try {
      const result = await api.confirmAction(pending.proposal_id, approve);
      if (token !== tokenStore.get()) return;
      if (!result || typeof result.reply !== "string") {
        throw new Error("La confirmación se recibió incompleta. Vuelve a pulsar la misma opción para recuperar el resultado.");
      }
      clearPendingStudioOperation(userKey);
      setRecoverableOp(null);
      setPending(null);
      setPendingContext(null);
      if (targetMode === "document") {
        setDocMessages((current) => [
          ...current,
          {
            id: tempId("doc-confirm"),
            role: "assistant",
            content: result.reply,
            source: result.source,
            document_id: result.document_id,
            created_at: result.created_at || new Date().toISOString(),
          },
        ]);
      } else {
        const history = await api.assistantMessages(120);
        if (token !== tokenStore.get()) return;
        setMessages(history);
      }
      markResponsePulse();
    } catch (error) {
      if (token === tokenStore.get()) {
        if (error instanceof ApiError && (error.status === 404 || error.status === 410)) {
          clearPendingStudioOperation(userKey);
          setRecoverableOp(null);
          setPending(null);
          setPendingContext(null);
        }
        setNotice(errorMessage(error));
      }
    } finally {
      confirmLock.current = false;
      setConfirming(false);
    }
  }

  const hasPendingOperation =
    sendingMode !== null ||
    confirming ||
    pending !== null ||
    retrySend !== null ||
    recoverableOp !== null ||
    checkingRecovery ||
    summarizing ||
    busyKind !== null ||
    audioLoading;

  useEffect(() => {
    if (hasPendingOperation) setClearDialogOpen(false);
  }, [hasPendingOperation]);

  useEffect(() => {
    if (!clearDialogOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setClearDialogOpen(false);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [clearDialogOpen]);

  function requestClearChat() {
    if (clearing || !hasConversation || hasPendingOperation) return;
    if (readPendingStudioOperation(currentStudioUserKey(tokenStore.get()))) {
      setNotice("No se puede limpiar el historial mientras hay una operación de IA pendiente.");
      return;
    }
    setClearDialogOpen(true);
  }

  async function clearChat() {
    if (clearing || hasPendingOperation) return;
    if (readPendingStudioOperation(currentStudioUserKey(tokenStore.get()))) {
      setClearDialogOpen(false);
      setNotice("No se puede limpiar el historial mientras hay una operación de IA pendiente.");
      return;
    }
    setClearDialogOpen(false);
    setClearing(true);
    try {
      await api.clearAssistant();
      clearPendingStudioOperation(currentStudioUserKey(tokenStore.get()));
      setRetrySend(null);
      setRecoverableOp(null);
      setMessages([]);
      setDocMessages([]);
      setChatAttachments([]);
      setDocAttachments([]);
      setPending(null);
      setPendingContext(null);
      setNotice(null);
    } catch (error) {
      setNotice(errorMessage(error));
    } finally {
      setClearing(false);
    }
  }

  async function exportChat() {
    if (exporting) return;
    setExporting(true);
    setNotice(null);
    try {
      const history = await api.assistantExport();
      const payload = {
        app: "Academic Autopilot",
        kind: "assistant-chat",
        version: 1,
        exported_at: new Date().toISOString(),
        messages: history.map((message) => ({
          role: message.role,
          content: message.content,
          created_at: message.created_at,
        })),
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `chat-ia-studio-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    } catch (error) {
      setNotice(errorMessage(error));
    } finally {
      setExporting(false);
    }
  }

  async function importChat(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setImporting(true);
    setNotice(null);
    try {
      const parsed: unknown = JSON.parse(await file.text());
      const rawList = Array.isArray(parsed)
        ? parsed
        : ((parsed as { messages?: unknown }).messages ?? []);
      if (!Array.isArray(rawList) || rawList.length === 0) {
        setNotice("El archivo no contiene mensajes compatibles.");
        return;
      }
      const imported = rawList
        .map((item) => {
          const raw = item as { role?: unknown; content?: unknown; created_at?: unknown };
          const role =
            raw.role === "assistant" ? "assistant" : raw.role === "user" ? "user" : null;
          if (!role || typeof raw.content !== "string" || !raw.content.trim()) return null;
          return {
            role,
            content: raw.content.slice(0, 8000),
            created_at: typeof raw.created_at === "string" ? raw.created_at : null,
          };
        })
        .filter(
          (item): item is { role: string; content: string; created_at: string | null } =>
            item !== null,
        )
        .slice(0, 2000);
      if (imported.length === 0) {
        setNotice("El archivo no contiene mensajes compatibles.");
        return;
      }
      await api.assistantImport(imported);
      setMessages(await api.assistantMessages(120));
      setNotice(`Importados ${imported.length} mensajes.`);
    } catch (error) {
      if (error instanceof SyntaxError) {
        setNotice("El archivo no es un chat válido (JSON).");
      } else {
        setNotice(errorMessage(error));
      }
    } finally {
      setImporting(false);
    }
  }

  function selectDocument(id: string) {
    setDocId(id);
    setDocMessages([]);
    setNotice(null);
  }

  async function uploadDocument(file: File | null | undefined) {
    if (!file || uploadingDoc) return;
    setUploadingDoc(true);
    setNotice(null);
    try {
      const uploaded = await api.uploadFile(file);
      const fileList = await api.files();
      setFiles(fileList);
      const preserveContext =
        pending !== null || confirming || sendingMode !== null || recoverableOp !== null;
      if (preserveContext) {
        setNotice(`«${uploaded.filename}» añadido a Fuentes sin alterar la operación pendiente.`);
      } else {
        setDocId(uploaded.id);
        if (mode === "chat") setChatDocumentId(uploaded.id);
        setDocMessages([]);
        setNotice(`«${uploaded.filename}» listo. Pregúntame lo que quieras sobre él.`);
      }
    } catch (error) {
      setNotice(errorMessage(error));
    } finally {
      setUploadingDoc(false);
    }
  }

  async function generate(kind: Kind, targetDocId?: string) {
    const activeDocId = targetDocId ?? docId;
    if (!activeDocId || busyKind !== null) return;
    setBusyKind(`${activeDocId}:${kind}`);
    setNotice(null);
    try {
      const output = await api.generateStudio(activeDocId, kind);
      setNotice(`Generado: ${output.title}`);
      const [fileList, outputList] = await Promise.all([api.files(), api.studioOutputs()]);
      setFiles(fileList);
      setOutputs(outputList);
      setDocMessages((current) => [
        ...current,
        {
          id: tempId("doc-studio"),
          role: "assistant",
          content: `He generado «${output.title}». Puedes descargarlo en PDF o Word desde el panel de documentos.`,
          source: "studio",
          document_id: output.output_document_id,
          created_at: new Date().toISOString(),
        },
      ]);
    } catch (error) {
      setNotice(errorMessage(error));
    } finally {
      setBusyKind(null);
    }
  }

  async function removeOutput(id: string) {
    setNotice(null);
    try {
      await api.deleteStudioOutput(id);
      setOutputs(await api.studioOutputs());
    } catch (error) {
      setNotice(errorMessage(error));
    }
  }

  function downloadPdf(output: AiOutput) {
    if (!output.output_document_id) return;
    void api
      .downloadFile(output.output_document_id, `${output.title}.pdf`)
      .catch((error) => setNotice(errorMessage(error)));
  }

  function downloadWord(output: AiOutput) {
    void api
      .downloadStudioWord(output.id, `${output.title}.docx`)
      .catch((error) => setNotice(errorMessage(error)));
  }

  function chooseAudio(next: File | null) {
    setAudioFile(next);
    setAudioText("");
    setAudioTitle("");
    setAudioDuration(0);
    setNotebookSaved(false);
    setSummaryOutput(null);
    setNotice(null);
    if (next) {
      void probeAudioDuration(next).then((duration) => {
        if (duration > 0) setAudioDuration(duration);
      });
    }
  }

  async function transcribeAudio(target?: File, durationHint?: number) {
    const file = target ?? audioFile;
    if (!file) {
      setNotice("Selecciona primero un archivo de audio.");
      return;
    }
    setAudioLoading(true);
    setNotice(null);
    setAudioText("");
    setNotebookSaved(false);
    setSummaryOutput(null);
    try {
      const result = await api.transcribe(file);
      setAudioFile(file);
      setAudioText(result.text);
      setAudioTitle(
        `Clase transcrita ${new Date().toLocaleDateString("es-ES", {
          day: "2-digit",
          month: "2-digit",
        })}`,
      );
      let duration = durationHint ?? audioDuration;
      if (!duration) duration = await probeAudioDuration(file);
      setAudioDuration(duration || 240);
      setNotice("Transcripción lista. Revísala, guárdala o resúmela con IA.");
    } catch (error) {
      setNotice(errorMessage(error));
    } finally {
      setAudioLoading(false);
    }
  }

  async function startRecording() {
    if (recording) return;
    setNotice(null);
    setAudioText("");
    setAudioFile(null);
    setAudioDuration(0);
    setNotebookSaved(false);
    setSummaryOutput(null);
    setSeconds(0);
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === "undefined"
    ) {
      setNotice("Tu navegador no permite grabar audio. Sube un archivo en su lugar.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      audioChunksRef.current = [];
      const candidates = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"];
      const mimeType = candidates.find(
        (type) =>
          typeof MediaRecorder.isTypeSupported !== "function" ||
          MediaRecorder.isTypeSupported(type),
      );
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      mediaRecorderRef.current = recorder;
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) audioChunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        const type = recorder.mimeType || mimeType || "audio/webm";
        const blob = new Blob(audioChunksRef.current, { type });
        const extension = type.includes("mp4") ? "m4a" : "webm";
        const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
        const file = new File([blob], `grabacion-${stamp}.${extension}`, { type });
        audioChunksRef.current = [];
        mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
        mediaStreamRef.current = null;
        mediaRecorderRef.current = null;
        const finalSeconds = Math.max(
          1,
          Math.round((Date.now() - recordStartedAtRef.current) / 1000),
        );
        setRecording(false);
        setSeconds(finalSeconds);
        setAudioFile(file);
        setAudioDuration(finalSeconds);
        void transcribeAudio(file, finalSeconds);
      };
      recordStartedAtRef.current = Date.now();
      recorder.start();
      setRecording(true);
    } catch {
      setNotice("No se pudo acceder al micrófono. Revisa los permisos o sube un archivo.");
    }
  }

  function stopRecording() {
    const recorder = mediaRecorderRef.current;
    if (!recorder || recorder.state === "inactive") {
      setRecording(false);
      mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
      return;
    }
    recorder.stop();
  }

  function loadDemoTranscript() {
    setAudioFile(null);
    setAudioText(DEMO_TRANSCRIPT);
    setAudioTitle(
      `Clase de ejemplo ${new Date().toLocaleDateString("es-ES", {
        day: "2-digit",
        month: "2-digit",
      })}`,
    );
    setAudioDuration(DEMO_DURATION_SECONDS);
    setNotebookSaved(false);
    setSummaryOutput(null);
    setNotice("Transcripción de ejemplo cargada. Puedes guardarla o resumirla con IA.");
  }

  async function saveNotebook() {
    if (!audioText.trim() || savingNotebook) return;
    setSavingNotebook(true);
    setNotice(null);
    try {
      const title = audioTitle.trim() || "Clase transcrita";
      await api.createNotebook({
        title,
        color: "#0066FF",
        content: `# ${title}\n\n${audioText}`,
      });
      setNotebookSaved(true);
      setNotice("Guardado en Cuadernos.");
    } catch (error) {
      setNotice(errorMessage(error));
    } finally {
      setSavingNotebook(false);
    }
  }

  async function copyText() {
    try {
      await navigator.clipboard.writeText(audioText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setNotice("No se pudo copiar al portapapeles.");
    }
  }

  async function summarizeTranscript() {
    const text = audioText.trim();
    if (!text || summarizing) return;
    setSummarizing(true);
    setNotice(null);
    try {
      const title = audioTitle.trim() || "Transcripción de clase";
      const file = new File([`# ${title}\n\n${text}`], `${slugify(title)}.txt`, {
        type: "text/plain",
      });
      const uploaded = await api.uploadFile(file);
      const output = await api.generateStudio(uploaded.id, "summary");
      setSummaryOutput(output);
      const [fileList, outputList] = await Promise.all([api.files(), api.studioOutputs()]);
      setFiles(fileList);
      setOutputs(outputList);
      setNotice("Resumen generado. Puedes descargarlo en PDF o Word.");
    } catch (error) {
      setNotice(errorMessage(error));
    } finally {
      setSummarizing(false);
    }
  }

  const sendingChat = sendingMode === "chat";
  const sendingDocument = sendingMode === "document";
  const hasConversation = messages.length > 0 || docMessages.length > 0;
  const aiState: "idle" | "thinking" | "responding" =
    sendingMode !== null || confirming || summarizing || busyKind !== null || audioLoading
      ? "thinking"
      : responsePulse
        ? "responding"
        : "idle";
  const isOverlayPanels = embedded || !isWideDesktop;
  const sourcesCount = sourceFiles.length + (openBook ? 1 : 0);

  function scrollToMessage(id: string) {
    if (typeof document === "undefined") return;
    const target = document.getElementById(`studio-msg-${id}`);
    target?.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "center" });
  }

  function toggleHistoryPanel() {
    setHistoryOpen((open) => {
      const next = !open;
      if (next && isOverlayPanels) setSourcesOpen(false);
      return next;
    });
  }

  function toggleSourcesPanel() {
    setSourcesOpen((open) => {
      const next = !open;
      if (next && isOverlayPanels) setHistoryOpen(false);
      return next;
    });
  }

  const pendingTargetMode = pendingContext?.mode ?? "chat";
  const chatPending = pending && pendingTargetMode === "chat" ? pending : null;
  const documentPending = pending && pendingTargetMode === "document" ? pending : null;
  const pendingInOtherMode = Boolean(pending && mode !== pendingTargetMode);
  const sendBlocked = Boolean(pending) || confirming || clearing;
  const sendBlockedMessage =
    pending || confirming
      ? "Confirma o cancela la acción pendiente antes de enviar otro mensaje."
      : clearing
        ? "Limpiando el historial…"
        : null;

  return (
    <div
      className={cn(
        "studio-shell min-w-0",
        embedded && "studio-shell-embedded",
      )}
    >
      <div className="studio-workspace" data-ai-state={aiState}>
        {historyOpen && (
          <StudioHistoryPanel
            messages={messages}
            mode={mode}
            onChangeMode={changeMode}
            onSelectMessage={scrollToMessage}
            onRequestClearChat={requestClearChat}
            clearing={clearing}
            clearDisabled={hasPendingOperation}
            hasConversation={hasConversation}
            importInputRef={importInputRef}
            importing={importing}
            onExportChat={exportChat}
            exporting={exporting}
            onClose={() => setHistoryOpen(false)}
            isOverlay={isOverlayPanels}
          />
        )}

        <div className="studio-main">
          <StudioHeader
            status={status}
            userId={user?.id}
            changingModel={changingModel}
            changeModel={changeModel}
            embedded={embedded}
            aiState={aiState}
            mode={mode}
            onChangeMode={changeMode}
            historyOpen={historyOpen}
            onToggleHistory={toggleHistoryPanel}
            sourcesOpen={sourcesOpen}
            onToggleSources={toggleSourcesPanel}
            sourcesCount={sourcesCount}
            importInputRef={importInputRef}
            importChat={importChat}
            importing={importing}
            exportChat={exportChat}
            messages={messages}
            exporting={exporting}
            onRequestClearChat={requestClearChat}
            clearing={clearing}
            clearDisabled={hasPendingOperation}
            hasConversation={hasConversation}
            onClose={onClose}
          />

          {pendingInOtherMode && (
            <div className="studio-banner studio-banner-warn" role="status">
              <span className="min-w-0 flex-1">
                Tienes una confirmación de acción pendiente en{" "}
                {pendingTargetMode === "document" ? "Documentos" : "el chat tutor"}.
              </span>
              <button
                type="button"
                onClick={() => {
                  if (pendingTargetMode === "document" && pendingContext?.documentId) {
                    setDocId(pendingContext.documentId);
                  }
                  setMode(pendingTargetMode);
                }}
                className="studio-btn h-7 shrink-0 px-2.5 text-[11.5px]"
              >
                Ver confirmación pendiente
              </button>
            </div>
          )}

          {status && !status.configured && (
            <div className="studio-banner studio-banner-warn" role="status">
              <Sparkles className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.6} />
              <span>
                La IA no está configurada.{" "}
                <Link href="/settings" className="font-semibold underline underline-offset-2">
                  Elige un motor en Ajustes
                </Link>{" "}
                para respuestas reales; mientras tanto uso el motor local de reglas.
              </span>
            </div>
          )}

          {notice && (
            <div className="studio-banner" role="status">
              <span className="min-w-0 flex-1">{notice}</span>
              {retrySend && (
                <button
                  type="button"
                  onClick={() => void retryLastSend()}
                  disabled={sendingMode !== null}
                  className="studio-btn h-7 shrink-0 px-2.5 text-[11.5px]"
                >
                  Reintentar el mismo envío
                </button>
              )}
              {!retrySend && recoverableOp && (
                <button
                  type="button"
                  onClick={() => {
                    const userKey = currentStudioUserKey(tokenStore.get());
                    if (userKey) void recoverOperation(recoverableOp, userKey);
                  }}
                  disabled={checkingRecovery || sendingMode !== null}
                  className="studio-btn h-7 shrink-0 px-2.5 text-[11.5px]"
                >
                  {checkingRecovery ? "Comprobando…" : "Comprobar estado"}
                </button>
              )}
              <button
                type="button"
                onClick={() => setNotice(null)}
                aria-label="Cerrar aviso"
                className="studio-icon-btn h-6 w-6"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {mode === "chat" && (
            <StudioChatPanel
              chatScrollRef={chatScrollRef}
              embedded={embedded}
              loading={loading}
              messages={messages}
              pending={chatPending}
              setChatInput={setChatInput}
              status={status}
              sendingChat={sendingChat}
              confirming={confirming}
              confirmPending={confirmPending}
              openBook={openBook}
              useBookContext={useBookContext}
              setUseBookContext={setUseBookContext}
              askAboutBook={askAboutBook}
              sourceFiles={sourceFiles}
              chatDocumentId={chatDocumentId}
              setChatDocumentId={setChatDocumentId}
              chatInput={chatInput}
              sendChat={sendChat}
              listening={listening}
              toggleMicrophone={toggleMicrophone}
              chatAttachments={chatAttachments}
              attachFiles={attachFiles}
              removeAttachment={removeAttachment}
              attachingMode={attachingMode}
              academicMode={academicMode}
              onSelectAcademicMode={setAcademicMode}
              onOpenTool={changeMode}
              reduceMotion={reduceMotion}
              cookieOutfit={cookieOutfit}
              aiState={aiState}
              sendBlocked={sendBlocked}
              sendBlockedMessage={sendBlockedMessage}
            />
          )}

          {mode === "audio" && (
            <StudioAudioPanel
              audioInputRef={audioInputRef}
              setAudioDragging={setAudioDragging}
              chooseAudio={chooseAudio}
              audioDragging={audioDragging}
              audioLoading={audioLoading}
              audioFile={audioFile}
              transcribeAudio={transcribeAudio}
              recording={recording}
              seconds={seconds}
              stopRecording={stopRecording}
              startRecording={startRecording}
              loadDemoTranscript={loadDemoTranscript}
              audioText={audioText}
              audioTitle={audioTitle}
              setAudioTitle={setAudioTitle}
              audioDuration={audioDuration}
              audioSegments={audioSegments}
              copyText={copyText}
              copied={copied}
              saveNotebook={saveNotebook}
              savingNotebook={savingNotebook}
              notebookSaved={notebookSaved}
              summarizeTranscript={summarizeTranscript}
              summarizing={summarizing}
              summaryOutput={summaryOutput}
              downloadPdf={downloadPdf}
              downloadWord={downloadWord}
            />
          )}

          {mode === "document" && (
            <StudioDocumentPanel
              docInputRef={docInputRef}
              uploadingDoc={uploadingDoc}
              setDocDragging={setDocDragging}
              uploadDocument={uploadDocument}
              docDragging={docDragging}
              sourceFiles={sourceFiles}
              docId={docId}
              selectDocument={selectDocument}
              loading={loading}
              selectedDocument={selectedDocument}
              busyKind={busyKind}
              generate={generate}
              outputs={outputs}
              removeOutput={removeOutput}
              downloadPdf={downloadPdf}
              downloadWord={downloadWord}
              setDocMessages={setDocMessages}
              setPending={setPending}
              docMessages={docMessages}
              docScrollRef={docScrollRef}
              pending={documentPending}
              setDocInput={setDocInput}
              sendingDocument={sendingDocument}
              confirming={confirming}
              confirmPending={confirmPending}
              docInput={docInput}
              sendDocument={sendDocument}
              listening={listening}
              toggleMicrophone={toggleMicrophone}
              docAttachments={docAttachments}
              attachFiles={attachFiles}
              removeAttachment={removeAttachment}
              attachingMode={attachingMode}
              embedded={embedded}
              reduceMotion={reduceMotion}
              cookieOutfit={cookieOutfit}
              sendBlocked={sendBlocked}
              sendBlockedMessage={sendBlockedMessage}
            />
          )}
        </div>

        {mode === "chat" && sourcesOpen && (
          <StudioSourcesPanel
            docInputRef={docInputRef}
            uploadingDoc={uploadingDoc}
            docDragging={docDragging}
            setDocDragging={setDocDragging}
            uploadDocument={uploadDocument}
            sourceFiles={sourceFiles}
            activeDocumentId={chatDocumentId}
            onSelectSource={setChatDocumentId}
            loading={loading}
            openBook={openBook}
            useBookContext={useBookContext}
            setUseBookContext={setUseBookContext}
            askAboutBook={askAboutBook}
            sendingChat={sendingChat}
            sendBlocked={sendBlocked}
            busyKind={busyKind}
            generate={generate}
            outputs={outputs}
            removeOutput={removeOutput}
            downloadPdf={downloadPdf}
            downloadWord={downloadWord}
            onClose={() => setSourcesOpen(false)}
            isOverlay={isOverlayPanels}
          />
        )}
      </div>

      {clearDialogOpen && (
        <div
          className="studio-modal-overlay"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="studio-clear-dialog-title"
          aria-describedby="studio-clear-dialog-desc"
          onClick={() => setClearDialogOpen(false)}
        >
          <div
            className="studio-dialog w-full max-w-[400px] p-5"
            onClick={(event) => event.stopPropagation()}
          >
            <h2
              id="studio-clear-dialog-title"
              className="text-[15px] font-semibold text-foreground"
            >
              Limpiar conversación
            </h2>
            <p
              id="studio-clear-dialog-desc"
              className="mt-2 text-[13px] leading-5 text-muted-foreground"
            >
              Se eliminará todo el historial de mensajes de IA Studio. Esta acción no se puede deshacer.
            </p>
            <div className="mt-4 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setClearDialogOpen(false)}
                className="studio-btn h-8 px-3 text-[12.5px]"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => void clearChat()}
                disabled={clearing || hasPendingOperation}
                className="studio-btn h-8 border-red-500/30 bg-red-600 px-3 text-[12.5px] text-white hover:bg-red-700"
              >
                Sí, limpiar historial
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export type { StudioMode } from "@/lib/studio";
