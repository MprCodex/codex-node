const { Models } = require('../models');
const { socketLogger: log } = require('../utils/logger');
const { debouncedFileSave, activeSessions } = require('./socketState');

async function ensureProjectContext(socket, payloadTeamId, payloadProjectId) {
  const teamId = socket.teamId || payloadTeamId;
  const projectId = socket.projectId || payloadProjectId;

  if (!teamId || !projectId) {
    return null;
  }

  const team = await Models.teams().findOne({ teamId });
  const project = await Models.projects().findOne({ projectId });

  if (!team || !project || project.teamId !== teamId) {
    return null;
  }

  const isMember = team.members.some((m) => String(m.userId) === String(socket.userId));
  if (!isMember) {
    return null;
  }

  const roomName = `${teamId}-${projectId}`;
  if (socket.currentRoom && socket.currentRoom !== roomName) {
    socket.leave(socket.currentRoom);
  }

  socket.join(roomName);
  socket.currentRoom = roomName;
  socket.teamId = teamId;
  socket.projectId = projectId;

  activeSessions.set(socket.id, {
    userId: socket.userId,
    teamId,
    projectId,
    connectedAt: new Date()
  });

  await Models.sessions().updateOne(
    { socketId: socket.id },
    {
      $set: {
        userId: socket.userId,
        teamId,
        projectId,
        lastActivity: new Date()
      },
      $setOnInsert: {
        activeFiles: [],
        connectedAt: new Date()
      }
    },
    { upsert: true }
  );

  return { teamId, projectId };
}

/**
 * Register file lock related socket handlers
 */
function registerFileLockHandlers(io, socket) {
  /**
   * Open a file (acquire lock)
   */
  socket.on('open-file', async (data) => {
    try {
      const { filename, teamId: payloadTeamId, projectId: payloadProjectId } = data;
      const context = await ensureProjectContext(socket, payloadTeamId, payloadProjectId);

      if (!context) {
        log.warn(`open-file: User ${socket.username} not in a project (teamId: ${socket.teamId || payloadTeamId}, projectId: ${socket.projectId || payloadProjectId})`);
        return socket.emit('error', { message: 'Not in a project. Join the project and try again.' });
      }

      const { teamId, projectId } = context;

      if (!filename) {
        return socket.emit('error', { message: 'Filename is required' });
      }

      log.debug(`open-file: ${socket.username} trying to open ${filename} in project ${projectId}`);

      // Enforce single active lock per user per project. If this user left a lock
      // behind on another file (e.g. due to a fast file switch or missed close event),
      // clean it up now and notify the room so others see the file as unlocked.
      const staleUserLocks = await Models.fileLocks()
        .find({
          teamId,
          projectId,
          lockedBy: socket.userId,
          filename: { $ne: filename }
        })
        .toArray();

      if (staleUserLocks.length > 0) {
        await Models.fileLocks().deleteMany({
          teamId,
          projectId,
          lockedBy: socket.userId,
          filename: { $ne: filename }
        });

        // Keep the session's activeFiles in sync
        await Models.sessions().updateOne(
          { socketId: socket.id },
          { $pull: { activeFiles: { $in: staleUserLocks.map((l) => l.filename) } } }
        );

        // Broadcast unlocks so other users update their UIs
        if (socket.currentRoom) {
          for (const lock of staleUserLocks) {
            io.to(socket.currentRoom).emit('file-closed', {
              filename: lock.filename,
              userId: socket.userId
            });
          }
        }

        log.debug(
          `${socket.username} had ${staleUserLocks.length} stale lock(s) cleared before opening ${filename}`
        );
      }

      // Check if file is already locked
      const existingLock = await Models.fileLocks().findOne({
        teamId,
        projectId,
        filename
      });

      if (existingLock) {
        // If locked by current user, just update the timestamp
        if (existingLock.lockedBy === socket.userId) {
          await Models.fileLocks().updateOne(
            { teamId, projectId, filename },
            { $set: { socketId: socket.id, timestamp: new Date() } }
          );
          log.debug(`${socket.username} re-opened file: ${filename}`);
        } else {
          // Check if the lock holder's session is still active
          const lockHolderSession = await Models.sessions().findOne({
            socketId: existingLock.socketId
          });

          if (!lockHolderSession) {
            // Stale lock - the socket is no longer connected
            log.warn(`Cleaning up stale lock on ${filename} from disconnected socket ${existingLock.socketId}`);
            await Models.fileLocks().deleteOne({
              teamId,
              projectId,
              filename
            });

            // Now create lock for the requesting user
            await Models.fileLocks().insertOne({
              teamId,
              projectId,
              filename,
              lockedBy: socket.userId,
              socketId: socket.id,
              timestamp: new Date()
            });
            log.debug(`${socket.username} acquired lock on ${filename} (after stale lock cleanup)`);
          } else {
            // Lock is valid - locked by another active user
            const lockOwner = await Models.users().findOne({ userId: existingLock.lockedBy });
            log.debug(`${socket.username} blocked from ${filename} - locked by ${lockOwner?.username || existingLock.lockedBy}`);
            return socket.emit('file-locked', {
              filename,
              lockedBy: existingLock.lockedBy,
              lockedByUsername: lockOwner?.username || 'Unknown user',
              message: `File is locked by ${lockOwner?.username || 'another user'}`
            });
          }
        }
      } else {
        // Create new lock
        await Models.fileLocks().insertOne({
          teamId,
          projectId,
          filename,
          lockedBy: socket.userId,
          socketId: socket.id,
          timestamp: new Date()
        });
        log.debug(`${socket.username} acquired lock on ${filename}`);
      }

      // Update session
      await Models.sessions().updateOne(
        { socketId: socket.id },
        {
          $addToSet: { activeFiles: filename },
          $set: { lastActivity: new Date() }
        }
      );

      // Broadcast to team
      io.to(socket.currentRoom).emit('file-opened', {
        filename,
        userId: socket.userId,
        username: socket.username
      });

      log.debug(`${socket.username} opened file: ${filename}`);
    } catch (error) {
      log.error(`Open file error: ${error.message}`);
      socket.emit('error', { message: 'Failed to open file' });
    }
  });

  /**
   * Close a file (release lock)
   */
  socket.on('close-file', async (data) => {
    try {
      const { filename } = data;
      const { teamId, projectId } = socket;

      if (!teamId || !projectId) {
        log.warn(`close-file: User ${socket.username} not in a project (teamId: ${teamId}, projectId: ${projectId})`);
        return socket.emit('error', { message: 'Not in a project' });
      }

      if (!filename) {
        return socket.emit('error', { message: 'Filename is required' });
      }

      log.debug(`close-file: ${socket.username} closing ${filename} in project ${projectId}`);

      // Remove lock and verify it was deleted
      const deleteResult = await Models.fileLocks().deleteOne({
        teamId,
        projectId,
        filename,
        lockedBy: socket.userId
      });

      if (deleteResult.deletedCount === 0) {
        // This is expected behavior - the lock may have already been cleaned up
        // by the open-file handler when the user switched to a different file.
        // Use debug level since this is not an error condition.
        log.debug(`close-file: No lock found for ${filename} by ${socket.username} (already released or never acquired)`);
      } else {
        log.debug(`close-file: Lock released for ${filename} by ${socket.username}`);
      }

      // Update session
      await Models.sessions().updateOne(
        { socketId: socket.id },
        { $pull: { activeFiles: filename } }
      );

      // Broadcast to team - always broadcast so other users can update their state
      io.to(socket.currentRoom).emit('file-closed', {
        filename,
        userId: socket.userId
      });

      log.debug(`${socket.username} closed file: ${filename}`);
    } catch (error) {
      log.error(`Close file error: ${error.message}`);
      socket.emit('error', { message: 'Failed to close file' });
    }
  });

  /**
   * File edit event (for real-time sync)
   */
  socket.on('file-edit', async (data) => {
    try {
      const { filename, content, diff } = data;
      const { teamId, projectId } = socket;

      if (!teamId || !projectId) {
        return socket.emit('error', { message: 'Not in a project' });
      }

      // Atomic acquire-or-verify (audit AUDIT-015).
      // Two users editing the same unlocked file used to race here:
      //   1. both findOne → both see no lock
      //   2. both insertOne → second fails the unique index, but the broadcast
      //      already fired; debouncedFileSave's last-writer-wins silently
      //      overwrote one user's content.
      // Use the unique index as the source of truth: try to upsert a lock for
      // *this* user only when no lock exists. If the upsert doesn't insert,
      // re-fetch and confirm we already own it.
      let lockOwned = false;
      try {
        const result = await Models.fileLocks().updateOne(
          { teamId, projectId, filename },
          {
            $setOnInsert: {
              teamId,
              projectId,
              filename,
              lockedBy: socket.userId,
              socketId: socket.id,
              timestamp: new Date()
            }
          },
          { upsert: true }
        );
        lockOwned = result.upsertedCount > 0;
      } catch (e) {
        // Concurrent insert lost the unique-index race — fall through to verify.
        lockOwned = false;
      }

      if (!lockOwned) {
        const existingLock = await Models.fileLocks().findOne({ teamId, projectId, filename });
        if (!existingLock || existingLock.lockedBy !== socket.userId) {
          return socket.emit('error', { message: 'File is locked by another user' });
        }
      }

      // Broadcast to other users in the room (except sender)
      socket.to(socket.currentRoom).emit('file-update', {
        filename,
        content,
        diff,
        userId: socket.userId
      });

      // Auto-save content to disk (debounced)
      debouncedFileSave(projectId, teamId, socket.userId, filename, content);

      // Update last activity
      await Models.sessions().updateOne(
        { socketId: socket.id },
        { $set: { lastActivity: new Date() } }
      );
    } catch (error) {
      log.error(`File edit error: ${error.message}`);
      socket.emit('error', { message: 'Failed to broadcast edit' });
    }
  });
}

module.exports = { registerFileLockHandlers };
