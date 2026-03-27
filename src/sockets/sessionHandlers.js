const { Models } = require('../models');
const DockerUtils = require('../utils/docker');
const containerService = require('../services/containerService');
const { socketLogger: log } = require('../utils/logger');
const { activeSessions, projectStreamProcesses } = require('./socketState');

const LAST_USER_STOP_DELAY_MS = Math.max(
  0,
  Number.parseInt(process.env.LAST_USER_CONTAINER_STOP_DELAY_MS || '0', 10) || 0
);

function getRoomSize(io, roomName) {
  return io.sockets.adapter.rooms.get(roomName)?.size || 0;
}

async function stopContainerIfProjectEmpty(io, teamId, projectId, reason) {
  const roomName = `${teamId}-${projectId}`;
  const roomSize = getRoomSize(io, roomName);

  if (roomSize > 0) {
    log.debug(
      `Skip stop for ${projectId}: ${roomSize} active socket(s) still in room (${reason})`
    );
    return;
  }

  const project = await Models.projects().findOne({ projectId });
  if (!project?.container?.containerId) {
    return;
  }

  const status = project.container.status;
  if (status !== 'running' && status !== 'paused') {
    return;
  }

  try {
    await containerService.stopContainer(projectId, false);
    log.info(`Project ${projectId} container stopped (${reason})`);
  } catch (error) {
    log.error(`Failed to stop container for ${projectId}: ${error.message}`);
  }
}

function scheduleStopIfProjectEmpty(io, teamId, projectId, reason) {
  setTimeout(async () => {
    try {
      await stopContainerIfProjectEmpty(io, teamId, projectId, reason);
    } catch (error) {
      log.error(`Delayed stop check failed for ${projectId}: ${error.message}`);
    }
  }, LAST_USER_STOP_DELAY_MS);
}

async function releaseSocketProjectState(io, socket, session, leaveReason) {
  const { teamId, projectId } = session;
  const roomName = `${teamId}-${projectId}`;

  // Find all files locked by this user BEFORE deleting
  const userLocks = await Models.fileLocks().find({
    socketId: socket.id
  }).toArray();

  // Remove all locks held by this user
  await Models.fileLocks().deleteMany({
    socketId: socket.id
  });

  // Emit file-closed for each file that was locked
  if (userLocks.length > 0) {
    for (const lock of userLocks) {
      socket.to(roomName).emit('file-closed', {
        filename: lock.filename,
        userId: socket.userId
      });
    }
    log.debug(`Released ${userLocks.length} file locks for user ${socket.username}`);
  }

  await Models.sessions().deleteOne({ socketId: socket.id });
  activeSessions.delete(socket.id);

  if (socket.currentRoom === roomName) {
    socket.to(roomName).emit('user-left', {
      userId: socket.userId,
      username: socket.username,
      reason: leaveReason
    });
  }

  socket.leave(roomName);
  if (socket.currentRoom === roomName) {
    socket.currentRoom = null;
  }

  scheduleStopIfProjectEmpty(io, teamId, projectId, leaveReason);

  // Stop terminal stream once room is empty
  if (projectStreamProcesses.has(projectId) && getRoomSize(io, roomName) === 0) {
    projectStreamProcesses.get(projectId).kill();
    projectStreamProcesses.delete(projectId);
  }
}

/**
 * Register session-related socket handlers
 */
function registerSessionHandlers(io, socket) {
  /**
   * Join a team/project room
   */
  socket.on('join-project', async (data) => {
    try {
      const { teamId, projectId } = data;

      // If user was already in a different project on this socket,
      // cleanly leave it first so its container can be stopped.
      const previousSession = activeSessions.get(socket.id);
      if (
        previousSession &&
        (previousSession.teamId !== teamId || previousSession.projectId !== projectId)
      ) {
        await releaseSocketProjectState(io, socket, previousSession, 'switched-project');
      }

      // Verify access
      const team = await Models.teams().findOne({ teamId });
      const project = await Models.projects().findOne({ projectId });

      if (!team || !project || project.teamId !== teamId) {
        return socket.emit('error', { message: 'Invalid team or project' });
      }

      const isMember = team.members.some(m => String(m.userId) === String(socket.userId));
      if (!isMember) {
        return socket.emit('error', { message: 'Not a team member' });
      }

      // Join room
      const roomName = `${teamId}-${projectId}`;
      socket.join(roomName);
      socket.currentRoom = roomName;
      socket.teamId = teamId;
      socket.projectId = projectId;

      // Save session
      activeSessions.set(socket.id, {
        userId: socket.userId,
        teamId,
        projectId,
        connectedAt: new Date()
      });

      await Models.sessions().insertOne({
        socketId: socket.id,
        userId: socket.userId,
        teamId,
        projectId,
        activeFiles: [],
        connectedAt: new Date(),
        lastActivity: new Date()
      });

      // Clean up any stale locks from previous sessions for this user
      await Models.fileLocks().deleteMany({
        teamId,
        projectId,
        lockedBy: socket.userId,
        socketId: { $ne: socket.id }
      });

      // Ensure container is actually running after reconnect/restart
      let dockerStatus = null;
      if (project.container?.containerId) {
        try {
          dockerStatus = await DockerUtils.getContainerStatus(project.container.containerId);
        } catch (statusError) {
          log.warn(`Could not check container status: ${statusError.message}`);
        }
      }

      const needsStart =
        project.container?.status === 'paused' ||
        project.container?.status === 'stopped' ||
        (project.container?.containerId && dockerStatus !== 'running');

      if (needsStart) {
        try {
          const containerDetails = await containerService.startContainer(projectId);
          socket.emit('container-status', {
            projectId,
            containerId: containerDetails.containerId,
            status: 'running',
            hostPort: containerDetails.hostPort,
            internalPort: containerDetails.internalPort
          });
        } catch (containerError) {
          log.warn(`Could not start container: ${containerError.message}`);
          socket.emit('container-error', {
            projectId,
            error: containerError.message
          });
        }
      } else if (project.container?.status === 'running') {
        // Emit current container status
        socket.emit('container-status', {
          projectId,
          containerId: project.container.containerId,
          status: 'running',
          hostPort: project.container.hostPort,
          internalPort: project.container.internalPort
        });
      }

      // Send active locks to the new user
      const locks = await Models.fileLocks().find({ teamId, projectId }).toArray();
      socket.emit('active-locks', { locks });

      // Notify others
      socket.to(roomName).emit('user-joined', {
        userId: socket.userId,
        username: socket.username
      });

      socket.emit('joined-project', {
        message: 'Successfully joined project',
        projectId,
        teamId,
        notes: project.notes || ''
      });

      log.info(`${socket.username} joined project ${projectId}`);
    } catch (error) {
      log.error(`Join project error: ${error.message}`);
      socket.emit('error', { message: 'Failed to join project' });
    }
  });

  /**
   * Explicitly leave current project without disconnecting socket
   */
  socket.on('leave-project', async () => {
    try {
      const session = activeSessions.get(socket.id);
      if (!session) {
        return;
      }

      await releaseSocketProjectState(io, socket, session, 'left-project');
      socket.teamId = null;
      socket.projectId = null;

      socket.emit('left-project', {
        message: 'Successfully left project'
      });
    } catch (error) {
      log.error(`Leave project error: ${error.message}`);
      socket.emit('error', { message: 'Failed to leave project' });
    }
  });

  /**
   * Handle disconnection
   */
  socket.on('disconnect', async () => {
    try {
      log.info(`User disconnected: ${socket.username}`);

      const session = activeSessions.get(socket.id);
      
      if (session) {
        await releaseSocketProjectState(io, socket, session, 'disconnected');
      }
    } catch (error) {
      log.error(`Disconnect handler error: ${error.message}`);
    }
  });
}

module.exports = { registerSessionHandlers };
