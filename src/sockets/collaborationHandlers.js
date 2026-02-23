const { socketLogger: log } = require('../utils/logger');

/**
 * Register collaboration-related socket handlers
 */
function registerCollaborationHandlers(io, socket) {
  /**
   * Sync cursor position (for collaborative editing)
   */
  socket.on('cursor-position', async (data) => {
    try {
      const { filename, line, column, selection } = data;
      const { teamId, projectId } = socket;

      if (!teamId || !projectId) return;

      // Broadcast cursor position to others in the room
      socket.to(socket.currentRoom).emit('user-cursor', {
        userId: socket.userId,
        username: socket.username,
        filename,
        line,
        column,
        selection,
        timestamp: Date.now()
      });
    } catch (error) {
      log.error(`Cursor position error: ${error.message}`);
    }
  });

  /**
   * Typing indicator for collaborative editing
   */
  socket.on('typing', async (data) => {
    try {
      const { filename, isTyping } = data;

      if (!socket.currentRoom) return;

      socket.to(socket.currentRoom).emit('user-typing', {
        userId: socket.userId,
        username: socket.username,
        filename,
        isTyping,
        timestamp: Date.now()
      });
    } catch (error) {
      log.error(`Typing indicator error: ${error.message}`);
    }
  });

  /**
   * Notepad update for collaborative note-taking
   */
  socket.on('note-update', async (data) => {
    try {
      const { content } = data;

      if (!socket.currentRoom) return;

      // Broadcast note update to all other users in the room
      socket.to(socket.currentRoom).emit('note-update', {
        content,
        userId: socket.userId,
        username: socket.username,
        timestamp: Date.now()
      });
    } catch (error) {
      log.error(`Note update error: ${error.message}`);
    }
  });
}

module.exports = { registerCollaborationHandlers };
