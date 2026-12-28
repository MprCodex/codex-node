import containerService from '../services/containerService';
import { authorizeProject } from './socketAuth';
import { socketLogger as log } from '../utils/logger';
import { errorMessage } from '../utils/errors';
import type { AppServer, AppSocket } from '../types/socket';

/** Untrusted client payload shared by the container events. */
interface ContainerPayload {
  projectId?: unknown;
  pause?: unknown;
  command?: unknown;
}

type Payload = ContainerPayload | null | undefined;

/**
 * Register container management socket handlers
 */
export function registerContainerHandlers(_io: AppServer, socket: AppSocket): void {
  const resolveProjectId = (data: Payload): unknown => data?.projectId || socket.data.projectId;

  const emitContainerError = (data: Payload, error: unknown): void => {
    socket.emit('container-error', {
      projectId: resolveProjectId(data),
      error: errorMessage(error)
    });
  };

  /**
   * Start project container
   */
  socket.on('start-container', async (data: Payload) => {
    try {
      const projectId = resolveProjectId(data);

      if (!projectId) {
        return socket.emit('error', { message: 'Project ID required' });
      }

      // AUTHZ — sockets bypass HTTP middleware; check team membership inline.
      // (authorizeProject rejects non-string ids; the typeof check only narrows.)
      if (typeof projectId !== 'string') return socket.emit('container-error', { projectId, error: 'Forbidden' });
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
      if (socket.data.currentRoom) {
        socket.to(socket.data.currentRoom).emit('container-status', {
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
      log.error(`Start container error: ${errorMessage(error)}`);
      emitContainerError(data, error);
    }
  });

  /**
   * Stop/pause project container
   */
  socket.on('stop-container', async (data: Payload) => {
    try {
      const projectId = resolveProjectId(data);
      const pause = data?.pause !== false; // Default to pause

      if (!projectId) {
        return socket.emit('error', { message: 'Project ID required' });
      }

      if (typeof projectId !== 'string') return socket.emit('container-error', { projectId, error: 'Forbidden' });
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
      if (socket.data.currentRoom) {
        socket.to(socket.data.currentRoom).emit('container-status', {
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
      log.error(`Stop container error: ${errorMessage(error)}`);
      emitContainerError(data, error);
    }
  });

  /**
   * Get container status
   */
  socket.on('get-container-status', async (data: Payload) => {
    try {
      const projectId = resolveProjectId(data);

      if (!projectId) {
        return socket.emit('error', { message: 'Project ID required' });
      }

      if (typeof projectId !== 'string') return socket.emit('container-error', { projectId, error: 'Forbidden' });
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
      log.error(`Get container status error: ${errorMessage(error)}`);
      emitContainerError(data, error);
    }
  });

  /**
   * Execute command in container (via socket)
   */
  socket.on('container-exec', async (data: Payload) => {
    try {
      // Parity with the original `const { command } = data`: a missing payload lands on 'container-error'.
      if (data == null) throw new TypeError(`Cannot destructure property 'command' of 'data' as it is ${data}.`);
      const command = data.command;
      const projectId = resolveProjectId(data);

      if (!projectId || !command) {
        return socket.emit('error', { message: 'Project ID and command required' });
      }

      if (typeof projectId !== 'string') return socket.emit('container-error', { projectId, error: 'Forbidden' });
      const ctx = await authorizeProject(socket, projectId);
      if (!ctx) return socket.emit('container-error', { projectId, error: 'Forbidden' });

      // After authz so a malformed command from a non-member still gets 'Forbidden', as before.
      if (typeof command !== 'string') throw new TypeError('command must be a string');

      const result = await containerService.execInContainer(projectId, command);

      socket.emit('container-exec-result', {
        projectId,
        command,
        code: result.code,
        stdout: result.stdout,
        stderr: result.stderr
      });
    } catch (error) {
      log.error(`Container exec error: ${errorMessage(error)}`);
      emitContainerError(data, error);
    }
  });
}
