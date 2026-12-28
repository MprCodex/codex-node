/**
 * Team chat — persistent, per-project messages. Shared by the socket handlers
 * (sockets/chatHandlers.ts) and the REST routes (routes/chat.routes.ts).
 */
import { randomUUID } from 'node:crypto';
import { Models } from '../models';
import { isTeamAdmin } from '../plugins/auth';
import type { ChatMessageDoc, TeamDoc } from '../types/models';

export const CHAT_MAX_TEXT_LENGTH = 2000;
export const CHAT_HISTORY_DEFAULT_LIMIT = 50;
export const CHAT_HISTORY_MAX_LIMIT = 100;

/** Wire shape of a message (REST + socket). */
export interface ChatMessage {
  messageId: string;
  projectId: string;
  userId: string;
  username: string;
  text: string;
  /** ISO 8601 */
  createdAt: string;
  clientId?: string;
}

export interface ChatHistoryPage {
  /** Oldest -> newest. */
  messages: ChatMessage[];
  hasMore: boolean;
}

export type ChatDeleteResult = 'deleted' | 'not-found' | 'forbidden';

export function toChatMessage(doc: ChatMessageDoc, clientId?: string): ChatMessage {
  return {
    messageId: doc.messageId,
    projectId: doc.projectId,
    userId: doc.userId,
    username: doc.username,
    text: doc.text,
    createdAt: doc.createdAt.toISOString(),
    ...(clientId !== undefined && { clientId }),
  };
}

/** Trimmed text, or null when it is not a 1..2000 character string. */
export function normalizeChatText(text: unknown): string | null {
  if (typeof text !== 'string') return null;
  const trimmed = text.trim();
  return trimmed.length >= 1 && trimmed.length <= CHAT_MAX_TEXT_LENGTH ? trimmed : null;
}

// Date() alone also parses '1', '2020' or 'March 7'.
const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

/** `before` cursor: undefined when absent, null when present but not an ISO 8601 date-time. */
export function parseChatCursor(before: unknown): Date | undefined | null {
  if (before === undefined || before === null || before === '') return undefined;
  if (typeof before !== 'string' || !ISO_DATE_TIME.test(before)) return null;
  const date = new Date(before);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** `text` must already be normalised with normalizeChatText(). */
export async function createChatMessage(
  author: Pick<ChatMessageDoc, 'projectId' | 'teamId' | 'userId' | 'username'>,
  text: string,
): Promise<ChatMessageDoc> {
  const doc: ChatMessageDoc = {
    messageId: randomUUID(),
    projectId: author.projectId,
    teamId: author.teamId,
    userId: author.userId,
    username: author.username,
    text,
    createdAt: new Date(),
  };
  await Models.chatMessages().insertOne({ ...doc });
  return doc;
}

/**
 * One page of history, newest page first, each page ordered oldest -> newest.
 * The cursor is createdAt alone (ms precision), so a page never ends in the
 * middle of a millisecond: it is extended (past `limit` if need be) to hold
 * every message sharing its oldest createdAt, or `before` would skip the rest.
 */
export async function getChatHistory(projectId: string, before?: Date, limit?: unknown): Promise<ChatHistoryPage> {
  const size =
    typeof limit === 'number' && Number.isFinite(limit)
      ? Math.min(CHAT_HISTORY_MAX_LIMIT, Math.max(1, Math.floor(limit)))
      : CHAT_HISTORY_DEFAULT_LIMIT;

  const docs = await Models.chatMessages()
    .find({ projectId, ...(before && { createdAt: { $lt: before } }) })
    .sort({ createdAt: -1, _id: -1 })
    .limit(size + 1) // one extra row answers hasMore without a count
    .toArray();

  let hasMore = docs.length > size;
  let page = docs.slice(0, size);

  const oldest = page[page.length - 1]?.createdAt;
  if (oldest && docs[size]?.createdAt.getTime() === oldest.getTime()) {
    const sameMs = await Models.chatMessages().find({ projectId, createdAt: oldest }).sort({ _id: -1 }).toArray();
    page = [...page.filter((doc) => doc.createdAt.getTime() !== oldest.getTime()), ...sameMs];
    hasMore = (await Models.chatMessages().findOne({ projectId, createdAt: { $lt: oldest } })) !== null;
  }

  return { messages: page.reverse().map((doc) => toChatMessage(doc)), hasMore };
}

/** Deletes a message if `userId` wrote it or is an owner/admin of `team`. */
export async function deleteChatMessage(
  projectId: string,
  messageId: string,
  team: TeamDoc,
  userId: string,
): Promise<ChatDeleteResult> {
  const message = await Models.chatMessages().findOne({ messageId, projectId });
  if (!message) return 'not-found';
  if (message.userId !== userId && !isTeamAdmin(team, userId)) return 'forbidden';
  await Models.chatMessages().deleteOne({ messageId, projectId });
  return 'deleted';
}
