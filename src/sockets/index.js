const { socketLogger: log } = require('../utils/logger');

// Import auth middleware
const { createAuthMiddleware } = require('./socketAuth');

// Import handler modules
const { registerSessionHandlers } = require('./sessionHandlers');
const { registerFileLockHandlers } = require('./fileLockHandlers');
const { registerFileCrudHandlers } = require('./fileCrudHandlers');
const { registerCollaborationHandlers } = require('./collaborationHandlers');
const { registerTerminalHandlers } = require('./terminalHandlers');
const { registerContainerHandlers } = require('./containerHandlers');
const { registerVoiceChatHandlers } = require('./voiceChatHandlers');

// AI modules
const { registerAIHandlers } = require('../ai-modules');

/**
 * Initialize Socket.io handlers
 */
function initializeSocketHandlers(io) {
  // Authentication middleware for Socket.io
  io.use(createAuthMiddleware());

  io.on('connection', (socket) => {
    log.info(`User connected: ${socket.username} (${socket.userId})`);

    // Register all handler modules
    registerSessionHandlers(io, socket);
    registerFileLockHandlers(io, socket);
    registerFileCrudHandlers(io, socket);
    registerCollaborationHandlers(io, socket);
    registerTerminalHandlers(io, socket);
    registerContainerHandlers(io, socket);
    registerVoiceChatHandlers(io, socket);
    registerAIHandlers(io, socket);
  });

  log.info('Socket.io handlers initialized');
}

module.exports = { initializeSocketHandlers };
