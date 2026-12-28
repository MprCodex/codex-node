import { socketLogger as log } from '../utils/logger';
import type { AppServer } from '../types/socket';

// Import auth middleware
import { createAuthMiddleware } from './socketAuth';

// Import handler modules
import { registerSessionHandlers } from './sessionHandlers';
import { registerFileLockHandlers } from './fileLockHandlers';
import { registerFileCrudHandlers } from './fileCrudHandlers';
import { registerCollaborationHandlers } from './collaborationHandlers';
import { registerTerminalHandlers } from './terminalHandlers';
import { registerContainerHandlers } from './containerHandlers';
import { registerVoiceChatHandlers } from './voiceChatHandlers';
import { registerChatHandlers } from './chatHandlers';

// AI modules
import { registerAIHandlers } from '../ai-modules';

/**
 * Initialize Socket.io handlers
 */
export function initializeSocketHandlers(io: AppServer): void {
  // Authentication middleware for Socket.io
  io.use(createAuthMiddleware());

  io.on('connection', (socket) => {
    log.info(`User connected: ${socket.data.username} (${socket.data.userId})`);

    // Register all handler modules
    registerSessionHandlers(io, socket);
    registerFileLockHandlers(io, socket);
    registerFileCrudHandlers(io, socket);
    registerCollaborationHandlers(io, socket);
    registerTerminalHandlers(io, socket);
    registerContainerHandlers(io, socket);
    registerVoiceChatHandlers(io, socket);
    registerChatHandlers(io, socket);
    registerAIHandlers(io, socket);
  });

  log.info('Socket.io handlers initialized');
}
