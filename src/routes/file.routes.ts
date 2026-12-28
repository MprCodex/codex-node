import { promises as fs } from 'node:fs';
import path from 'node:path';
import { Type } from '@sinclair/typebox';
import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import type { FastifyReply } from 'fastify';
import type { Filter } from 'mongodb';
import { Models } from '../models';
import { authenticate, verifyProjectAccess } from '../plugins/auth';
import containerService from '../services/containerService';
import fileService from '../services/fileService';
import type { PathValidationResult, ProjectLocation } from '../services/fileService';
import { errorMessage } from '../utils/errors';
import { fileLogger as log } from '../utils/logger';
import type { FileLockDoc } from '../types/models';

// ============================================
// Constants
// ============================================

const MAX_FILE_SIZE_BYTES = parseInt(process.env.MAX_FILE_SIZE_BYTES ?? '') || 10 * 1024 * 1024; // 10 MB
const MAX_TREE_DEPTH = parseInt(process.env.MAX_TREE_DEPTH ?? '') || 15;
const IGNORED_DIRS = ['node_modules', '.git', 'dist', 'build', '.next', '__pycache__', 'venv', '.venv', 'env'];
const IGNORED_FILES = ['.DS_Store', 'Thumbs.db'];

/** Node of the tree returned by GET /:projectId/tree. */
type RouteFileTreeNode =
  | { name: string; type: 'directory'; path: string; children: RouteFileTreeNode[] }
  | { name: string; type: 'file'; path: string; size: number }
  | { name: string; type: 'truncated'; path: string };

const errorCode = (error: unknown): unknown =>
  error && typeof error === 'object' && 'code' in error ? error.code : undefined;

// Best-effort sync from container to host so tree/read reflect container changes
async function syncFromContainer(projectId: string): Promise<void> {
  try {
    await containerService.syncProjectFiles(projectId);
  } catch (err) {
    // Ignore if no mapping or sync not needed; log at debug for visibility
    log.debug(`Sync skip for project ${projectId}: ${errorMessage(err)}`);
  }
}

// ============================================
// Helper Functions
// ============================================

/** Validates and resolves a file path, preventing directory traversal. */
function validateFilePath(project: ProjectLocation, filepath: unknown): PathValidationResult {
  if (!filepath || typeof filepath !== 'string') {
    return { valid: false, error: 'Filepath is required' };
  }

  // Normalize and clean the path
  const normalizedPath = path
    .normalize(filepath)
    .replace(/^(\.\.([\\/]|$))+/, '') // Remove leading ../
    .replace(/\\/g, '/'); // Normalize slashes

  // Resolve absolute paths
  // Same directory the container syncs to (<base>/<teamId>/<projectId>), not
  // <base>/<projectId> — otherwise tree/read/write never see the project's files.
  const projectDir = path.resolve(fileService.getProjectDir(project));
  const fullPath = path.resolve(projectDir, normalizedPath);

  // Security check: ensure resolved path is within project directory
  if (!fullPath.startsWith(projectDir + path.sep) && fullPath !== projectDir) {
    return { valid: false, error: 'Invalid file path: access denied' };
  }

  // Additional checks for dangerous patterns
  if (/\0/.test(filepath)) {
    return { valid: false, error: 'Invalid file path: forbidden pattern' };
  }

  // Reject shell metacharacters — paths flow into `docker exec` mkdir/ls
  // (audit AUDIT-009).
  if (/[`$;&|<>"'\n\r\\]/.test(normalizedPath)) {
    return { valid: false, error: 'Invalid file path: shell metacharacters not allowed' };
  }

  return {
    valid: true,
    fullPath,
    safePath: normalizedPath,
    projectDir,
  };
}

/** Check if user has lock on the file */
async function userHasFileLock(projectId: string, filepath: string, userId: string): Promise<boolean> {
  const lock = await Models.fileLocks().findOne({
    projectId,
    filename: filepath,
    lockedBy: String(userId),
  });
  return !!lock;
}

/** Handle common file operation errors */
function handleFileError(error: unknown, reply: FastifyReply, operation: string): FastifyReply {
  log.error(`${operation} error: ${errorMessage(error)}`);

  switch (errorCode(error)) {
    case 'ENOENT':
      return reply.code(404).send({ error: 'File or directory not found' });
    case 'EACCES':
      return reply.code(403).send({ error: 'Permission denied' });
    case 'EISDIR':
      return reply.code(400).send({ error: 'Expected file but found directory' });
    case 'ENOTDIR':
      return reply.code(400).send({ error: 'Expected directory but found file' });
    case 'ENOSPC':
      return reply.code(507).send({ error: 'No space left on device' });
    default:
      return reply.code(500).send({ error: `Failed to ${operation}` });
  }
}

/** Build file tree with depth limit and parallel processing */
async function buildFileTree(dirPath: string, relativePath = '', currentDepth = 0): Promise<RouteFileTreeNode[]> {
  // Prevent stack overflow
  if (currentDepth >= MAX_TREE_DEPTH) {
    return [{ name: '...', type: 'truncated', path: relativePath }];
  }

  let items;
  try {
    items = await fs.readdir(dirPath, { withFileTypes: true });
  } catch (error) {
    if (errorCode(error) === 'ENOENT') {
      return [];
    }
    throw error;
  }

  // Filter items
  const filteredItems = items.filter((item) => {
    // Skip hidden files except allowed ones
    if (item.name.startsWith('.') && !item.name.match(/^\.(env\.example|gitignore|prettierrc|eslintrc)/)) {
      return false;
    }
    // Skip ignored directories
    if (item.isDirectory() && IGNORED_DIRS.includes(item.name)) {
      return false;
    }
    // Skip ignored files
    if (!item.isDirectory() && IGNORED_FILES.includes(item.name)) {
      return false;
    }
    // Skip symbolic links (security)
    if (item.isSymbolicLink()) {
      return false;
    }
    return true;
  });

  // Process items in parallel for better performance
  const treePromises = filteredItems.map(async (item): Promise<RouteFileTreeNode | null> => {
    const itemPath = path.join(dirPath, item.name);
    const itemRelativePath = path.join(relativePath, item.name);

    try {
      if (item.isDirectory()) {
        const children = await buildFileTree(itemPath, itemRelativePath, currentDepth + 1);
        return {
          name: item.name,
          type: 'directory',
          path: itemRelativePath,
          children,
        };
      } else {
        const stats = await fs.stat(itemPath);
        return {
          name: item.name,
          type: 'file',
          path: itemRelativePath,
          size: stats.size,
        };
      }
    } catch (error) {
      // Handle race condition where file is deleted during traversal
      if (errorCode(error) === 'ENOENT') {
        return null;
      }
      log.error(`Error processing ${itemPath}: ${errorMessage(error)}`);
      return null;
    }
  });

  const tree = (await Promise.all(treePromises)).filter((item): item is RouteFileTreeNode => item !== null);

  // Sort: directories first, then alphabetically
  return tree.sort((a, b) => {
    if (a.type === b.type) return a.name.localeCompare(b.name);
    return a.type === 'directory' ? -1 : 1;
  });
}

// ============================================
// Schemas
// ============================================

const ProjectParams = Type.Object({ projectId: Type.String() });

// A repeated ?filepath= arrives as an array, as it did under Express; the
// handlers deal with it exactly like the originals (emptiness is checked there).
const FilepathQuery = Type.Object({
  filepath: Type.Union([Type.String(), Type.Array(Type.String())]),
});

// express-validator's `.notEmpty()` semantics: undefined / null / '' fail, and
// an array is checked element by element. Anything else non-string is left to
// validateFilePath(), which answers 403 as before.
const isEmptyFilepath = (value: unknown): boolean =>
  Array.isArray(value) ? value.some((v) => v == null || v === '') : value == null || value === '';

// Same 400 shape as the central schema-validation handler.
const filepathRequired = (location: 'body' | 'querystring') => ({
  error: 'Filepath is required',
  code: 'VALIDATION_ERROR',
  errors: [{ type: 'field', msg: 'Filepath is required', path: 'filepath', location }],
});

const WriteBody = Type.Object({
  // Unknown so ajv does not coerce 123 / true / ['a'] into a string; checked in the handler.
  filepath: Type.Unknown(),
  // Only presence is validated (as before); a non-string is rejected in the handler.
  content: Type.Unknown(),
});

const CreateBody = Type.Object({
  // Unknown so ajv does not coerce 123 / true / ['a'] into a string; checked in the handler.
  filepath: Type.Unknown(),
  type: Type.Union([Type.Literal('file'), Type.Literal('directory')]),
  content: Type.Optional(Type.Unknown()),
});

// ============================================
// Routes
// ============================================

const fileRoutes: FastifyPluginAsyncTypebox = async (app) => {
  // All routes require authentication
  app.addHook('onRequest', authenticate);

  /** GET /api/files/:projectId/tree — Get file tree for a project */
  app.get(
    '/:projectId/tree',
    {
      onRequest: verifyProjectAccess,
      schema: { tags: ['files'], summary: 'Get the file tree of a project', params: ProjectParams },
    },
    async (request, reply) => {
      try {
        const { project } = request;
        await syncFromContainer(project.projectId);
        const projectDir = path.resolve(fileService.getProjectDir(project));

        // Verify project directory exists
        try {
          await fs.access(projectDir);
        } catch {
          return reply.code(404).send({ error: 'Project directory not found' });
        }

        const tree = await buildFileTree(projectDir, '', 0);

        return { tree };
      } catch (error) {
        return handleFileError(error, reply, 'get file tree');
      }
    },
  );

  /** GET /api/files/:projectId/read — Read a file's content */
  app.get(
    '/:projectId/read',
    {
      onRequest: verifyProjectAccess,
      schema: {
        tags: ['files'],
        summary: 'Read a file',
        params: ProjectParams,
        querystring: FilepathQuery,
      },
    },
    async (request, reply) => {
      try {
        const { project } = request;
        const { filepath } = request.query;
        if (isEmptyFilepath(filepath)) return reply.code(400).send(filepathRequired('querystring'));

        // Ensure host view is current with container edits
        await syncFromContainer(project.projectId);

        // Validate path
        const pathResult = validateFilePath(project, filepath);
        if (!pathResult.valid) {
          return reply.code(403).send({ error: pathResult.error });
        }

        // Check file size before reading (prevent memory issues)
        const stats = await fs.stat(pathResult.fullPath);

        if (stats.isDirectory()) {
          return reply.code(400).send({ error: 'Cannot read directory as file' });
        }

        if (stats.size > MAX_FILE_SIZE_BYTES) {
          return reply.code(413).send({
            error: 'File too large to read',
            maxSize: MAX_FILE_SIZE_BYTES,
            actualSize: stats.size,
          });
        }

        const content = await fs.readFile(pathResult.fullPath, 'utf-8');

        return {
          filepath: pathResult.safePath,
          content,
          size: stats.size,
        };
      } catch (error) {
        return handleFileError(error, reply, 'read file');
      }
    },
  );

  /** POST /api/files/:projectId/write — Write content to a file */
  app.post(
    '/:projectId/write',
    {
      onRequest: verifyProjectAccess,
      schema: { tags: ['files'], summary: 'Write content to a file', params: ProjectParams, body: WriteBody },
    },
    async (request, reply) => {
      try {
        const { project } = request;
        const { userId } = request.user;
        const { filepath, content } = request.body;
        if (isEmptyFilepath(filepath)) return reply.code(400).send(filepathRequired('body'));

        // Validate path
        const pathResult = validateFilePath(project, filepath);
        if (!pathResult.valid) {
          return reply.code(403).send({ error: pathResult.error });
        }

        // Non-string content made Buffer.byteLength throw in the original;
        // same outcome (500 via handleFileError), stated explicitly.
        if (typeof content !== 'string') {
          throw new TypeError('content must be a string');
        }

        // Check content size
        const contentSize = Buffer.byteLength(content, 'utf-8');
        if (contentSize > MAX_FILE_SIZE_BYTES) {
          return reply.code(413).send({
            error: 'Content too large',
            maxSize: MAX_FILE_SIZE_BYTES,
            actualSize: contentSize,
          });
        }

        // Verify user has file lock (prevents race conditions)
        const hasLock = await userHasFileLock(project.projectId, pathResult.safePath, userId);
        if (!hasLock) {
          // Allow write if file doesn't exist yet (new file)
          let exists = true;
          try {
            await fs.access(pathResult.fullPath);
          } catch {
            // File doesn't exist, allow creation without lock
            exists = false;
          }
          if (exists) {
            // File exists but user doesn't have lock
            return reply.code(423).send({
              error: 'File is not locked by you. Open the file first to acquire lock.',
            });
          }
        }

        // Ensure directory exists
        await fs.mkdir(path.dirname(pathResult.fullPath), { recursive: true });

        // Write file
        await fs.writeFile(pathResult.fullPath, content, 'utf-8');

        // Update lock timestamp if lock exists.
        // AUDIT-028: refresh `timestamp` (the field the TTL index targets), not
        // `lastActivity` — otherwise active editors silently lost their lock
        // exactly 1 hour after acquisition.
        if (hasLock) {
          await Models.fileLocks().updateOne(
            { projectId: project.projectId, filename: pathResult.safePath, lockedBy: String(userId) },
            { $set: { timestamp: new Date() } },
          );
        }

        return {
          message: 'File written successfully',
          filepath: pathResult.safePath,
          size: contentSize,
        };
      } catch (error) {
        return handleFileError(error, reply, 'write file');
      }
    },
  );

  /** POST /api/files/:projectId/create — Create a new file or directory */
  app.post(
    '/:projectId/create',
    {
      onRequest: verifyProjectAccess,
      schema: { tags: ['files'], summary: 'Create a file or directory', params: ProjectParams, body: CreateBody },
    },
    async (request, reply) => {
      try {
        const { project } = request;
        const { filepath, type, content = '' } = request.body;
        if (isEmptyFilepath(filepath)) return reply.code(400).send(filepathRequired('body'));

        // Validate path
        const pathResult = validateFilePath(project, filepath);
        if (!pathResult.valid) {
          return reply.code(403).send({ error: pathResult.error });
        }

        // Check if already exists
        let exists = true;
        try {
          await fs.access(pathResult.fullPath);
        } catch {
          // Path doesn't exist, we can create it
          exists = false;
        }
        if (exists) {
          return reply.code(409).send({ error: `${type} already exists` });
        }

        if (type === 'directory') {
          await fs.mkdir(pathResult.fullPath, { recursive: true });
        } else {
          // Ensure parent directory exists
          await fs.mkdir(path.dirname(pathResult.fullPath), { recursive: true });

          // Non-string content made Buffer.byteLength / fs.writeFile throw in
          // the original; same outcome (500 via handleFileError).
          if (typeof content !== 'string') {
            throw new TypeError('content must be a string');
          }

          // Check content size for files
          if (content) {
            const contentSize = Buffer.byteLength(content, 'utf-8');
            if (contentSize > MAX_FILE_SIZE_BYTES) {
              return reply.code(413).send({
                error: 'Initial content too large',
                maxSize: MAX_FILE_SIZE_BYTES,
              });
            }
          }

          await fs.writeFile(pathResult.fullPath, content, 'utf-8');
        }

        return reply.code(201).send({
          message: `${type} created successfully`,
          filepath: pathResult.safePath,
        });
      } catch (error) {
        return handleFileError(error, reply, 'create file/directory');
      }
    },
  );

  /** DELETE /api/files/:projectId/delete — Delete a file or directory */
  app.delete(
    '/:projectId/delete',
    {
      onRequest: verifyProjectAccess,
      schema: {
        tags: ['files'],
        summary: 'Delete a file or directory',
        params: ProjectParams,
        querystring: FilepathQuery,
      },
    },
    async (request, reply) => {
      try {
        const { project, team, user } = request;
        const rawFilepath = request.query.filepath;
        if (isEmptyFilepath(rawFilepath)) return reply.code(400).send(filepathRequired('querystring'));
        const filepath = Array.isArray(rawFilepath) ? rawFilepath[0] : rawFilepath;
        const userIdStr = String(user.userId);

        const projectDir = fileService.getProjectDir(project);
        const pathResult = fileService.validateFilePath(filepath, projectDir);
        if (!pathResult.valid) {
          return reply.code(403).send({ error: pathResult.error });
        }

        if (pathResult.fullPath === pathResult.projectDir) {
          return reply.code(403).send({ error: 'Cannot delete project root directory' });
        }

        const stats = await fs.stat(pathResult.fullPath);
        const nodeType = stats.isDirectory() ? 'directory' : 'file';

        const escapedPath = pathResult.safePath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const lockQuery: Filter<FileLockDoc> = {
          projectId: project.projectId,
          lockedBy: { $ne: userIdStr },
        };

        if (team?.teamId) {
          lockQuery.teamId = team.teamId;
        }

        if (nodeType === 'directory') {
          lockQuery.filename = { $regex: `^${escapedPath}` };
        } else {
          lockQuery.filename = pathResult.safePath;
        }

        const conflictingLock = await Models.fileLocks().findOne(lockQuery);
        if (conflictingLock) {
          return reply.code(423).send({
            error:
              nodeType === 'directory'
                ? 'Folder contains files locked by another user'
                : 'File is locked by another user',
          });
        }

        await fileService.deleteFileOrDirectory(project.projectId, user.userId, pathResult.safePath);

        const io = request.server.io;
        if (io && team?.teamId) {
          const roomName = `${team.teamId}-${project.projectId}`;
          io.to(roomName).emit('file-deleted', {
            path: pathResult.safePath,
            type: nodeType,
            deletedBy: user.userId,
            username: user.username,
            timestamp: new Date(),
          });

          try {
            const updatedTree = await fileService.getFileTree(project.projectId);
            io.to(roomName).emit('file-tree', {
              projectId: project.projectId,
              tree: updatedTree,
              timestamp: new Date(),
            });
          } catch (treeError) {
            log.warn(`Failed to broadcast updated file tree: ${errorMessage(treeError)}`);
          }
        }

        return {
          message: 'Deleted successfully',
          filepath: pathResult.safePath,
          type: nodeType,
        };
      } catch (error) {
        return handleFileError(error, reply, 'delete file');
      }
    },
  );
};

export default fileRoutes;
