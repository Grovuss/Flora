/**
 * Roblox chat (DMs and group chats), through the same platform-chat-api
 * Roblox's own chat uses. Roblox has changed the field names here before
 * (snake_case and camelCase both turn up), so responses are read loosely.
 */
import { api, get, post } from './roblox';

const CHAT = (path: string) => api('apis', `/platform-chat-api/v1${path}`);

export interface ChatMessage {
  id: string;
  senderId: number;
  content: string;
  createdAt: string;
  /** Roblox hid it (filtered or removed). */
  hidden: boolean;
  /** System notes like "X joined", not someone typing. */
  system: boolean;
}

export interface Conversation {
  id: string;
  kind: 'one_to_one' | 'group';
  /** Set for group chats; one-to-one chats are named after the other person. */
  name: string | null;
  participantIds: number[];
  unread: number;
  updatedAt: string;
  last: ChatMessage | null;
}

type Raw = Record<string, unknown>;
const pick = (o: Raw, ...keys: string[]): unknown => {
  for (const k of keys) if (o[k] !== undefined && o[k] !== null) return o[k];
  return undefined;
};
const str = (v: unknown) => (typeof v === 'string' ? v : v == null ? '' : String(v));
const num = (v: unknown) => (typeof v === 'number' ? v : Number(v) || 0);

function readMessage(raw: unknown): ChatMessage | null {
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as Raw;
  const id = str(pick(m, 'id', 'messageId', 'message_id'));
  if (!id) return null;
  const type = str(pick(m, 'type', 'messageType', 'message_type')).toLowerCase();
  return {
    id,
    senderId: num(pick(m, 'sender_user_id', 'senderUserId', 'senderTargetId', 'sender_id')),
    content: str(pick(m, 'content', 'text', 'message')),
    createdAt: str(pick(m, 'created_at', 'createdAt', 'sent')) || new Date().toISOString(),
    // Every message goes through Roblox's filter and is marked "moderated", so that alone
    // means nothing. A message is only hidden when it was deleted or nothing came back.
    hidden: !!pick(m, 'is_deleted', 'isDeleted') || !str(pick(m, 'content', 'text', 'message')).trim(),
    system: type !== '' && type !== 'user' && type !== 'plaintext',
  };
}

function readConversation(raw: unknown): Conversation | null {
  if (!raw || typeof raw !== 'object') return null;
  const c = raw as Raw;
  const id = str(pick(c, 'id', 'conversationId', 'conversation_id'));
  if (!id) return null;
  const type = str(pick(c, 'type', 'conversationType', 'conversation_type')).toLowerCase();
  let participants = pick(c, 'participant_user_ids', 'participantUserIds') as unknown[] | undefined;
  if (!participants) {
    const list = pick(c, 'participants', 'participantUsers') as Raw[] | undefined;
    participants = (list ?? []).map((p) => pick(p, 'targetId', 'user_id', 'userId', 'id'));
  }
  const messages = (pick(c, 'messages', 'last_messages') as unknown[] | undefined) ?? [];
  const last = readMessage(pick(c, 'last_message', 'lastMessage') ?? messages[0]);
  return {
    id,
    kind: type.includes('group') || type === 'multiuserconversation' ? 'group' : 'one_to_one',
    name: str(pick(c, 'name', 'title')) || null,
    participantIds: [...new Set((participants ?? []).map(num).filter((n) => n > 0))],
    unread:
      num(pick(c, 'unread_message_count', 'unreadMessageCount', 'unread_count')) ||
      (pick(c, 'has_unread_messages', 'hasUnreadMessages') ? 1 : 0),
    updatedAt:
      str(pick(c, 'updated_at', 'updatedAt', 'last_updated', 'lastUpdated', 'created_at')) ||
      last?.createdAt ||
      '',
    last,
  };
}

/** Your chats, most recent first. */
export async function getConversations(cursor = ''): Promise<{ items: Conversation[]; next: string | null }> {
  const res = await get<Raw>(
    CHAT(`/get-user-conversations?cursor=${encodeURIComponent(cursor)}&pageSize=30&include_user_data=false`),
  );
  const list = (pick(res, 'conversations', 'data') as unknown[] | undefined) ?? [];
  const items = list.flatMap((c) => readConversation(c) ?? []);
  items.sort((a, b) => Date.parse(b.updatedAt || '0') - Date.parse(a.updatedAt || '0'));
  return { items, next: str(pick(res, 'next_cursor', 'nextCursor')) || null };
}

/** One chat's messages, newest first; `cursor` pages back in time. */
export async function getChatMessages(
  conversationId: string,
  cursor = '',
): Promise<{ items: ChatMessage[]; next: string | null }> {
  const res = await get<Raw>(
    CHAT(
      `/get-conversation-messages?conversation_id=${encodeURIComponent(conversationId)}&cursor=${encodeURIComponent(cursor)}&pageSize=50`,
    ),
  );
  const list = (pick(res, 'messages', 'data') as unknown[] | undefined) ?? [];
  const items = list.flatMap((m) => readMessage(m) ?? []);
  items.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  return { items, next: str(pick(res, 'next_cursor', 'nextCursor')) || null };
}

/** Sends a message. Roblox filters it; what comes back is what others see. */
export async function sendChatMessage(conversationId: string, content: string): Promise<ChatMessage | null> {
  const res = await post<Raw>(CHAT('/send-messages'), {
    conversation_id: conversationId,
    messages: [{ content }],
  });
  const list = (pick(res, 'messages', 'data') as unknown[] | undefined) ?? [];
  const sent = list.flatMap((m) => readMessage(m) ?? [])[0] ?? null;
  // Roblox answers 200 with a per-message status when it refuses one (filtered, rate limited…).
  const first = (list[0] ?? {}) as Raw;
  const status = str(pick(first, 'status', 'result', 'error_code', 'errorCode')).toLowerCase();
  if (status && !['success', 'ok', 'sent'].includes(status)) {
    throw new Error(
      status.includes('moderat') || status.includes('filter')
        ? "Roblox's filter blocked that message."
        : `Roblox didn't send it (${status}).`,
    );
  }
  return sent;
}

export async function markChatRead(conversationIds: string[]): Promise<void> {
  if (!conversationIds.length) return;
  await post(CHAT('/mark-conversations'), { conversation_ids: conversationIds });
}

/** Finds or starts a one-to-one chat with someone. */
export async function openChatWith(userId: number): Promise<Conversation> {
  const res = await post<Raw>(CHAT('/create-conversations'), {
    conversations: [{ type: 'one_to_one', participant_user_ids: [userId] }],
    include_user_data: false,
  });
  const list = (pick(res, 'conversations', 'data') as unknown[] | undefined) ?? [];
  const c = list.flatMap((x) => readConversation(x) ?? [])[0];
  if (!c) throw new Error("Roblox didn't open a chat with them.");
  return c;
}
