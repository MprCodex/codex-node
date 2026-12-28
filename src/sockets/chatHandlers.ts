/**
 * Team chat socket handlers: chat-send / chat-history / chat-typing.
 *
 * join-project verified team membership before setting socket.data.currentRoom
 * / projectId / teamId, so those — never ids from the payload — decide which
 * project a message belongs to. Membership can end while the socket stays
 * connected, so chat-send and chat-history re-check it on every call.
 */
import { Models } from '../models';
import {
  CHAT_MAX_TEXT_LENGTH,
  createChatMessage,
  getChatHistory,
  normalizeChatText,
  parseChatCursor,
  toChatMessage,
  type ChatMessage,
} from '../services/chatService';
import type { Ack, AppServer, AppSocket } from '../types/socket';
import { errorMessage } from '../utils/errors';
import { createLogger } from '../utils/logger';

const log = createLogger('Chat');

const RATE_LIMIT_WINDOW_MS = 10_000;
const SEND_LIMIT = 10;
// Generous: only there to stop tight loops (a client pages / types far slower).
const HISTORY_LIMIT = 20;
const TYPING_LIMIT = 20;
const CLIENT_ID_MAX_LENGTH = 64;
const NOT_JOINED = 'Join a project first';
const NO_ACCESS = 'No access to this project';
const RATE_LIMITED = 'RATE_LIMITED';

/** Untrusted client payloads. */
interface ChatSendPayload {
  text?: unknown;
  clientId?: unknown;
}
interface ChatHistoryPayload {
  before?: unknown;
  limit?: unknown;
}
interface ChatTypingPayload {
  isTyping?: unknown;
}

type ChatFailure = { success: false; error: string; code?: string };
type ChatSendResponse = { success: true; message: ChatMessage } | ChatFailure;
type ChatHistoryResponse = { success: true; messages: ChatMessage[]; hasMore: boolean } | ChatFailure;

/** The project this socket joined, or null. */
function joinedProject(socket: AppSocket): { room: string; projectId: string; teamId: string } | null {
  const { currentRoom, projectId, teamId } = socket.data;
  return currentRoom && projectId && teamId ? { room: currentRoom, projectId, teamId } : null;
}

/**
 * Sliding-window limiter: returns a function that is true while fewer than
 * `max` calls were allowed in the last RATE_LIMIT_WINDOW_MS.
 * ponytail: in-memory and per socket — single process only, and a client can
 * multiply its budget by opening more sockets. Move to Redis keyed on userId
 * if the API is ever scaled out or this gets abused.
 */
function rateLimiter(max: number): () => boolean {
  let times: number[] = [];
  return () => {
    const now = Date.now();
    times = times.filter((time) => now - time < RATE_LIMIT_WINDOW_MS);
    if (times.length >= max) return false;
    times.push(now);
    return true;
  };
}

/**
 * False once the user was removed from (or left) the team after join-project.
 * The socket is then disconnected, which runs the normal release path (room,
 * locks, voice, session), so it also stops receiving the project's broadcasts.
 * ponytail: a removed member who never calls chat-send / chat-history keeps
 * listening until they disconnect; evicting sockets from the member-removal
 * and leave-team routes would close that too.
 */
async function stillMember(socket: AppSocket, teamId: string): Promise<boolean> {
  const { userId } = socket.data;
  if (await Models.teams().findOne({ teamId, 'members.userId': userId }, { projection: { _id: 1 } })) return true;
  log.warn(`${userId} is no longer in team ${teamId}; disconnecting socket ${socket.id}`);
  setImmediate(() => socket.disconnect(true)); // after the ack is written
  return false;
}

export function registerChatHandlers(io: AppServer, socket: AppSocket): void {
  const maySend = rateLimiter(SEND_LIMIT);
  const mayLoadHistory = rateLimiter(HISTORY_LIMIT);
  const mayType = rateLimiter(TYPING_LIMIT);

  socket.on('chat-send', async (data: ChatSendPayload | undefined, callback: Ack<ChatSendResponse>) => {
    const reply = (response: ChatSendResponse): void => {
      if (typeof callback === 'function') callback(response);
    };
    try {
      const joined = joinedProject(socket);
      if (!joined) return reply({ success: false, error: NOT_JOINED });

      const text = normalizeChatText(data?.text);
      if (text === null) {
        return reply({
          success: false,
          error: `Message must be 1-${CHAT_MAX_TEXT_LENGTH} characters`,
          code: 'VALIDATION_ERROR',
        });
      }

      if (!maySend()) {
        return reply({ success: false, error: 'You are sending messages too quickly', code: RATE_LIMITED });
      }
      if (!(await stillMember(socket, joined.teamId))) return reply({ success: false, error: NO_ACCESS });

      // socket.data.username dates from the handshake; the user may have renamed
      // themselves since (PATCH /api/auth/me) and the name is stored with the message.
      const user = await Models.users().findOne({ userId: socket.data.userId }, { projection: { username: 1 } });
      if (user) socket.data.username = user.username;

      const clientId =
        typeof data?.clientId === 'string' && data.clientId.length <= CLIENT_ID_MAX_LENGTH ? data.clientId : undefined;

      const doc = await createChatMessage(
        {
          projectId: joined.projectId,
          teamId: joined.teamId,
          userId: socket.data.userId,
          username: socket.data.username,
        },
        text,
      );
      const message = toChatMessage(doc, clientId);

      io.to(joined.room).emit('chat-message', message);
      reply({ success: true, message });
    } catch (error) {
      log.error(`chat-send error: ${errorMessage(error)}`);
      reply({ success: false, error: 'Failed to send message' });
    }
  });

  socket.on('chat-history', async (data: ChatHistoryPayload | undefined, callback: Ack<ChatHistoryResponse>) => {
    if (typeof callback !== 'function') return; // nothing to answer with
    try {
      const joined = joinedProject(socket);
      if (!joined) return callback({ success: false, error: NOT_JOINED });
      if (!mayLoadHistory()) {
        return callback({ success: false, error: 'You are loading messages too quickly', code: RATE_LIMITED });
      }
      if (!(await stillMember(socket, joined.teamId))) return callback({ success: false, error: NO_ACCESS });

      const before = parseChatCursor(data?.before);
      if (before === null) return callback({ success: false, error: 'Invalid before cursor' });

      callback({ success: true, ...(await getChatHistory(joined.projectId, before, data?.limit)) });
    } catch (error) {
      log.error(`chat-history error: ${errorMessage(error)}`);
      callback({ success: false, error: 'Failed to load messages' });
    }
  });

  socket.on('chat-typing', (data: ChatTypingPayload | undefined) => {
    const joined = joinedProject(socket);
    if (!joined || typeof data?.isTyping !== 'boolean' || !mayType()) return;
    socket.to(joined.room).emit('chat-user-typing', {
      userId: socket.data.userId,
      username: socket.data.username,
      isTyping: data.isTyping,
    });
  });
}
