import { Models } from '../models';
import DockerUtils from '../utils/docker';
import containerService from '../services/containerService';
import { socketLogger as log } from '../utils/logger';
import { errorMessage } from '../utils/errors';
import { isTeamMember } from '../plugins/auth';
import type { AppServer, AppSocket } from '../types/socket';
import { activeSessions, projectStreamProcesses, type ActiveSession } from './socketState';
import { leaveVoiceRoom } from './voiceChatHandlers';

/** Untrusted client payload of `join-project`. */
interface JoinProjectPayload {
  teamId?: unknown;
  projectId?: unknown;
}

const LAST_USER_STOP_DELAY_MS = Math.max(
  0,
  Number.parseInt(process.env.LAST_USER_CONTAINER_STOP_DELAY_MS || '0', 10) || 0
);

function getRoomSize(io: AppServer, roomName: string): number {
  return io.sockets.adapter.rooms.get(roomName)?.size || 0;
}

async function stopContainerIfProjectEmpty(
  io: AppServer,
  teamId: string,
  projectId: string,
  reason: string,
): Promise<void> {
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
    log.error(`Failed to stop container for ${projectId}: ${errorMessage(error)}`);
  }
}

function scheduleStopIfProjectEmpty(io: AppServer, teamId: string, projectId: string, reason: string): void {
  setTimeout(async () => {
    try {
      await stopContainerIfProjectEmpty(io, teamId, projectId, reason);
    } catch (error) {
      log.error(`Delayed stop check failed for ${projectId}: ${errorMessage(error)}`);
    }
  }, LAST_USER_STOP_DELAY_MS);
}

async function releaseSocketProjectState(
  io: AppServer,
  socket: AppSocket,
  session: ActiveSession,
  leaveReason: string,
): Promise<void> {
  const { teamId, projectId } = session;
  const roomName = `${teamId}-${projectId}`;

  // The call belongs to the project: leaving / switching must not leave a ghost voice participant.
  leaveVoiceRoom(io, socket);

  // Drop the project context before the first await: a voice-join / chat-send
  // processed while the release is in flight must not act on the old project.
  const wasCurrentRoom = socket.data.currentRoom === roomName;
  if (wasCurrentRoom) {
    socket.data.currentRoom = null;
    socket.data.teamId = null;
    socket.data.projectId = null;
  }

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
        userId: socket.data.userId
      });
    }
    log.debug(`Released ${userLocks.length} file locks for user ${socket.data.username}`);
  }

  await Models.sessions().deleteOne({ socketId: socket.id });
  activeSessions.delete(socket.id);

  if (wasCurrentRoom) {
    socket.to(roomName).emit('user-left', {
      userId: socket.data.userId,
      username: socket.data.username,
      reason: leaveReason
    });
  }

  socket.leave(roomName);
  if (socket.data.currentRoom === roomName) {
    socket.data.currentRoom = null;
    // Don't leave ids of the released project behind (a failed join after a
    // switch would otherwise keep pointing handlers at the old project).
    socket.data.teamId = null;
    socket.data.projectId = null;
  }

  scheduleStopIfProjectEmpty(io, teamId, projectId, leaveReason);

  // Stop terminal stream once room is empty
  if (getRoomSize(io, roomName) === 0) {
    const streamProcess = projectStreamProcesses.get(projectId);
    if (streamProcess) {
      streamProcess.kill();
      projectStreamProcesses.delete(projectId);
    }
  }
}

/**
 * Register session-related socket handlers
 */
export function registerSessionHandlers(io: AppServer, socket: AppSocket): void {
  /**
   * Join a team/project room
   */
  socket.on('join-project', async (data: JoinProjectPayload) => {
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

      // Non-string ids can never name a real team/project; reject them with the
      // same error instead of passing client-controlled objects into the queries.
      if (typeof teamId !== 'string' || typeof projectId !== 'string') {
        return socket.emit('error', { message: 'Invalid team or project' });
      }

      // Verify access
      const team = await Models.teams().findOne({ teamId });
      const project = await Models.projects().findOne({ projectId });

      if (!team || !project || project.teamId !== teamId) {
        return socket.emit('error', { message: 'Invalid team or project' });
      }

      if (!isTeamMember(team, socket.data.userId)) {
        return socket.emit('error', { message: 'Not a team member' });
      }

      // Join room
      const roomName = `${teamId}-${projectId}`;
      socket.join(roomName);
      socket.data.currentRoom = roomName;
      socket.data.teamId = teamId;
      socket.data.projectId = projectId;

      // Save session
      activeSessions.set(socket.id, {
        userId: socket.data.userId,
        teamId,
        projectId,
        connectedAt: new Date()
      });

      // Upsert: a repeated join-project on the same socket must not leave
      // duplicate session rows (release only deletes one per socketId).
      await Models.sessions().updateOne(
        { socketId: socket.id },
        {
          $set: {
            userId: socket.data.userId,
            teamId,
            projectId,
            activeFiles: [],
            connectedAt: new Date(),
            lastActivity: new Date()
          }
        },
        { upsert: true }
      );

      // Clean up any stale locks from previous sessions for this user
      await Models.fileLocks().deleteMany({
        teamId,
        projectId,
        lockedBy: socket.data.userId,
        socketId: { $ne: socket.id }
      });

      // Ensure container is actually running after reconnect/restart
      let dockerStatus: string | null = null;
      if (project.container?.containerId) {
        try {
          dockerStatus = await DockerUtils.getContainerStatus(project.container.containerId);
        } catch (statusError) {
          log.warn(`Could not check container status: ${errorMessage(statusError)}`);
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
          log.warn(`Could not start container: ${errorMessage(containerError)}`);
          socket.emit('container-error', {
            projectId,
            error: errorMessage(containerError)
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
        userId: socket.data.userId,
        username: socket.data.username
      });

      socket.emit('joined-project', {
        message: 'Successfully joined project',
        projectId,
        teamId,
        notes: project.notes || ''
      });

      log.info(`${socket.data.username} joined project ${projectId}`);
    } catch (error) {
      log.error(`Join project error: ${errorMessage(error)}`);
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
      socket.data.teamId = null;
      socket.data.projectId = null;

      socket.emit('left-project', {
        message: 'Successfully left project'
      });
    } catch (error) {
      log.error(`Leave project error: ${errorMessage(error)}`);
      socket.emit('error', { message: 'Failed to leave project' });
    }
  });

  /**
   * Handle disconnection
   */
  socket.on('disconnect', async () => {
    try {
      log.info(`User disconnected: ${socket.data.username}`);

      const session = activeSessions.get(socket.id);

      if (session) {
        await releaseSocketProjectState(io, socket, session, 'disconnected');
      }
    } catch (error) {
      log.error(`Disconnect handler error: ${errorMessage(error)}`);
    }
  });
}
