const path = require('path');
const jwt = require('jsonwebtoken');
const { Models } = require('../models');
const DockerUtils = require('../utils/docker');
const containerService = require('../services/containerService');
const fileService = require('../services/fileService');
const { socketLogger: log } = require('../utils/logger');

const activeSessions = new Map(); // socketId -> { userId, teamId, projectId }
const projectStreamProcesses = new Map(); // projectId -> child_process
const fileWatchers = new Map(); // projectId -> FSWatcher
const fileSaveTimers = new Map(); // key: `${projectId}:${filename}` -> timeout
const DEFAULT_WORKDIR = '/workspace';

// Resolve the next working directory while keeping users inside /workspace
function resolveWorkingDir(currentDir, targetDir) {
  const base = DEFAULT_WORKDIR;

  // No target means reset to base, similar to shell "cd".
  if (!targetDir || targetDir === '~') {
    return base;
  }

  const resolved = targetDir.startsWith('/')
    ? path.posix.normalize(targetDir)
    : path.posix.normalize(path.posix.join(currentDir || base, targetDir));

  // Prevent escaping the workspace root
  if (!resolved.startsWith(base)) {
    return base;
  }

  return resolved;
}

// Debounced file save function
function debouncedFileSave(projectId, teamId, userId, filename, content, delay = 500) {
  const key = `${projectId}:${filename}`;
  
  // Clear existing timer
  if (fileSaveTimers.has(key)) {
    clearTimeout(fileSaveTimers.get(key));
  }
  
  // Set new timer
  const timer = setTimeout(async () => {
    try {
      await fileService.writeFile(projectId, userId, filename, content);
      log.debug(`Auto-saved file: ${filename}`);
      
      // Sync to container - container info is in project.container
      const project = await Models.projects().findOne({ projectId });
      if (project && project.container && project.container.containerId) {
        try {
          await DockerUtils.syncFileToContainer(project.container.containerId, projectId, teamId, filename);
          log.debug(`Synced file to container: ${filename}`);
        } catch (syncError) {
          log.warn(`Failed to sync file to container: ${syncError.message}`);
        }
      } else {
        log.warn(`No container found for project ${projectId}`);
      }
    } catch (error) {
      log.error(`Auto-save failed for ${filename}: ${error.message}`);
    } finally {
      fileSaveTimers.delete(key);
    }
  }, delay);
  
  fileSaveTimers.set(key, timer);
}

/**
 * Initialize Socket.io handlers
 */
function initializeSocketHandlers(io) {
  // Authentication middleware for Socket.io
  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth.token;
      
      if (!token) {
        return next(new Error('Authentication error: No token provided'));
      }

      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      const user = await Models.users().findOne({ userId: decoded.userId });

      if (!user) {
        return next(new Error('Authentication error: User not found'));
      }

      socket.userId = user.userId;
      socket.username = user.username;
      next();
    } catch (error) {
      next(new Error('Authentication error: Invalid token'));
    }
  });

  io.on('connection', (socket) => {
    log.info(`User connected: ${socket.username} (${socket.userId})`);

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
     * Open a file (acquire lock)
     */
    socket.on('open-file', async (data) => {
      try {
        const { filename } = data;
        const { teamId, projectId } = socket;

        if (!teamId || !projectId) {
          log.warn(`open-file: User ${socket.username} not in a project (teamId: ${teamId}, projectId: ${projectId})`);
          return socket.emit('error', { message: 'Not in a project. Please rejoin.' });
        }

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
          log.warn(`close-file: No lock found to delete for ${filename} by ${socket.username} in project ${projectId}`);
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

        // Check if file is locked
        const existingLock = await Models.fileLocks().findOne({
          teamId,
          projectId,
          filename
        });

        if (existingLock && existingLock.lockedBy !== socket.userId) {
          // Locked by another user
          return socket.emit('error', { message: 'File is locked by another user' });
        }

        // Auto-acquire lock if not locked
        if (!existingLock) {
          await Models.fileLocks().insertOne({
            teamId,
            projectId,
            filename,
            lockedBy: socket.userId,
            socketId: socket.id,
            timestamp: new Date()
          });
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

    // ============================================
    // FILE CRUD SOCKET EVENTS
    // ============================================

    /**
     * Create a new file or directory
     */
    socket.on('create-file', async (data) => {
      try {
        const { path: filePath, type = 'file', content = '' } = data;
        const { teamId, projectId, userId } = socket;

        if (!teamId || !projectId) {
          return socket.emit('error', { message: 'Not in a project' });
        }

        const result = await fileService.createFileOrDirectory(projectId, userId, filePath, type, content);

        // Sync to container - container info is in project.container
        const project = await Models.projects().findOne({ projectId });
        if (project && project.container && project.container.containerId) {
          try {
            if (type === 'file') {
              await DockerUtils.syncFileToContainer(project.container.containerId, projectId, teamId, filePath);
            } else {
              // For directories, create in container
              await DockerUtils.execInContainer(project.container.containerId, `mkdir -p "/workspace/${filePath}"`);
            }
            log.debug(`Synced new ${type} to container: ${filePath}`);
          } catch (syncError) {
            log.warn(`Failed to sync to container: ${syncError.message}`);
          }
        } else {
          log.warn(`No container found for project ${projectId} - cannot sync ${type}`);
        }

        // Broadcast to all team members
        io.to(socket.currentRoom).emit('file-created', {
          path: result.path,
          type: result.type,
          size: result.size,
          createdBy: socket.userId,
          username: socket.username,
          timestamp: new Date()
        });

        socket.emit('create-file-success', result);
        log.debug(`${socket.username} created ${type}: ${filePath}`);
      } catch (error) {
        log.error(`Create file error: ${error.message}`);
        socket.emit('file-error', { 
          operation: 'create',
          path: data.path,
          message: error.message 
        });
      }
    });

    /**
     * Read file content
     */
    socket.on('read-file', async (data) => {
      try {
        const { path: filePath } = data;
        const { teamId, projectId, userId } = socket;

        if (!teamId || !projectId) {
          return socket.emit('error', { message: 'Not in a project' });
        }

        if (!filePath) {
          return socket.emit('file-error', {
            operation: 'read',
            path: filePath,
            message: 'Filepath is required'
          });
        }

        const result = await fileService.readFile(projectId, userId, filePath);

        socket.emit('file-content', {
          path: filePath,
          content: result.content,
          encoding: result.encoding,
          size: result.size,
          mimeType: result.mimeType
        });
      } catch (error) {
        log.error(`Read file error: ${error.message}`);
        socket.emit('file-error', { 
          operation: 'read',
          path: data.path,
          message: error.message 
        });
      }
    });

    /**
     * Write/save file content
     */
    socket.on('save-file', async (data) => {
      try {
        const { path: filePath, content } = data;
        const { teamId, projectId, userId } = socket;

        if (!teamId || !projectId) {
          return socket.emit('error', { message: 'Not in a project' });
        }

        const result = await fileService.writeFile(projectId, userId, filePath, content);

        // Sync to container - container info is in project.container
        const project = await Models.projects().findOne({ projectId });
        if (project && project.container && project.container.containerId) {
          try {
            await DockerUtils.syncFileToContainer(project.container.containerId, projectId, teamId, filePath);
            log.debug(`Synced saved file to container: ${filePath}`);
          } catch (syncError) {
            log.warn(`Failed to sync saved file to container: ${syncError.message}`);
          }
        } else {
          log.warn(`No container found for project ${projectId} - cannot sync save`);
        }

        // Notify all team members about the save
        io.to(socket.currentRoom).emit('file-saved', {
          path: filePath,
          size: result.size,
          savedBy: socket.userId,
          username: socket.username,
          timestamp: new Date()
        });

        socket.emit('save-file-success', result);
        log.debug(`${socket.username} saved file: ${filePath}`);
      } catch (error) {
        log.error(`Save file error: ${error.message}`);
        socket.emit('file-error', { 
          operation: 'save',
          path: data.path,
          message: error.message 
        });
      }
    });

    /**
     * Delete file or directory
     */
    socket.on('delete-file', async (data) => {
      try {
        const { path: filePath } = data;
        const { teamId, projectId, userId } = socket;

        if (!teamId || !projectId) {
          return socket.emit('error', { message: 'Not in a project' });
        }

        // Check if file is locked by someone else
        const lock = await Models.fileLocks().findOne({
          teamId,
          projectId,
          filename: filePath,
          lockedBy: { $ne: socket.userId }
        });

        if (lock) {
          return socket.emit('file-error', {
            operation: 'delete',
            path: filePath,
            message: 'File is locked by another user'
          });
        }

        const result = await fileService.deleteFileOrDirectory(projectId, userId, filePath);

        // Remove any locks on the file
        await Models.fileLocks().deleteMany({
          teamId,
          projectId,
          filename: filePath
        });

        // Broadcast to all team members
        io.to(socket.currentRoom).emit('file-deleted', {
          path: filePath,
          type: result.type,
          deletedBy: socket.userId,
          username: socket.username,
          timestamp: new Date()
        });

        socket.emit('delete-file-success', result);
        log.debug(`${socket.username} deleted: ${filePath}`);
      } catch (error) {
        log.error(`Delete file error: ${error.message}`);
        socket.emit('file-error', { 
          operation: 'delete',
          path: data.path,
          message: error.message 
        });
      }
    });

    /**
     * Rename/move file or directory
     */
    socket.on('rename-file', async (data) => {
      try {
        const { oldPath, newPath } = data;
        const { teamId, projectId, userId } = socket;

        if (!teamId || !projectId) {
          return socket.emit('error', { message: 'Not in a project' });
        }

        // Check if file is locked by someone else
        const lock = await Models.fileLocks().findOne({
          teamId,
          projectId,
          filename: oldPath,
          lockedBy: { $ne: socket.userId }
        });

        if (lock) {
          return socket.emit('file-error', {
            operation: 'rename',
            path: oldPath,
            message: 'File is locked by another user'
          });
        }

        const result = await fileService.renameFileOrDirectory(projectId, userId, oldPath, newPath);

        // Update any existing locks
        await Models.fileLocks().updateMany(
          { teamId, projectId, filename: oldPath },
          { $set: { filename: newPath } }
        );

        // Broadcast to all team members
        io.to(socket.currentRoom).emit('file-renamed', {
          oldPath,
          newPath,
          renamedBy: socket.userId,
          username: socket.username,
          timestamp: new Date()
        });

        socket.emit('rename-file-success', result);
        log.debug(`${socket.username} renamed: ${oldPath} -> ${newPath}`);
      } catch (error) {
        log.error(`Rename file error: ${error.message}`);
        socket.emit('file-error', { 
          operation: 'rename',
          path: data.oldPath,
          message: error.message 
        });
      }
    });

    /**
     * Get file tree for project
     */
    socket.on('get-file-tree', async (data) => {
      try {
        const projectId = data?.projectId || socket.projectId;

        if (!projectId) {
          return socket.emit('error', { message: 'Project ID required' });
        }

        const tree = await fileService.getFileTree(projectId);

        socket.emit('file-tree', {
          projectId,
          tree,
          timestamp: new Date()
        });
      } catch (error) {
        log.error(`Get file tree error: ${error.message}`);
        socket.emit('file-error', { 
          operation: 'tree',
          message: error.message 
        });
      }
    });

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

    /**
     * Start streaming terminal output
     */
    socket.on('start-terminal', async (data) => {
      try {
        const { projectId } = socket;

        if (!projectId) {
          return socket.emit('error', { message: 'Not in a project' });
        }

        const project = await Models.projects().findOne({ projectId });
        
        if (!project) {
          return socket.emit('error', { message: 'Project not found' });
        }

        // Ensure container is running
        let containerId = project.container?.containerId;
        if (project.container?.status !== 'running' || !containerId) {
          try {
            const details = await containerService.startContainer(projectId);
            containerId = details.containerId;
          } catch (err) {
            log.error(`Start terminal failed: ${err.message}`);
            return socket.emit('error', { message: 'Container is not running. Please start the container.' });
          }
        }

        // Stop existing stream if any
        if (projectStreamProcesses.has(projectId)) {
          projectStreamProcesses.get(projectId).kill();
        }

        // Start streaming logs
        const streamProcess = DockerUtils.streamLogs(containerId, (output) => {
          io.to(socket.currentRoom).emit('terminal-output', output);
        });

        projectStreamProcesses.set(projectId, streamProcess);

        socket.emit('terminal-started', { message: 'Terminal stream started' });
      } catch (error) {
        log.error(`Start terminal error: ${error.message}`);
        socket.emit('error', { message: 'Failed to start terminal' });
      }
    });

    /**
     * Execute command in container
     */
    socket.on('execute-command', async (data) => {
      try {
        const rawCommand = (data?.command || '').trim();
        const { projectId } = socket;

        if (!projectId) {
          return socket.emit('error', { message: 'Not in a project' });
        }

        const project = await Models.projects().findOne({ projectId });
        
        if (!project) {
          return socket.emit('error', { message: 'Project not found' });
        }

        // Ensure container is running
        let containerId = project.container?.containerId;
        if (project.container?.status !== 'running' || !containerId) {
          try {
            const details = await containerService.startContainer(projectId);
            containerId = details.containerId;
          } catch (err) {
            log.error(`Execute command start-container failed: ${err.message}`);
            return socket.emit('error', { message: 'Container is not running. Please start the container.' });
          }
        }

        // Maintain a per-socket working directory so commands like "cd" work
        const currentCwd = socket.terminalCwd || DEFAULT_WORKDIR;

        // Handle standalone cd commands without spawning a shell
        const isSimpleCd =
          /^cd(\s+.*)?$/i.test(rawCommand) &&
          !rawCommand.includes('&&') &&
          !rawCommand.includes(';') &&
          !rawCommand.includes('|');

        if (!rawCommand) {
          return socket.emit('command-result', {
            code: 0,
            stdout: '',
            stderr: '',
            cwd: currentCwd
          });
        }

        if (isSimpleCd) {
          const targetDir = rawCommand.replace(/^cd\s*/i, '');
          const newCwd = resolveWorkingDir(currentCwd, targetDir);
          socket.terminalCwd = newCwd;

          socket.emit('command-result', {
            code: 0,
            stdout: '',
            stderr: '',
            cwd: newCwd
          });
          socket.emit('terminal-cwd', { cwd: newCwd });
          return;
        }

        const result = await DockerUtils.execInContainer(
          containerId,
          `cd ${currentCwd} && ${rawCommand}`
        );

        socket.emit('command-result', { ...result, cwd: currentCwd });
        socket.emit('terminal-cwd', { cwd: currentCwd });

        // Broadcast to team
        io.to(socket.currentRoom).emit('terminal-output', {
          type: 'stdout',
          data: result.stdout
        });

        if (result.stderr) {
          io.to(socket.currentRoom).emit('terminal-output', {
            type: 'stderr',
            data: result.stderr
          });
        }
      } catch (error) {
        log.error(`Execute command error: ${error.message}`);
        socket.emit('error', { message: 'Failed to execute command' });
      }
    });

    // ============================================
    // CONTAINER MANAGEMENT SOCKET EVENTS
    // ============================================

    /**
     * Start project container
     */
    socket.on('start-container', async (data) => {
      try {
        const projectId = data?.projectId || socket.projectId;

        if (!projectId) {
          return socket.emit('error', { message: 'Project ID required' });
        }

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
  });

  log.info('Socket.io handlers initialized');
}

module.exports = { initializeSocketHandlers };