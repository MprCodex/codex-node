const express = require('express');
const fs = require('fs').promises;
const path = require('path');
const { body, query, validationResult } = require('express-validator');
const { authMiddleware } = require('../middleware/auth');
const { verifyProjectAccess } = require('../middleware/teamAuth');
const { Models } = require('../models');
const { resolveProjectsBasePath } = require('../utils/projectPath');
const { fileLogger: log } = require('../utils/logger');
const containerService = require('../services/containerService');
const fileService = require('../services/fileService');

const router = express.Router();

// All routes require authentication
router.use(authMiddleware);

// ============================================
// Constants
// ============================================

// AUDIT-036 — derive once via the shared resolver.
const PROJECTS_BASE_PATH = resolveProjectsBasePath();
const MAX_FILE_SIZE_BYTES = parseInt(process.env.MAX_FILE_SIZE_BYTES) || 10 * 1024 * 1024; // 10 MB
const MAX_TREE_DEPTH = parseInt(process.env.MAX_TREE_DEPTH) || 15;
const IGNORED_DIRS = ['node_modules', '.git', 'dist', 'build', '.next', '__pycache__', 'venv', '.venv', 'env'];
const IGNORED_FILES = ['.DS_Store', 'Thumbs.db'];

// Best-effort sync from container to host so tree/read reflect container changes
async function syncFromContainer(projectId) {
  try {
    await containerService.syncProjectFiles(projectId);
  } catch (err) {
    // Ignore if no mapping or sync not needed; log at debug for visibility
    log.debug(`Sync skip for project ${projectId}: ${err.message}`);
  }
}

// ============================================
// Helper Functions
// ============================================

/**
 * Validates and resolves a file path, preventing directory traversal
 * @param {string} projectId - Project ID
 * @param {string} filepath - User-provided filepath
 * @returns {{valid: boolean, fullPath: string, safePath: string, projectDir: string, error?: string}}
 */
function validateFilePath(projectId, filepath) {
  if (!filepath || typeof filepath !== 'string') {
    return { valid: false, error: 'Filepath is required' };
  }

  // Normalize and clean the path
  const normalizedPath = path.normalize(filepath)
    .replace(/^(\.\.([\\/]|$))+/, '')  // Remove leading ../
    .replace(/\\/g, '/');              // Normalize slashes

  // Resolve absolute paths
  const projectDir = path.resolve(PROJECTS_BASE_PATH, projectId);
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
    projectDir
  };
}

/**
 * Check if user has lock on the file
 * @param {string} projectId - Project ID
 * @param {string} filepath - File path
 * @param {string} userId - User ID
 * @returns {Promise<boolean>}
 */
async function userHasFileLock(projectId, filepath, userId) {
  const lock = await Models.fileLocks().findOne({
    projectId,
    filename: filepath,
    lockedBy: String(userId)
  });
  return !!lock;
}

/**
 * Handle common file operation errors
 */
function handleFileError(error, res, operation) {
  log.error(`${operation} error: ${error.message}`);

  switch (error.code) {
    case 'ENOENT':
      return res.status(404).json({ error: 'File or directory not found' });
    case 'EACCES':
      return res.status(403).json({ error: 'Permission denied' });
    case 'EISDIR':
      return res.status(400).json({ error: 'Expected file but found directory' });
    case 'ENOTDIR':
      return res.status(400).json({ error: 'Expected directory but found file' });
    case 'ENOSPC':
      return res.status(507).json({ error: 'No space left on device' });
    default:
      return res.status(500).json({ error: `Failed to ${operation}` });
  }
}

// ============================================
// Routes
// ============================================

/**
 * GET /api/files/:projectId/tree
 * Get file tree for a project
 */
router.get('/:projectId/tree', verifyProjectAccess, async (req, res) => {
  try {
    const { project } = req;
    await syncFromContainer(project.projectId);
    const projectDir = path.resolve(PROJECTS_BASE_PATH, project.projectId);

    // Verify project directory exists
    try {
      await fs.access(projectDir);
    } catch {
      return res.status(404).json({ error: 'Project directory not found' });
    }

    const tree = await buildFileTree(projectDir, '', 0);

    res.json({ tree });
  } catch (error) {
    handleFileError(error, res, 'get file tree');
  }
});

/**
 * GET /api/files/:projectId/read
 * Read a file's content
 */
router.get('/:projectId/read', verifyProjectAccess, [
  query('filepath').notEmpty().withMessage('Filepath is required')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { project } = req;
    const { filepath } = req.query;

    // Ensure host view is current with container edits
    await syncFromContainer(project.projectId);

    // Validate path
    const pathResult = validateFilePath(project.projectId, filepath);
    if (!pathResult.valid) {
      return res.status(403).json({ error: pathResult.error });
    }

    // Check file size before reading (prevent memory issues)
    const stats = await fs.stat(pathResult.fullPath);
    
    if (stats.isDirectory()) {
      return res.status(400).json({ error: 'Cannot read directory as file' });
    }

    if (stats.size > MAX_FILE_SIZE_BYTES) {
      return res.status(413).json({ 
        error: 'File too large to read',
        maxSize: MAX_FILE_SIZE_BYTES,
        actualSize: stats.size
      });
    }

    const content = await fs.readFile(pathResult.fullPath, 'utf-8');

    res.json({
      filepath: pathResult.safePath,
      content,
      size: stats.size
    });
  } catch (error) {
    handleFileError(error, res, 'read file');
  }
});

/**
 * POST /api/files/:projectId/write
 * Write content to a file
 */
router.post('/:projectId/write', verifyProjectAccess, [
  body('filepath').notEmpty().withMessage('Filepath is required'),
  body('content').exists().withMessage('Content is required')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { project } = req;
    const { userId } = req.user;
    const { filepath, content } = req.body;

    // Validate path
    const pathResult = validateFilePath(project.projectId, filepath);
    if (!pathResult.valid) {
      return res.status(403).json({ error: pathResult.error });
    }

    // Check content size
    const contentSize = Buffer.byteLength(content, 'utf-8');
    if (contentSize > MAX_FILE_SIZE_BYTES) {
      return res.status(413).json({ 
        error: 'Content too large',
        maxSize: MAX_FILE_SIZE_BYTES,
        actualSize: contentSize
      });
    }

    // Verify user has file lock (prevents race conditions)
    const hasLock = await userHasFileLock(project.projectId, pathResult.safePath, userId);
    if (!hasLock) {
      // Allow write if file doesn't exist yet (new file)
      try {
        await fs.access(pathResult.fullPath);
        // File exists but user doesn't have lock
        return res.status(423).json({ 
          error: 'File is not locked by you. Open the file first to acquire lock.' 
        });
      } catch {
        // File doesn't exist, allow creation without lock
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
        { $set: { timestamp: new Date() } }
      );
    }

    res.json({
      message: 'File written successfully',
      filepath: pathResult.safePath,
      size: contentSize
    });
  } catch (error) {
    handleFileError(error, res, 'write file');
  }
});

/**
 * POST /api/files/:projectId/create
 * Create a new file or directory
 */
router.post('/:projectId/create', verifyProjectAccess, [
  body('filepath').notEmpty().withMessage('Filepath is required'),
  body('type').isIn(['file', 'directory']).withMessage('Type must be file or directory')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { project } = req;
    const { filepath, type, content = '' } = req.body;

    // Validate path
    const pathResult = validateFilePath(project.projectId, filepath);
    if (!pathResult.valid) {
      return res.status(403).json({ error: pathResult.error });
    }

    // Check if already exists
    try {
      await fs.access(pathResult.fullPath);
      return res.status(409).json({ error: `${type} already exists` });
    } catch {
      // Path doesn't exist, we can create it
    }

    if (type === 'directory') {
      await fs.mkdir(pathResult.fullPath, { recursive: true });
    } else {
      // Ensure parent directory exists
      await fs.mkdir(path.dirname(pathResult.fullPath), { recursive: true });
      
      // Check content size for files
      if (content) {
        const contentSize = Buffer.byteLength(content, 'utf-8');
        if (contentSize > MAX_FILE_SIZE_BYTES) {
          return res.status(413).json({ 
            error: 'Initial content too large',
            maxSize: MAX_FILE_SIZE_BYTES
          });
        }
      }
      
      await fs.writeFile(pathResult.fullPath, content, 'utf-8');
    }

    res.status(201).json({
      message: `${type} created successfully`,
      filepath: pathResult.safePath
    });
  } catch (error) {
    handleFileError(error, res, 'create file/directory');
  }
});

/**
 * DELETE /api/files/:projectId/delete
 * Delete a file or directory
 */
router.delete('/:projectId/delete', verifyProjectAccess, [
  query('filepath').notEmpty().withMessage('Filepath is required')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { project, team, user } = req;
    const rawFilepath = req.query.filepath;
    const filepath = Array.isArray(rawFilepath) ? rawFilepath[0] : rawFilepath;
    const userIdStr = String(user.userId);

    const projectDir = fileService.getProjectDir(project);
    const pathResult = fileService.validateFilePath(filepath, projectDir);
    if (!pathResult.valid) {
      return res.status(403).json({ error: pathResult.error });
    }

    if (pathResult.fullPath === pathResult.projectDir) {
      return res.status(403).json({ error: 'Cannot delete project root directory' });
    }

    const stats = await fs.stat(pathResult.fullPath);
    const nodeType = stats.isDirectory() ? 'directory' : 'file';

    const escapedPath = pathResult.safePath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const lockQuery = {
      projectId: project.projectId,
      lockedBy: { $ne: userIdStr }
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
      return res.status(423).json({
        error: nodeType === 'directory'
          ? 'Folder contains files locked by another user'
          : 'File is locked by another user'
      });
    }

    await fileService.deleteFileOrDirectory(project.projectId, user.userId, pathResult.safePath);

    const io = req.app.get('io');
    if (io && team?.teamId) {
      const roomName = `${team.teamId}-${project.projectId}`;
      io.to(roomName).emit('file-deleted', {
        path: pathResult.safePath,
        type: nodeType,
        deletedBy: user.userId,
        username: user.username,
        timestamp: new Date()
      });

      try {
        const updatedTree = await fileService.getFileTree(project.projectId);
        io.to(roomName).emit('file-tree', {
          projectId: project.projectId,
          tree: updatedTree,
          timestamp: new Date()
        });
      } catch (treeError) {
        log.warn(`Failed to broadcast updated file tree: ${treeError.message}`);
      }
    }

    res.json({
      message: 'Deleted successfully',
      filepath: pathResult.safePath,
      type: nodeType
    });
  } catch (error) {
    handleFileError(error, res, 'delete file');
  }
});

/**
 * Build file tree with depth limit and parallel processing
 * @param {string} dirPath - Directory path
 * @param {string} relativePath - Relative path for display
 * @param {number} currentDepth - Current recursion depth
 * @returns {Promise<Array>} File tree
 */
async function buildFileTree(dirPath, relativePath = '', currentDepth = 0) {
  // Prevent stack overflow
  if (currentDepth >= MAX_TREE_DEPTH) {
    return [{ name: '...', type: 'truncated', path: relativePath }];
  }

  let items;
  try {
    items = await fs.readdir(dirPath, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') {
      return [];
    }
    throw error;
  }

  // Filter items
  const filteredItems = items.filter(item => {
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
  const treePromises = filteredItems.map(async (item) => {
    const itemPath = path.join(dirPath, item.name);
    const itemRelativePath = path.join(relativePath, item.name);

    try {
      if (item.isDirectory()) {
        const children = await buildFileTree(itemPath, itemRelativePath, currentDepth + 1);
        return {
          name: item.name,
          type: 'directory',
          path: itemRelativePath,
          children
        };
      } else {
        const stats = await fs.stat(itemPath);
        return {
          name: item.name,
          type: 'file',
          path: itemRelativePath,
          size: stats.size
        };
      }
    } catch (error) {
      // Handle race condition where file is deleted during traversal
      if (error.code === 'ENOENT') {
        return null;
      }
      log.error(`Error processing ${itemPath}: ${error.message}`);
      return null;
    }
  });

  const tree = (await Promise.all(treePromises)).filter(item => item !== null);

  // Sort: directories first, then alphabetically
  return tree.sort((a, b) => {
    if (a.type === b.type) return a.name.localeCompare(b.name);
    return a.type === 'directory' ? -1 : 1;
  });
}

module.exports = router;