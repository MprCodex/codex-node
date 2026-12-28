import { Models } from '../models';
import DockerUtils from '../utils/docker';
import fileService from '../services/fileService';
import type { FileEntryType } from '../services/fileService';
import { authorizeProject } from './socketAuth';
import { socketLogger as log } from '../utils/logger';
import { errorMessage } from '../utils/errors';
import type { Filter } from 'mongodb';
import type { FileLockDoc } from '../types/models';
import type { AppServer, AppSocket } from '../types/socket';

/** Client payloads are untrusted — every field is optional and unverified. */
interface CreateFilePayload {
  path?: unknown;
  /** Passed through as claimed; anything other than 'file' is treated as a directory (as in the JS). */
  type?: FileEntryType;
  content?: unknown;
}

interface PathPayload {
  path?: unknown;
}

interface SaveFilePayload {
  path?: unknown;
  content?: unknown;
}

interface RenameFilePayload {
  oldPath?: unknown;
  newPath?: unknown;
}

interface FileTreePayload {
  projectId?: unknown;
}

/**
 * Narrow an untrusted path to a string. Throws the same message
 * fileService.validateFilePath produces for a missing/non-string path, so the
 * client sees the same `file-error` as before — but a non-string value can no
 * longer reach a Mongo filter as an operator object.
 */
function requirePath(value: unknown, prefix = ''): string {
  if (!value || typeof value !== 'string') {
    throw new Error(`${prefix}Filepath is required`);
  }
  return value;
}

function requireContent(value: unknown): string {
  if (typeof value !== 'string') {
    throw new Error('Content must be a string');
  }
  return value;
}

/**
 * Lock filter for delete/rename. The JS matched only the raw client path, while
 * fileService operates on the sanitized path — so an alias ('./src/a.js',
 * '/src/a.js') skipped the lock check, and locks on files inside a directory
 * were never checked. Strictly additive: the raw path still matches as before.
 */
function lockNameFilter(rawPath: string): Filter<FileLockDoc> {
  const canonical = fileService.sanitizePath(rawPath).replace(/^\/+|\/+$/g, '');
  const escaped = canonical.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return {
    $or: [
      { filename: { $in: [rawPath, canonical, `/${canonical}`] } },
      { filename: { $regex: `^/?${escaped}/` } },
    ],
  };
}

/**
 * Register file CRUD socket handlers
 */
export function registerFileCrudHandlers(io: AppServer, socket: AppSocket): void {
  /** Room broadcast; a socket with no current room has nobody to broadcast to. */
  const broadcast = (event: string, payload: Record<string, unknown>): void => {
    if (socket.data.currentRoom) {
      io.to(socket.data.currentRoom).emit(event, payload);
    }
  };

  /**
   * Create a new file or directory
   */
  socket.on('create-file', async (data: CreateFilePayload | null | undefined) => {
    try {
      const { path: rawPath, type = 'file', content: rawContent = '' } = data ?? {};
      const { teamId, projectId, userId } = socket.data;

      if (!teamId || !projectId) {
        return socket.emit('error', { message: 'Not in a project' });
      }

      const filePath = requirePath(rawPath);
      // The service ignores content for directories, so (as in the JS) a
      // non-string content must not fail a directory creation.
      const content = type === 'directory' && typeof rawContent !== 'string' ? '' : requireContent(rawContent);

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
              ['mkdir', '-p', `/workspace/${filePath}`],
            );
          }
          log.debug(`Synced new ${type} to container: ${filePath}`);
        } catch (syncError) {
          log.warn(`Failed to sync to container: ${errorMessage(syncError)}`);
        }
      } else {
        log.warn(`No container found for project ${projectId} - cannot sync ${type}`);
      }

      // Broadcast to all team members
      broadcast('file-created', {
        path: result.path,
        type: result.type,
        size: result.size,
        createdBy: socket.data.userId,
        username: socket.data.username,
        timestamp: new Date(),
      });

      socket.emit('create-file-success', result);
      log.debug(`${socket.data.username} created ${type}: ${filePath}`);
    } catch (error) {
      log.error(`Create file error: ${errorMessage(error)}`);
      socket.emit('file-error', {
        operation: 'create',
        path: data?.path,
        message: errorMessage(error),
      });
    }
  });

  /**
   * Read file content
   */
  socket.on('read-file', async (data: PathPayload | null | undefined) => {
    try {
      const { path: filePath } = data ?? {};
      const { teamId, projectId, userId } = socket.data;

      if (!teamId || !projectId) {
        return socket.emit('error', { message: 'Not in a project' });
      }

      if (!filePath || typeof filePath !== 'string') {
        return socket.emit('file-error', {
          operation: 'read',
          path: filePath,
          message: 'Filepath is required',
        });
      }

      const result = await fileService.readFile(projectId, userId, filePath);

      // The JS also sent `encoding: result.encoding`, but readFile never returned
      // one — it was always undefined and dropped from the wire payload.
      socket.emit('file-content', {
        path: filePath,
        content: result.content,
        size: result.size,
        mimeType: result.mimeType,
      });
    } catch (error) {
      log.error(`Read file error: ${errorMessage(error)}`);
      socket.emit('file-error', {
        operation: 'read',
        path: data?.path,
        message: errorMessage(error),
      });
    }
  });

  /**
   * Write/save file content
   */
  socket.on('save-file', async (data: SaveFilePayload | null | undefined) => {
    try {
      const { path: rawPath, content: rawContent } = data ?? {};
      const { teamId, projectId, userId } = socket.data;

      if (!teamId || !projectId) {
        return socket.emit('error', { message: 'Not in a project' });
      }

      const filePath = requirePath(rawPath);
      const content = requireContent(rawContent);

      const result = await fileService.writeFile(projectId, userId, filePath, content);

      // Sync to container - container info is in project.container
      const project = await Models.projects().findOne({ projectId });
      if (project && project.container && project.container.containerId) {
        try {
          await DockerUtils.syncFileToContainer(project.container.containerId, projectId, teamId, filePath);
          log.debug(`Synced saved file to container: ${filePath}`);
        } catch (syncError) {
          log.warn(`Failed to sync saved file to container: ${errorMessage(syncError)}`);
        }
      } else {
        log.warn(`No container found for project ${projectId} - cannot sync save`);
      }

      // Notify all team members about the save
      broadcast('file-saved', {
        path: filePath,
        size: result.size,
        savedBy: socket.data.userId,
        username: socket.data.username,
        timestamp: new Date(),
      });

      socket.emit('save-file-success', result);
      log.debug(`${socket.data.username} saved file: ${filePath}`);
    } catch (error) {
      log.error(`Save file error: ${errorMessage(error)}`);
      socket.emit('file-error', {
        operation: 'save',
        path: data?.path,
        message: errorMessage(error),
      });
    }
  });

  /**
   * Delete file or directory
   */
  socket.on('delete-file', async (data: PathPayload | null | undefined) => {
    try {
      const { teamId, projectId, userId } = socket.data;

      if (!teamId || !projectId) {
        return socket.emit('error', { message: 'Not in a project' });
      }

      const filePath = requirePath(data?.path);

      // Check if file is locked by someone else
      const lock = await Models.fileLocks().findOne({
        teamId,
        projectId,
        ...lockNameFilter(filePath),
        lockedBy: { $ne: socket.data.userId },
      });

      if (lock) {
        return socket.emit('file-error', {
          operation: 'delete',
          path: filePath,
          message: 'File is locked by another user',
        });
      }

      const result = await fileService.deleteFileOrDirectory(projectId, userId, filePath);

      // Remove any locks on the file
      await Models.fileLocks().deleteMany({
        teamId,
        projectId,
        ...lockNameFilter(filePath),
      });

      // Broadcast to all team members
      broadcast('file-deleted', {
        path: filePath,
        type: result.type,
        deletedBy: socket.data.userId,
        username: socket.data.username,
        timestamp: new Date(),
      });

      socket.emit('delete-file-success', result);
      log.debug(`${socket.data.username} deleted: ${filePath}`);
    } catch (error) {
      log.error(`Delete file error: ${errorMessage(error)}`);
      socket.emit('file-error', {
        operation: 'delete',
        path: data?.path,
        message: errorMessage(error),
      });
    }
  });

  /**
   * Rename/move file or directory
   */
  socket.on('rename-file', async (data: RenameFilePayload | null | undefined) => {
    try {
      const { teamId, projectId, userId } = socket.data;

      if (!teamId || !projectId) {
        return socket.emit('error', { message: 'Not in a project' });
      }

      const oldPath = requirePath(data?.oldPath, 'Old path: ');
      const newPath = requirePath(data?.newPath, 'New path: ');

      // Check if file is locked by someone else
      const lock = await Models.fileLocks().findOne({
        teamId,
        projectId,
        ...lockNameFilter(oldPath),
        lockedBy: { $ne: socket.data.userId },
      });

      if (lock) {
        return socket.emit('file-error', {
          operation: 'rename',
          path: oldPath,
          message: 'File is locked by another user',
        });
      }

      const result = await fileService.renameFileOrDirectory(projectId, userId, oldPath, newPath);

      // Update any existing locks
      await Models.fileLocks().updateMany(
        { teamId, projectId, filename: oldPath },
        { $set: { filename: newPath } },
      );

      // Broadcast to all team members
      broadcast('file-renamed', {
        oldPath,
        newPath,
        renamedBy: socket.data.userId,
        username: socket.data.username,
        timestamp: new Date(),
      });

      socket.emit('rename-file-success', result);
      log.debug(`${socket.data.username} renamed: ${oldPath} -> ${newPath}`);
    } catch (error) {
      log.error(`Rename file error: ${errorMessage(error)}`);
      socket.emit('file-error', {
        operation: 'rename',
        path: data?.oldPath,
        message: errorMessage(error),
      });
    }
  });

  /**
   * Get file tree for project
   */
  socket.on('get-file-tree', async (data: FileTreePayload | null | undefined) => {
    try {
      const projectId = data?.projectId || socket.data.projectId;

      if (!projectId) {
        return socket.emit('error', { message: 'Project ID required' });
      }

      // AUTHZ — get-file-tree accepts a payload projectId, so re-check here.
      // (authorizeProject rejects non-string ids; narrowed here for the type.)
      const ctx = typeof projectId === 'string' ? await authorizeProject(socket, projectId) : null;
      if (!ctx || typeof projectId !== 'string') {
        return socket.emit('file-error', { operation: 'tree', message: 'Forbidden' });
      }

      const tree = await fileService.getFileTree(projectId);

      socket.emit('file-tree', {
        projectId,
        tree,
        timestamp: new Date(),
      });
    } catch (error) {
      log.error(`Get file tree error: ${errorMessage(error)}`);
      socket.emit('file-error', {
        operation: 'tree',
        message: errorMessage(error),
      });
    }
  });
}
