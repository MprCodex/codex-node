const containerService = require('../services/containerService');
const { authorizeProject } = require('./socketAuth');
const { socketLogger: log } = require('../utils/logger');

/**
 * Register container management socket handlers
 */
function registerContainerHandlers(io, socket) {
  /**
   * Start project container
   */
  socket.on('start-container', async (data) => {
    try {
      const projectId = data?.projectId || socket.projectId;

      if (!projectId) {
        return socket.emit('error', { message: 'Project ID required' });
      }

      // AUTHZ — sockets bypass HTTP middleware; check team membership inline.
      const ctx = await authorizeProject(socket, projectId);
      if (!ctx) return socket.emit('container-error', { projectId, error: 'Forbidden' });

      socket.emit('container-logs', {
        timestamp: new Date(),
        level: 'info',
        message: 'Starting container...'
      });

      const containerDetails = await containerService.startContainer(projectId);

      socket.emit('container-status', {
        projectId,
        containerId: containerDetails.containerId,
        status: 'running',
        hostPort: containerDetails.hostPort,
        internalPort: containerDetails.internalPort
      });

      // Notify room members
      if (socket.currentRoom) {
        socket.to(socket.currentRoom).emit('container-status', {
          projectId,
          containerId: containerDetails.containerId,
          status: 'running',
          hostPort: containerDetails.hostPort,
          internalPort: containerDetails.internalPort
        });
      }

      socket.emit('container-logs', {
        timestamp: new Date(),
        level: 'info',
        message: 'Container started successfully'
      });
    } catch (error) {
      log.error(`Start container error: ${error.message}`);
      socket.emit('container-error', {
        projectId: data?.projectId || socket.projectId,
        error: error.message
      });
    }
  });

  /**
   * Stop/pause project container
   */
  socket.on('stop-container', async (data) => {
    try {
      const projectId = data?.projectId || socket.projectId;
      const pause = data?.pause !== false; // Default to pause

      if (!projectId) {
        return socket.emit('error', { message: 'Project ID required' });
      }

      const ctx = await authorizeProject(socket, projectId);
      if (!ctx) return socket.emit('container-error', { projectId, error: 'Forbidden' });

      socket.emit('container-logs', {
        timestamp: new Date(),
        level: 'info',
        message: pause ? 'Pausing container...' : 'Stopping container...'
      });

      await containerService.stopContainer(projectId, pause);

      const status = pause ? 'paused' : 'stopped';

      socket.emit('container-status', {
        projectId,
        status
      });

      // Notify room members
      if (socket.currentRoom) {
        socket.to(socket.currentRoom).emit('container-status', {
          projectId,
          status
        });
      }

      socket.emit('container-logs', {
        timestamp: new Date(),
        level: 'info',
        message: `Container ${status} successfully`
      });
    } catch (error) {
      log.error(`Stop container error: ${error.message}`);
      socket.emit('container-error', {
        projectId: data?.projectId || socket.projectId,
        error: error.message
      });
    }
  });

  /**
   * Get container status
   */
  socket.on('get-container-status', async (data) => {
    try {
      const projectId = data?.projectId || socket.projectId;

      if (!projectId) {
        return socket.emit('error', { message: 'Project ID required' });
      }

      const ctx = await authorizeProject(socket, projectId);
      if (!ctx) return socket.emit('container-error', { projectId, error: 'Forbidden' });

      const containerDetails = await containerService.getProjectContainer(projectId);

      if (containerDetails) {
        socket.emit('container-status', {
          projectId,
          containerId: containerDetails.containerId,
          status: containerDetails.status,
          hostPort: containerDetails.hostPort,
          internalPort: containerDetails.internalPort,
          assignedAt: containerDetails.assignedAt
        });
      } else {
        socket.emit('container-status', {
          projectId,
          status: 'not-assigned'
        });
      }
    } catch (error) {
      log.error(`Get container status error: ${error.message}`);
      socket.emit('container-error', {
        projectId: data?.projectId || socket.projectId,
        error: error.message
      });
    }
  });

  /**
   * Execute command in container (via socket)
   */
  socket.on('container-exec', async (data) => {
    try {
      const { command } = data;
      const projectId = data?.projectId || socket.projectId;

      if (!projectId || !command) {
        return socket.emit('error', { message: 'Project ID and command required' });
      }

      const ctx = await authorizeProject(socket, projectId);
      if (!ctx) return socket.emit('container-error', { projectId, error: 'Forbidden' });

      const result = await containerService.execInContainer(projectId, command);

      socket.emit('container-exec-result', {
        projectId,
        command,
        code: result.code,
        stdout: result.stdout,
        stderr: result.stderr
      });
    } catch (error) {
      log.error(`Container exec error: ${error.message}`);
      socket.emit('container-error', {
        projectId: data?.projectId || socket.projectId,
        error: error.message
      });
    }
  });
}

module.exports = { registerContainerHandlers };
