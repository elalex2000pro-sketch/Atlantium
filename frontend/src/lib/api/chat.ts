import type {
  ChatConversation as ChatConversationModel,
  ChatMessage as ChatMessageModel,
  ChatSearchConversation,
  ChatSearchMessage,
  ChatSearchPage,
  ChatUser as ChatUserModel,
  User,
  UsernameAvailability,
} from "@/lib/types";
import { request, resolveApiBase, tokenStore } from "./client";
import { ApiError } from "./errors";

export const chatApi = {
  presence: (conversationId: string) =>
    request<ChatUserModel[]>(`/api/v1/chat/conversations/${conversationId}/presence`),
  markAllDelivered: () =>
    request<void>("/api/v1/chat/delivered", { method: "POST" }),
  conversations: (signal?: AbortSignal, include?: string) =>
    request<ChatConversationModel[]>(
      `/api/v1/chat/conversations${include ? `?include=${encodeURIComponent(include)}` : ""}`,
      { signal },
    ),
  conversation: (id: string, signal?: AbortSignal) =>
    request<ChatConversationModel>(`/api/v1/chat/conversations/${id}`, { signal }),
  hiddenConversations: (signal?: AbortSignal) =>
    request<ChatConversationModel[]>("/api/v1/chat/conversations?hidden=true", { signal }),
  setHidden: (id: string, hidden: boolean) =>
    request<void>(`/api/v1/chat/conversations/${id}/hidden`, {
      method: hidden ? "PUT" : "DELETE",
    }),
  searchConversations: (q: string, cursor: string | null, signal: AbortSignal) => {
    const params = new URLSearchParams({ q });
    if (cursor) params.set("cursor", cursor);
    return request<ChatSearchPage<ChatSearchConversation>>(
      `/api/v1/chat/search/conversations?${params}`, { signal },
    );
  },
  searchMessages: (
    q: string, conversationId: string | undefined, cursor: string | null, signal: AbortSignal,
  ) => {
    const params = new URLSearchParams({ q });
    if (conversationId) params.set("conversation_id", conversationId);
    if (cursor) params.set("cursor", cursor);
    return request<ChatSearchPage<ChatSearchMessage>>(
      `/api/v1/chat/search/messages?${params}`, { signal },
    );
  },
  messageContext: (conversationId: string, messageId: string, signal: AbortSignal) =>
    request<ChatMessageModel[]>(
      `/api/v1/chat/conversations/${conversationId}/messages/${messageId}/context`, { signal },
    ),
  users: (q: string) =>
    request<ChatUserModel[]>(`/api/v1/chat/users?q=${encodeURIComponent(q)}`),
  createConversation: (body: {
    kind: "direct" | "group";
    title?: string | null;
    member_ids?: string[];
    usernames?: string[];
  }) =>
    request<ChatConversationModel>("/api/v1/chat/conversations", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  invite: (conversationId: string, username: string) =>
    request<ChatConversationModel>(
      `/api/v1/chat/conversations/${conversationId}/members`,
      { method: "POST", body: JSON.stringify({ username }) },
    ),
  messages: (conversationId: string, before?: string, signal?: AbortSignal) =>
    request<ChatMessageModel[]>(
      `/api/v1/chat/conversations/${conversationId}/messages${
        before ? `?before=${encodeURIComponent(before)}` : ""
      }`,
      { signal },
    ),
  // Recupera solo lo posterior al ultimo mensaje confirmado. No inicia polling
  // ni modifica estado de la vista; el llamador puede cancelar al cambiar de hilo.
  messagesSince: async (
    conversationId: string,
    afterId: string | null,
    signal?: AbortSignal,
  ): Promise<ChatMessageModel[]> => {
    const limit = 200;
    const messages: ChatMessageModel[] = [];
    const seen = new Set<string>(afterId ? [afterId] : []);
    let cursor = afterId ?? "start";
    while (true) {
      signal?.throwIfAborted();
      const page = await request<ChatMessageModel[]>(
        `/api/v1/chat/conversations/${conversationId}/messages?after=${encodeURIComponent(cursor)}&limit=${limit}`,
        { signal },
      );
      signal?.throwIfAborted();
      if (!page.length) return messages;
      const nextCursor = page[page.length - 1].id;
      if (seen.has(nextCursor)) {
        throw new ApiError(502, "No se pudo avanzar al recuperar los mensajes.");
      }
      for (const message of page) {
        if (!seen.has(message.id)) {
          seen.add(message.id);
          messages.push(message);
        }
      }
      if (page.length < limit) return messages;
      cursor = nextCursor;
    }
  },
  markRead: (conversationId: string, throughId?: string) =>
    request<void>(`/api/v1/chat/conversations/${conversationId}/read${throughId ? `?through=${encodeURIComponent(throughId)}` : ""}`, {
      method: "POST",
    }),
  markDelivered: (conversationId: string) =>
    request<void>(`/api/v1/chat/conversations/${conversationId}/delivered`, {
      method: "POST",
    }),
  leave: (conversationId: string) =>
    request<void>(
      `/api/v1/chat/conversations/${conversationId}/members/me`,
      { method: "DELETE" },
    ),
  sendMessage: (conversationId: string, content: string, file?: File | null) => {
    const body = new FormData();
    body.append("content", content);
    if (file) body.append("file", file);
    return request<ChatMessageModel>(
      `/api/v1/chat/conversations/${conversationId}/messages`,
      { method: "POST", body },
    );
  },
  downloadAttachment: async (messageId: string): Promise<Blob> => {
    const token = tokenStore.get();
    const response = await fetch(
      `${resolveApiBase()}/api/v1/chat/messages/${messageId}/attachment`,
      {
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      },
    );
    if (!response.ok) {
      throw new ApiError(
        response.status,
        "No se pudo descargar el adjunto",
      );
    }
    return response.blob();
  },
  usernameAvailable: (value: string) =>
    request<UsernameAvailability>(
      `/api/v1/auth/username/available?value=${encodeURIComponent(value)}`,
    ),
  setUsername: (username: string) =>
    request<User>("/api/v1/auth/username", {
      method: "PUT",
      body: JSON.stringify({ username }),
    }),
};
