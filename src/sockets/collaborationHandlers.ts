import { socketLogger as log } from '../utils/logger';
import { errorMessage } from '../utils/errors';
import { Models } from '../models';
import type { AppServer, AppSocket } from '../types/socket';

// Client payloads are untrusted and relayed as-is to the room.
interface CursorPositionPayload {
  filename?: unknown;
  line?: unknown;
  column?: unknown;
  selection?: unknown;
}

interface TypingPayload {
  filename?: unknown;
  isTyping?: unknown;
}

interface NoteUpdatePayload {
  // Untrusted; persisted to projects.notes, so non-strings are dropped in the handler.
  content?: unknown;
}

// Per-project debounce timers for note persistence
const noteDebounceTimers = new Map<string, NodeJS.Timeout>();

/**
 * Register collaboration-related socket handlers
 */
export function registerCollaborationHandlers(_io: AppServer, socket: AppSocket): void {
  /**
   * Sync cursor position (for collaborative editing)
   */
  socket.on('cursor-position', async (data: CursorPositionPayload) => {
    try {
      const { filename, line, column, selection } = data;
      const { teamId, projectId, currentRoom } = socket.data;

      if (!teamId || !projectId) return;
      // Broadcasting to a null room reaches nobody — same outcome as the JS.
      if (!currentRoom) return;

      // Broadcast cursor position to others in the room
      socket.to(currentRoom).emit('user-cursor', {
        userId: socket.data.userId,
        username: socket.data.username,
        filename,
        line,
        column,
        selection,
        timestamp: Date.now()
      });
    } catch (error) {
      log.error(`Cursor position error: ${errorMessage(error)}`);
    }
  });

  /**
   * Typing indicator for collaborative editing
   */
  socket.on('typing', async (data: TypingPayload) => {
    try {
      const { filename, isTyping } = data;
      const { currentRoom } = socket.data;

      if (!currentRoom) return;

      socket.to(currentRoom).emit('user-typing', {
        userId: socket.data.userId,
        username: socket.data.username,
        filename,
        isTyping,
        timestamp: Date.now()
      });
    } catch (error) {
      log.error(`Typing indicator error: ${errorMessage(error)}`);
    }
  });

  /**
   * Notepad update for collaborative note-taking
   */
  socket.on('note-update', async (data: NoteUpdatePayload) => {
    try {
      const { content } = data;
      const { currentRoom } = socket.data;

      if (!currentRoom) return;
      if (typeof content !== 'string') return;

      // Broadcast note update to all other users in the room
      socket.to(currentRoom).emit('note-update', {
        content,
        userId: socket.data.userId,
        username: socket.data.username,
        timestamp: Date.now()
      });

      // Debounce DB persistence (2s) to avoid a write on every keystroke
      const projectId = socket.data.projectId;
      if (projectId) {
        clearTimeout(noteDebounceTimers.get(projectId));
        noteDebounceTimers.set(
          projectId,
          setTimeout(async () => {
            noteDebounceTimers.delete(projectId);
            try {
              await Models.projects().updateOne(
                { projectId },
                { $set: { notes: content } }
              );
            } catch (dbErr) {
              log.error(`Failed to persist notes for project ${projectId}: ${errorMessage(dbErr)}`);
            }
          }, 2000)
        );
      }
    } catch (error) {
      log.error(`Note update error: ${errorMessage(error)}`);
    }
  });
}
