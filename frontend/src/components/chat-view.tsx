"use client";

import { ChatThreadComposer } from "@/components/chat/chat-thread-composer";
import { AttachmentCard } from "@/components/chat/chat-attachment-card";
import { InviteButton, NewConversationDialog } from "@/components/chat/chat-dialogs";
import {
  advancedStatus,
  mergeIncomingMessage,
  mergeMessages,
  reconcileSentMessage,
  sortByCreatedAt,
  sortConversations,
} from "@/components/chat/chat-helpers";
import { ChatThreadHeader } from "@/components/chat/chat-thread-header";
import { ChatConversationList } from "@/components/chat/chat-conversation-list";
import { ChatProfilePanel } from "@/components/chat/chat-profile-panel";
import { ChatMessageBubble } from "@/components/chat/chat-message-bubble";
import { ChatInfoPanel } from "@/components/chat/chat-info-panel";
import { ChatSearchInput, ChatSearchResults } from "@/components/chat/chat-search";
import { HiddenConversations, HideConversationDialog } from "@/components/chat/chat-visibility";
import { readError, nameOf, conversationTitle, conversationSubtitle, initials, messagePreview, isImage, normalizeChatSearch } from "@/lib/chat-format";
import "./chat-workspace.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Loader2, MessageSquarePlus, Plus, X } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { ChatBackgroundPicker } from "@/components/chat-background-picker";
import {
  ChatForwardModal,
  type ForwardTarget,
} from "@/components/chat-forward-modal";
import { useRealtime, useRealtimeConnected } from "@/components/realtime-provider";
import { setActiveChatConversation } from "@/lib/chat-active";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { chatApi } from "@/lib/api";
import { setChatMuted, subscribeChatMutes } from "@/lib/chat-mutes";
import {
  DEFAULT_CHAT_BACKGROUND,
  backgroundStyle,
  loadChatBackground,
  saveChatBackground,
  type ChatBackground,
} from "@/lib/chat-background";
import { XP_EVENT, getGamification, getLevelInfo } from "@/lib/gamification";
import type { ChatConversation, ChatMessage, ChatUser } from "@/lib/types";
import { cn } from "@/lib/utils";


type MessageContext = {
  anchorId: string;
  messages: ChatMessage[];
};


export function ChatView() {
  const { user, refreshUser } = useAuth();
  const meId = user?.id ?? "";
  const realtimeConnected = useRealtimeConnected();
  const [conversations, setConversations] = useState<ChatConversation[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingThread, setLoadingThread] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [hasOlder, setHasOlder] = useState(false);
  const [mutedChats, setMutedChats] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");
  const [threadQuery, setThreadQuery] = useState("");
  const [threadSearchOpen, setThreadSearchOpen] = useState(false);
  const [history, setHistory] = useState<MessageContext | null>(null);
  const [viewingHidden, setViewingHidden] = useState(false);
  const [listFilter, setListFilter] = useState<"all" | "unread" | "groups">("all");
  const [visibilityVersion, setVisibilityVersion] = useState(0);
  const [hideTarget, setHideTarget] = useState<ChatConversation | null>(null);
  const [extrasOpen, setExtrasOpen] = useState(false);
  const [background, setBackground] = useState<ChatBackground>(
    DEFAULT_CHAT_BACKGROUND,
  );
  const [backgroundOpen, setBackgroundOpen] = useState(false);
  const [forwarding, setForwarding] = useState<ChatMessage | null>(null);
  const [forwardNotice, setForwardNotice] = useState<string | null>(null);
  const [level, setLevel] = useState(1);
  const [file, setFile] = useState<File | null>(null);
  const [filePreview, setFilePreview] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mobileThread, setMobileThread] = useState(false);
  const [infoPanelOpen, setInfoPanelOpen] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [usernameDraft, setUsernameDraft] = useState("");
  const [editingUsername, setEditingUsername] = useState(false);
  const [savingName, setSavingName] = useState(false);
  const [nameMessage, setNameMessage] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const threadRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const usernameRef = useRef<HTMLInputElement>(null);
  const activeIdRef = useRef<string | null>(null);
  const mobileThreadRef = useRef(false);
  const mountedRef = useRef(true);
  const readRequests = useRef(new Set<string>());
  const lastReadCursor = useRef(new Map<string, string>());
  const messagesRef = useRef<ChatMessage[]>([]);
  const loadedConversation = useRef<string | null>(null);
  const openRequest = useRef(0);
  const listRequest = useRef(0);
  const shouldScroll = useRef(false);
  const openController = useRef<AbortController | null>(null);
  const selectionRequest = useRef<{ id: string; controller: AbortController } | null>(null);
  const historyRef = useRef<MessageContext | null>(null);
  // Solo avanza tras una lectura REST completa; un evento WS puede saltarse
  // mensajes emitidos durante una desconexión y no debe adelantar este cursor.
  const catchupCursor = useRef<string | null>(null);
  const syncNow = useRef<() => void>(() => {});
  activeIdRef.current = activeId;
  mobileThreadRef.current = mobileThread;
  messagesRef.current = messages;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      openController.current?.abort();
      selectionRequest.current?.controller.abort();
    };
  }, []);
  useEffect(() => {
    if (editingUsername) {
      usernameRef.current?.focus();
      usernameRef.current?.select();
    }
  }, [editingUsername]);
  const active = conversations.find((item) => item.id === activeId) ?? null;
  const peer = active?.members.find((member) => member.user.id !== meId)?.user;
  const activeMuted = !!activeId && mutedChats.includes(activeId);
  const filteredConversations = useMemo(() => {
    if (listFilter === "unread") return conversations.filter((item) => item.unread_count > 0);
    if (listFilter === "groups") return conversations.filter((item) => item.kind === "group");
    return conversations;
  }, [conversations, listFilter]);
  const forwardTargets = useMemo<ForwardTarget[]>(
    () =>
      conversations
        .filter((item) => item.id !== activeId)
        .map((item) => ({
          id: item.id,
          title: conversationTitle(item, meId),
          subtitle: conversationSubtitle(item, meId),
          kind: item.kind,
        })),
    [conversations, activeId, meId],
  );

  const threadVisible = useCallback(
    () =>
      document.visibilityState === "visible" &&
      document.hasFocus() &&
      (window.matchMedia("(min-width: 768px)").matches ||
        mobileThreadRef.current),
    [],
  );
  const atBottom = useCallback(() => {
    const element = threadRef.current;
    return (
      !element ||
      element.scrollHeight - element.scrollTop - element.clientHeight < 100
    );
  }, []);
  const markVisibleRead = useCallback(
    async function confirmVisibleRead(id: string) {
      if (
        historyRef.current !== null ||
        loadedConversation.current !== id ||
        activeIdRef.current !== id ||
        !threadVisible() ||
        !atBottom() ||
        readRequests.current.has(id)
      )
        return;
      const cursor = [...messagesRef.current]
        .reverse()
        .find((message) => !message.pending)?.id;
      if (!cursor || lastReadCursor.current.get(id) === cursor) return;
      readRequests.current.add(id);
      let confirmed = false;
      try {
        await chatApi.markRead(id, cursor);
        lastReadCursor.current.set(id, cursor);
        confirmed = true;
        if (mountedRef.current)
          setConversations((items) =>
            items.map((item) =>
              item.id === id ? { ...item, unread_count: 0 } : item,
            ),
          );
      } catch {
        /* La próxima entrada o reconexión vuelve a confirmar la lectura. */
      } finally {
        readRequests.current.delete(id);
        const latest = [...messagesRef.current]
          .reverse()
          .find((message) => !message.pending)?.id;
        if (
          confirmed &&
          mountedRef.current &&
          activeIdRef.current === id &&
          latest !== cursor
        ) {
          requestAnimationFrame(() => void confirmVisibleRead(id));
        }
      }
    },
    [threadVisible, atBottom],
  );

  const closeConversation = useCallback(() => {
    openController.current?.abort();
    selectionRequest.current?.controller.abort();
    openRequest.current += 1;
    activeIdRef.current = null;
    loadedConversation.current = null;
    catchupCursor.current = null;
    historyRef.current = null;
    shouldScroll.current = false;
    setActiveId(null);
    setMobileThread(false);
    setLoadingThread(false);
    setLoadingOlder(false);
    setMessages([]);
    setHistory(null);
    setThreadSearchOpen(false);
    setThreadQuery("");
    setInfoPanelOpen(false);
    setHideTarget(null);
    setDraft("");
    setFile(null);
    setHasOlder(false);
  }, []);

  const refreshList = useCallback(async (signal?: AbortSignal) => {
    const request = ++listRequest.current;
    try {
      const activeAtRequest = activeIdRef.current;
      const items = await chatApi.conversations(signal, activeAtRequest ?? undefined);
      if (!signal?.aborted && mountedRef.current && request === listRequest.current) {
        if (activeAtRequest && activeAtRequest === activeIdRef.current &&
            !items.some((item) => item.id === activeAtRequest)) closeConversation();
        setConversations(sortConversations(items));
        setError(null);
      }
    } catch (caught) {
      if (!signal?.aborted && mountedRef.current && request === listRequest.current)
        setError(readError(caught));
      if (signal) throw caught;
    } finally {
      if (!signal?.aborted && mountedRef.current) setLoadingList(false);
    }
  }, [closeConversation]);

  const refreshPresence = useCallback(async (id: string) => {
    try {
      const people = await chatApi.presence(id);
      if (!mountedRef.current) return;
      setConversations((items) =>
        items.map((item) =>
          item.id === id
            ? {
                ...item,
                members: item.members.map((member) => ({
                  ...member,
                  user:
                    people.find((person) => person.id === member.user.id) ??
                    member.user,
                })),
              }
            : item,
        ),
      );
    } catch {
      /* La presencia se actualiza también mediante WebSocket. */
    }
  }, []);

  const openConversation = useCallback(
    async (id: string, context: MessageContext | null = null) => {
      selectionRequest.current?.controller.abort();
      historyRef.current = context;
      setHistory(context);
      setThreadSearchOpen(false);
      setThreadQuery("");
      if (context && activeIdRef.current === id) {
        setMobileThread(true);
        return;
      }
      openController.current?.abort();
      const controller = new AbortController();
      openController.current = controller;
      const request = ++openRequest.current;
      activeIdRef.current = id;
      loadedConversation.current = null;
      catchupCursor.current = null;
      setActiveId(id);
      setMobileThread(true);
      setLoadingThread(true);
      setLoadingOlder(false);
      setMessages([]);
      setError(null);
      setDraft("");
      setFile(null);
      setHasOlder(false);
      void refreshPresence(id);
      try {
        const items = await chatApi.messages(id, undefined, controller.signal);
        if (
          controller.signal.aborted || !mountedRef.current ||
          activeIdRef.current !== id ||
          request !== openRequest.current
        )
          return;
        loadedConversation.current = id;
        catchupCursor.current = items.at(-1)?.id ?? null;
        shouldScroll.current = true;
        setMessages((current) => mergeMessages(items, current));
        setHasOlder(items.length === 50);
      } catch (caught) {
        if (!controller.signal.aborted && mountedRef.current && activeIdRef.current === id && request === openRequest.current)
          setError(readError(caught));
      } finally {
        if (
          !controller.signal.aborted && mountedRef.current &&
          activeIdRef.current === id &&
          request === openRequest.current
        )
          setLoadingThread(false);
      }
    },
    [refreshPresence],
  );

  useEffect(() => {
    if (!window.autopilotDesktop?.background) return;
    const id = new URLSearchParams(window.location.search).get("conversation");
    if (id && /^[a-f0-9-]{36}$/i.test(id)) void openConversation(id);
  }, [openConversation]);

  async function openSearchResult(id: string, anchorId?: string) {
    selectionRequest.current?.controller.abort();
    const controller = new AbortController();
    selectionRequest.current = { id, controller };
    setError(null);
    try {
      const [conversation, contextMessages] = await Promise.all([
        chatApi.conversation(id, controller.signal),
        anchorId ? chatApi.messageContext(id, anchorId, controller.signal) : null,
      ]);
      if (controller.signal.aborted || !mountedRef.current) return;
      listRequest.current += 1;
      setConversations((items) => sortConversations([
        ...items.filter((item) => item.id !== id), conversation,
      ]));
      setQuery("");
      setInfoPanelOpen(false);
      void openConversation(id, anchorId && contextMessages ? { anchorId, messages: contextMessages } : null);
    } catch (caught) {
      if (!controller.signal.aborted && mountedRef.current) setError(readError(caught));
    }
  }

  async function hideConversation(id: string) {
    await chatApi.setHidden(id, true);
    if (!mountedRef.current) return;
    if (activeIdRef.current === id) closeConversation();
    else setHideTarget(null);
    listRequest.current += 1;
    setConversations((items) => items.filter((item) => item.id !== id));
    setVisibilityVersion((value) => value + 1);
    void refreshList();
  }

  function showRecentMessages() {
    historyRef.current = null;
    shouldScroll.current = true;
    setHistory(null);
  }

  async function loadOlder() {
    const id = activeIdRef.current;
    if (!id || loadingOlder || !messages.length) return;
    const generation = openRequest.current;
    const element = threadRef.current;
    const oldHeight = element?.scrollHeight ?? 0;
    setLoadingOlder(true);
    try {
      const items = await chatApi.messages(id, messages[0].created_at);
      if (activeIdRef.current !== id || openRequest.current !== generation) return;
      setHasOlder(items.length === 50);
      setMessages((current) => mergeMessages(items, current));
      requestAnimationFrame(() => {
        if (element && activeIdRef.current === id && openRequest.current === generation && !historyRef.current)
          element.scrollTop += element.scrollHeight - oldHeight;
      });
    } catch (caught) {
      if (activeIdRef.current === id && openRequest.current === generation) setError(readError(caught));
    } finally {
      if (mountedRef.current && openRequest.current === generation) setLoadingOlder(false);
    }
  }

  useEffect(() => {
    if (meId) void refreshList();
  }, [meId, refreshList]);
  useEffect(() => subscribeChatMutes(setMutedChats), []);
  useEffect(() => {
    const sync = () =>
      setLevel(meId ? getLevelInfo(getGamification(meId).xp).level : 1);
    sync();
    window.addEventListener(XP_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(XP_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, [meId]);
  useEffect(() => {
    setExtrasOpen(false);
    setBackgroundOpen(false);
    setForwarding(null);
    setForwardNotice(null);
    setBackground(
      activeId ? loadChatBackground(activeId) : DEFAULT_CHAT_BACKGROUND,
    );
  }, [activeId]);
  useEffect(() => {
    if (!file || !isImage(file.type, file.name)) {
      setFilePreview(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setFilePreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  useEffect(() => {
    if (!composerRef.current) return;
    composerRef.current.style.height = "auto";
    composerRef.current.style.height = `${Math.min(160, composerRef.current.scrollHeight)}px`;
  }, [draft, activeId]);
  useEffect(() => {
    if (!shouldScroll.current || loadingThread || history) return;
    shouldScroll.current = false;
    const element = threadRef.current;
    if (element) element.scrollTop = element.scrollHeight;
    if (activeId) void markVisibleRead(activeId);
  }, [messages, loadingThread, activeId, history, markVisibleRead]);
  useEffect(() => {
    if (!history) return;
    const message = document.getElementById(`chat-hit-${history.anchorId}`);
    message?.focus({ preventScroll: true });
    message?.scrollIntoView({ block: "center" });
  }, [history, activeId]);
  useEffect(() => {
    const sync = () => {
      const id = activeIdRef.current;
      setActiveChatConversation(threadVisible() ? id : null);
      if (id) void markVisibleRead(id);
    };
    sync();
    window.addEventListener("focus", sync);
    window.addEventListener("blur", sync);
    window.addEventListener("resize", sync);
    document.addEventListener("visibilitychange", sync);
    return () => {
      setActiveChatConversation(null);
      window.removeEventListener("focus", sync);
      window.removeEventListener("blur", sync);
      window.removeEventListener("resize", sync);
      document.removeEventListener("visibilitychange", sync);
    };
  }, [activeId, mobileThread, threadVisible, markVisibleRead]);
  useEffect(() => {
    if (!activeId) return;
    const timer = window.setInterval(
      () => {
        if (document.visibilityState === "visible") void refreshPresence(activeId);
      },
      30_000,
    );
    return () => window.clearInterval(timer);
  }, [activeId, refreshPresence]);
  useEffect(() => {
    if (!meId || loadingThread) return;
    let stopped = false;
    let failures = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let controller: AbortController | null = null;
    let refreshStatuses = realtimeConnected;
    const generation = openRequest.current;
    const available = () => navigator.onLine && document.visibilityState === "visible";
    const pause = () => {
      if (timer) clearTimeout(timer);
      controller?.abort();
      controller = null;
    };
    const run = async () => {
      if (stopped || controller || !available()) return;
      if (timer) clearTimeout(timer);
      const request = new AbortController();
      controller = request;
      try {
        const showingThread = window.matchMedia("(min-width: 768px)").matches || mobileThread;
        if (activeId && showingThread) {
          const bootstrap = loadedConversation.current !== activeId;
          const items = bootstrap
            ? await chatApi.messages(activeId, undefined, request.signal)
            : await chatApi.messagesSince(activeId, catchupCursor.current, request.signal);
          // Mantener también los recibos existentes tras perder eventos WS.
          const recent = refreshStatuses
            ? await chatApi.messages(activeId, undefined, request.signal)
            : [];
          if (stopped || request.signal.aborted || activeIdRef.current !== activeId || openRequest.current !== generation)
            return;
          if (bootstrap) {
            loadedConversation.current = activeId;
            setHasOlder(items.length === 50);
          }
          if (items.length || recent.length) {
            shouldScroll.current = atBottom();
            setMessages((current) => {
              const reconciled = items.reduce((all, item) => mergeIncomingMessage(all, item, meId), current);
              return mergeMessages(mergeMessages(reconciled, current.filter((item) => !item.pending)), recent);
            });
            if (items.length) catchupCursor.current = items[items.length - 1].id;
            if (items.some((item) => item.sender_id !== meId))
              await chatApi.markDelivered(activeId);
          }
          refreshStatuses = false;
          if (!request.signal.aborted)
            requestAnimationFrame(() => void markVisibleRead(activeId));
        }
        if (stopped || request.signal.aborted) return;
        await refreshList(request.signal);
        failures = 0;
      } catch (caught) {
        if (!stopped && !request.signal.aborted) {
          failures = Math.min(failures + 1, 4);
          setError(readError(caught));
        }
      } finally {
        if (controller === request) {
          controller = null;
          if (!stopped && available())
            timer = setTimeout(() => void run(), Math.min((realtimeConnected ? 30_000 : 5_000) * 2 ** failures, 60_000));
        }
      }
    };
    const resume = () => {
      if (!available()) { pause(); return; }
      refreshStatuses = true;
      void run();
    };
    syncNow.current = resume;
    window.addEventListener("online", resume);
    window.addEventListener("offline", pause);
    window.addEventListener("focus", resume);
    window.addEventListener("pageshow", resume);
    document.addEventListener("visibilitychange", resume);
    void run();
    return () => {
      stopped = true;
      pause();
      syncNow.current = () => {};
      window.removeEventListener("online", resume);
      window.removeEventListener("offline", pause);
      window.removeEventListener("focus", resume);
      window.removeEventListener("pageshow", resume);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [activeId, loadingThread, mobileThread, meId, realtimeConnected, atBottom, markVisibleRead, refreshList]);
  useEffect(() => {
    if (!forwardNotice) return;
    const timer = window.setTimeout(() => setForwardNotice(null), 4000);
    return () => window.clearTimeout(timer);
  }, [forwardNotice]);

  useRealtime((event) => {
    if (event.event === "reconnected") {
      setVisibilityVersion((value) => value + 1);
      syncNow.current();
      const id = activeIdRef.current;
      if (id) {
        void refreshPresence(id);
      }
      return;
    }
    if (event.event !== "chat") return;
    const data = event.data as
      | {
          action?: string;
          conversation_id?: string;
          message?: ChatMessage;
          message_ids?: string[];
          status?: ChatMessage["status"];
          user_id?: string;
          online?: boolean;
          hidden?: boolean;
          last_seen_at?: string | null;
        }
      | undefined;
    if (data?.action === "presence" && data.user_id) {
      setConversations((items) =>
        items.map((item) => ({
          ...item,
          members: item.members.map((member) =>
            member.user.id === data.user_id
              ? {
                  ...member,
                  user: {
                    ...member.user,
                    online: data.online ?? false,
                    last_seen_at: data.last_seen_at ?? null,
                  },
                }
              : member,
          ),
        })),
      );
      return;
    }
    const id = data?.conversation_id;
    if (!id) return;
    if (data?.action === "visibility") {
      if (data.hidden && selectionRequest.current?.id === id)
        selectionRequest.current.controller.abort();
      setVisibilityVersion((value) => value + 1);
      void refreshList();
      return;
    }
    if (data?.action === "status") {
      const ids = new Set(data.message_ids ?? []);
      const status = data.status === "read" ? "read" : "delivered";
      setMessages((items) =>
        items.map((item) =>
          ids.has(item.id)
            ? { ...item, status: advancedStatus(item.status, status) }
            : item,
        ),
      );
      setConversations((items) =>
        items.map((item) =>
          item.last_message && ids.has(item.last_message.id)
            ? {
                ...item,
                last_message: {
                  ...item.last_message,
                  status: advancedStatus(item.last_message.status, status),
                },
              }
            : item,
        ),
      );
      return;
    }
    const incoming = data?.message;
    if (data?.action === "message" && incoming) {
      if (viewingHidden || !conversations.some((item) => item.id === id))
        setVisibilityVersion((value) => value + 1);
      const showing = id === activeIdRef.current;
      if (showing) {
        shouldScroll.current = atBottom() || incoming.sender_id === meId;
        setMessages((current) => {
          const reconciled = mergeIncomingMessage(current, incoming, meId);
          return mergeMessages(
            reconciled,
            current.filter((message) => message.id === incoming.id),
          );
        });
      }
      // Refresh also discovers a conversation created on another device. Read
      // receipts run after rendering, and only for a visible, focused thread.
      void refreshList();
      if (showing && incoming.sender_id !== meId)
        requestAnimationFrame(() => void markVisibleRead(id));
      return;
    }
    void refreshList();
  });

  function selectFile(next: File | null) {
    if (!next) {
      setFile(null);
      return;
    }
    if (
      !/\.(pdf|png|jpe?g|gif|webp|txt|md|csv|docx?|pptx?|xlsx?)$/i.test(
        next.name,
      )
    ) {
      setError(
        "Formato no permitido. Adjunta una imagen, PDF o documento de Office.",
      );
      return;
    }
    if (!next.size || next.size > 25 * 1024 * 1024) {
      setError("El archivo debe contener datos y ocupar como máximo 25 MB.");
      return;
    }
    setFile(next);
    setError(null);
  }
  async function claimUsername() {
    if (savingName) return;
    setSavingName(true);
    setNameMessage(null);
    try {
      await chatApi.setUsername(
        usernameDraft.trim().replace(/^@/, "").toLowerCase(),
      );
      await refreshUser();
      setEditingUsername(false);
      setUsernameDraft("");
    } catch (caught) {
      setNameMessage(readError(caught));
    } finally {
      setSavingName(false);
    }
  }
  async function handleSend(overrideText?: string) {
    const id = activeIdRef.current;
    if (!id || sending || loadingThread) return;
    const text = (overrideText ?? draft).trim();
    const attachment = overrideText === undefined ? file : null;
    if (!text && !attachment) return;
    const tempId = `pending-${crypto.randomUUID()}`;
    const optimistic: ChatMessage = {
      id: tempId,
      conversation_id: id,
      sender_id: meId,
      sender_name: user?.full_name?.trim() || user?.username || "Tú",
      sender_username: user?.username ?? null,
      sender_verified: user?.is_verified ?? false,
      content: text,
      attachment: attachment
        ? {
            name: attachment.name,
            content_type: attachment.type || "application/octet-stream",
            size_bytes: attachment.size,
          }
        : null,
      created_at: new Date().toISOString(),
      status: "sent",
      pending: true,
    };
    setSending(true);
    setError(null);
    setExtrasOpen(false);
    if (overrideText === undefined) {
      setDraft("");
      setFile(null);
    }
    if (fileRef.current) fileRef.current.value = "";
    shouldScroll.current = true;
    setMessages((items) => [...items, optimistic]);
    try {
      const created = await chatApi.sendMessage(id, text, attachment);
      if (!mountedRef.current) return;
      if (activeIdRef.current === id)
        setMessages((items) => {
          const existing = items.find((item) => item.id === created.id);
          return reconcileSentMessage(items, tempId, {
            ...created,
            status: advancedStatus(existing?.status, created.status),
          });
        });
      void refreshList();
    } catch (caught) {
      if (mountedRef.current && activeIdRef.current === id) {
        setMessages((items) => items.filter((item) => item.id !== tempId));
        if (overrideText === undefined) {
          setDraft((current) => current || text);
          setFile(attachment);
        }
        setError(readError(caught));
      }
    } finally {
      if (mountedRef.current) setSending(false);
    }
  }

  const displayedMessages = history?.messages ?? messages;

  return (
    <div className="chat-workspace" aria-label="Mensajería">
      <aside
        className={cn("chat-sidebar", mobileThread && "chat-mobile-hidden")}
      >
        <ChatProfilePanel
          query={query}
          setQuery={(value) => {
            selectionRequest.current?.controller.abort();
            setQuery(value);
          }}
          viewingHidden={viewingHidden}
          onToggleHidden={() => {
            selectionRequest.current?.controller.abort();
            setViewingHidden((value) => !value);
          }}
          user={user}
          editingUsername={editingUsername}
          savingName={savingName}
          setUsernameDraft={setUsernameDraft}
          setNameMessage={setNameMessage}
          setEditingUsername={setEditingUsername}
          setDialogOpen={setDialogOpen}
          claimUsername={claimUsername}
          usernameRef={usernameRef}
          usernameDraft={usernameDraft}
          nameMessage={nameMessage}
        />
        {viewingHidden ? (
          <HiddenConversations meId={meId} version={visibilityVersion} onRestore={(id) => {
            setViewingHidden(false);
            setVisibilityVersion((value) => value + 1);
            void openSearchResult(id);
          }} />
        ) : normalizeChatSearch(query) ? (
          <ChatSearchResults query={query} version={visibilityVersion} onOpen={openSearchResult} />
        ) : (
          <>
            <div className="border-b border-[var(--chat-edge)] px-3 py-2">
              <SegmentedControl
                ariaLabel="Filtrar conversaciones"
                layoutId="chat-list-filter"
                size="sm"
                className="grid w-full grid-cols-3"
                value={listFilter}
                onChange={setListFilter}
                options={[
                  { value: "all", label: "Todos" },
                  { value: "unread", label: "No leídos" },
                  { value: "groups", label: "Grupos" },
                ]}
              />
            </div>
            <ChatConversationList
              loadingList={loadingList}
              visibleConversations={filteredConversations}
              query=""
              emptyLabel={
                listFilter === "unread"
                  ? "No tienes mensajes sin leer"
                  : listFilter === "groups"
                    ? "Aún no estás en ningún grupo"
                    : undefined
              }
              setDialogOpen={setDialogOpen}
              meId={meId}
              openConversation={openConversation}
              activeId={activeId}
              mutedChats={mutedChats}
            />
          </>
        )}
        {error && !active ? (
          <p
            role="alert"
            className="m-3 rounded-xl bg-destructive/10 p-3 text-xs text-destructive"
          >
            {error}
          </p>
        ) : null}
      </aside>
      <section
        className={cn("chat-thread", !mobileThread && "chat-mobile-hidden")}
        aria-label="Conversación activa"
      >
        {active ? (
          <>
            <ChatThreadHeader
          setMobileThread={setMobileThread}
          active={active}
          meId={meId}
          peer={peer}
          setMutedChats={setMutedChats}
          activeMuted={activeMuted}
          setBackgroundOpen={setBackgroundOpen}
          InviteButton={InviteButton}
          refreshList={refreshList}
          infoPanelOpen={infoPanelOpen}
          setInfoPanelOpen={setInfoPanelOpen}
          searchOpen={threadSearchOpen}
          onToggleSearch={() => {
            selectionRequest.current?.controller.abort();
            setThreadQuery("");
            setThreadSearchOpen((value) => !value);
          }}
        />
            {threadSearchOpen ? (
              <>
                <div className="px-3 py-2">
                  <ChatSearchInput
                    label="Buscar en la conversación"
                    value={threadQuery}
                    onChange={(value) => {
                      selectionRequest.current?.controller.abort();
                      setThreadQuery(value);
                    }}
                    autoFocus
                  />
                </div>
                <ChatSearchResults
                  query={threadQuery}
                  conversationId={active.id}
                  version={visibilityVersion}
                  onOpen={openSearchResult}
                />
              </>
            ) : null}
            {history ? (
              <div className="border-b border-[var(--chat-edge)] px-3 py-2">
                <button type="button" className="chat-history-button" onClick={showRecentMessages}>
                  Volver a los mensajes recientes
                </button>
              </div>
            ) : null}
            <div
              ref={threadRef}
              className="chat-messages"
              style={background.image ? backgroundStyle(background) : undefined}
              role="log"
              aria-label="Mensajes"
              aria-live="polite"
              aria-busy={loadingThread && !history}
              onScroll={() => {
                if (atBottom()) void markVisibleRead(active.id);
              }}
            >
              <div className="chat-messages-inner">
                {hasOlder && !loadingThread && !history ? (
                  <div className="mb-5 text-center">
                    <button
                      onClick={() => void loadOlder()}
                      disabled={loadingOlder}
                      className="chat-history-button"
                    >
                      {loadingOlder ? "Cargando…" : "Cargar mensajes anteriores"}
                    </button>
                  </div>
                ) : null}
                {loadingThread && !history ? (
                  <div className="flex justify-center p-10">
                    <Loader2
                      className="h-5 w-5 animate-spin"
                      aria-label="Cargando mensajes"
                    />
                  </div>
                ) : !displayedMessages.length ? (
                  <div className="py-12 text-center">
                    <span className="chat-day-label">
                      Aquí empieza vuestra conversación.
                    </span>
                  </div>
                ) : (
                  displayedMessages.map((message, index) => {
                    const mine = message.sender_id === meId;
                    const previous = displayedMessages[index - 1];
                    const newDay =
                      !previous ||
                      new Date(previous.created_at).toDateString() !==
                        new Date(message.created_at).toDateString();
                    const grouped =
                      !newDay &&
                      Boolean(previous) &&
                      previous.sender_id === message.sender_id &&
                      new Date(message.created_at).getTime() -
                        new Date(previous.created_at).getTime() <
                        5 * 60 * 1000;
                    return (
                      <ChatMessageBubble
                        key={message.id}
                        message={message}
                        mine={mine}
                        newDay={newDay}
                        grouped={grouped}
                        showSender={!mine && active.kind === "group" && !grouped}
                        highlighted={message.id === history?.anchorId}
                        kind={active.kind}
                        attachment={message.attachment ? (
                          <AttachmentCard message={message} />
                        ) : null}
                        onForward={setForwarding}
                      />
                    );
                  })
                )}
                <div ref={bottomRef} />
              </div>
            </div>
            {error ? (
              <p
                role="alert"
                className="border-t border-destructive/20 bg-destructive/10 px-4 py-2 text-xs text-destructive"
              >
                {error}
              </p>
            ) : null}
            {forwardNotice ? (
              <p
                role="status"
                className="border-t border-[var(--chat-edge)] bg-primary/5 px-4 py-2 text-xs text-primary"
              >
                Reenviado a {forwardNotice}
              </p>
            ) : null}
            {!history ? <ChatThreadComposer
          selectFile={selectFile}
          file={file}
          filePreview={filePreview}
          setFile={setFile}
          fileRef={fileRef}
          extrasOpen={extrasOpen}
          level={level}
          setDraft={setDraft}
          composerRef={composerRef}
          handleSend={handleSend}
          setExtrasOpen={setExtrasOpen}
          draft={draft}
          sending={sending}
          loadingThread={loadingThread}
        /> : null}
          </>
        ) : (
          <div className="chat-welcome">
            <div className="chat-welcome-icon">
              <MessageSquarePlus className="h-10 w-10" strokeWidth={1.3} />
            </div>
            <h2 className="text-xl font-semibold tracking-tight">
              Tu espacio para conversar
            </h2>
            <p className="max-w-[270px] text-sm leading-relaxed text-muted-foreground">
              Comparte apuntes, fotos e ideas con tus compañeros.
            </p>
            <Button
              onClick={() => setDialogOpen(true)}
              className="mt-2 rounded-lg"
            >
              <Plus className="h-4 w-4" /> Nuevo chat
            </Button>
          </div>
        )}
      </section>
      {infoPanelOpen && active ? (
        <ChatInfoPanel
          active={active}
          meId={meId}
          peer={peer}
          activeMuted={activeMuted}
          onToggleMute={() =>
            setMutedChats(setChatMuted(active.id, !activeMuted))
          }
          background={background}
          onOpenBackground={() => setBackgroundOpen(true)}
          messages={messages}
          onClose={() => setInfoPanelOpen(false)}
          onHide={() => setHideTarget(active)}
          inviteControl={
            active.kind === "group" &&
            active.members.find((member) => member.user.id === meId)?.role ===
              "owner" ? (
              <InviteButton
                conversation={active}
                onInvited={() => void refreshList()}
              />
            ) : undefined
          }
        />
      ) : null}
      {hideTarget ? (
        <HideConversationDialog
          title={conversationTitle(hideTarget, meId)}
          onClose={() => setHideTarget(null)}
          onConfirm={() => hideConversation(hideTarget.id)}
        />
      ) : null}
      {dialogOpen ? (
        <NewConversationDialog
          onClose={() => setDialogOpen(false)}
          onCreated={(item) => {
            setDialogOpen(false);
            setViewingHidden(false);
            setQuery("");
            listRequest.current += 1;
            setConversations((current) =>
              sortConversations([
                ...current.filter((other) => other.id !== item.id),
                item,
              ]),
            );
            void openConversation(item.id);
          }}
        />
      ) : null}
      {backgroundOpen && active ? (
        <ChatBackgroundPicker
          conversationTitle={conversationTitle(active, meId)}
          current={background}
          onSelect={(next) => {
            saveChatBackground(active.id, next);
            setBackground(next);
            setBackgroundOpen(false);
          }}
          onClose={() => setBackgroundOpen(false)}
        />
      ) : null}
      {forwarding && active ? (
        <ChatForwardModal
          message={forwarding}
          preview={
            forwarding.attachment && !forwarding.content
              ? `Adjunto: ${forwarding.attachment.name}`
              : messagePreview(forwarding)
          }
          targets={forwardTargets}
          onClose={() => setForwarding(null)}
          onForwarded={(title) => {
            setForwardNotice(title);
            void refreshList();
          }}
        />
      ) : null}
    </div>
  );
}

