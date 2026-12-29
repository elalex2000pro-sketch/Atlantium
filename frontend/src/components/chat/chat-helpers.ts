import type { ChatConversation, ChatMessage } from "@/lib/types";

export function timeValue(item: { created_at: string }): number {
  const value = new Date(item.created_at).getTime();
  return Number.isNaN(value) ? 0 : value;
}

export function sortByCreatedAt<T extends { created_at: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => timeValue(a) - timeValue(b));
}

/** Upsert por id, sin mutar el array. La burbuja optimista del emisor se
 * reemplaza cuando llega el mensaje real (por evento o por respuesta HTTP). */
export function mergeIncomingMessage(
  current: ChatMessage[],
  incoming: ChatMessage,
  meId: string,
): ChatMessage[] {
  const withoutIncoming = current.filter(
    (message) => message.id !== incoming.id,
  );
  const withoutOptimistic =
    incoming.sender_id === meId
      ? withoutIncoming.filter(
          (message) =>
            !(
              message.pending &&
              message.content === incoming.content &&
              message.attachment?.name === incoming.attachment?.name
            ),
        )
      : withoutIncoming;
  return sortByCreatedAt([...withoutOptimistic, incoming]);
}

export function reconcileSentMessage(
  current: ChatMessage[],
  tempId: string,
  created: ChatMessage,
): ChatMessage[] {
  const withoutStale = current.filter(
    (message) => message.id !== tempId && message.id !== created.id,
  );
  return sortByCreatedAt([...withoutStale, created]);
}


export function sortConversations(items: ChatConversation[]): ChatConversation[] {
  return [...items].sort(
    (a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at),
  );
}

export const STATUS_RANK = { sent: 0, delivered: 1, read: 2 } as const;
export function advancedStatus(
  current: ChatMessage["status"],
  next: ChatMessage["status"],
) {
  return STATUS_RANK[current ?? "sent"] > STATUS_RANK[next ?? "sent"]
    ? current
    : next;
}

export function mergeMessages(
  current: ChatMessage[],
  incoming: ChatMessage[],
): ChatMessage[] {
  const byId = new Map(current.map((message) => [message.id, message]));
  for (const message of incoming) {
    const previous = byId.get(message.id);
    byId.set(message.id, {
      ...message,
      status: advancedStatus(previous?.status, message.status),
    });
  }
  return sortByCreatedAt([...byId.values()]);
}

