const { Models } = require('../models');
const DockerUtils = require('../utils/docker');
const containerService = require('../services/containerService');
const { socketLogger: log } = require('../utils/logger');
const { activeSessions, projectStreamProcesses } = require('./socketState');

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
        teamId
      });

      log.info(`${socket.username} joined project ${projectId}`);
    } catch (error) {
      log.error(`Join project error: ${error.message}`);
      socket.emit('error', { message: 'Failed to join project' });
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
        const { teamId, projectId } = session;

        // Find all files locked by this user BEFORE deleting
        const userLocks = await Models.fileLocks().find({
          socketId: socket.id
        }).toArray();

        // Remove all locks held by this user
        await Models.fileLocks().deleteMany({
          socketId: socket.id
        });

        // Emit file-closed for each file that was locked
        // This notifies other users that these files are now available
        if (socket.currentRoom && userLocks.length > 0) {
          for (const lock of userLocks) {
            socket.to(socket.currentRoom).emit('file-closed', {
              filename: lock.filename,
              userId: socket.userId
            });
          }
          log.debug(`Released ${userLocks.length} file locks for disconnected user ${socket.username}`);
        }

        // Remove session
        await Models.sessions().deleteOne({ socketId: socket.id });
        activeSessions.delete(socket.id);

        // Notify others
        if (socket.currentRoom) {
          socket.to(socket.currentRoom).emit('user-left', {
            userId: socket.userId,
            username: socket.username
          });
        }

        // Check if anyone else is in the project
        const remainingSessions = await Models.sessions().countDocuments({
          teamId,
          projectId
        });

        // Pause container if no one is connected
        if (remainingSessions === 0) {
          const project = await Models.projects().findOne({ projectId });
          
          if (project && project.container?.status === 'running') {
            setTimeout(async () => {
              // Double check after delay
              const stillEmpty = await Models.sessions().countDocuments({
                teamId,
                projectId
              });

              if (stillEmpty === 0) {
                try {
                  await containerService.stopContainer(projectId, true); // pause=true
                  log.info(`Project ${projectId} container paused due to inactivity`);
                } catch (err) {
                  log.error(`Failed to pause container for ${projectId}: ${err.message}`);
                }
              }
            }, parseInt(process.env.SESSION_IDLE_TIMEOUT_MS) || 30000);
          }

          // Stop terminal stream
          if (projectStreamProcesses.has(projectId)) {
            projectStreamProcesses.get(projectId).kill();
            projectStreamProcesses.delete(projectId);
          }
        }
      }
    } catch (error) {
      log.error(`Disconnect handler error: ${error.message}`);
    }
  });
}

module.exports = { registerSessionHandlers };
