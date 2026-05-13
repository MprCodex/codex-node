const { Models } = require('../models');
const DockerUtils = require('../utils/docker');
const fileService = require('../services/fileService');
const { authorizeProject } = require('./socketAuth');
const { socketLogger: log } = require('../utils/logger');

/**
 * Register file CRUD socket handlers
 */
function registerFileCrudHandlers(io, socket) {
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
            // For directories, create in container.
            // Argv form — no shell interpretation of filePath (AUDIT-009).
            await DockerUtils.execArgvInContainer(
              project.container.containerId,
              ['mkdir', '-p', `/workspace/${filePath}`]
            );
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

      // AUTHZ — get-file-tree accepts a payload projectId, so re-check here.
      const ctx = await authorizeProject(socket, projectId);
      if (!ctx) {
        return socket.emit('file-error', { operation: 'tree', message: 'Forbidden' });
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
}

module.exports = { registerFileCrudHandlers };
