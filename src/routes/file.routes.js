const express = require('express');
const fs = require('fs').promises;
const path = require('path');
const { body, validationResult } = require('express-validator');
const { authMiddleware } = require('../middleware/auth');
const { verifyProjectAccess } = require('../middleware/teamAuth');

const router = express.Router();

// All routes require authentication
router.use(authMiddleware);

const PROJECTS_BASE_PATH = process.env.PROJECTS_BASE_PATH || '/projects';

/**
 * GET /api/files/:projectId/tree
 * Get file tree for a project
 */
router.get('/:projectId/tree', verifyProjectAccess, async (req, res) => {
  try {
    const { project } = req;
    const projectDir = path.join(PROJECTS_BASE_PATH, project.projectId);

    const tree = await buildFileTree(projectDir, '');

    res.json({ tree });
  } catch (error) {
    console.error('Get file tree error:', error);
    res.status(500).json({ error: 'Failed to get file tree' });
  }
});

/**
 * GET /api/files/:projectId/read
 * Read a file's content
 */
router.get('/:projectId/read', verifyProjectAccess, async (req, res) => {
  try {
    const { project } = req;
    const { filepath } = req.query;

    if (!filepath) {
      return res.status(400).json({ error: 'Filepath is required' });
    }

    // Security: prevent path traversal
    const safePath = path.normalize(filepath).replace(/^(\.\.(\/|\\|$))+/, '');
    const fullPath = path.join(PROJECTS_BASE_PATH, project.projectId, safePath);

    // Verify path is within project directory
    if (!fullPath.startsWith(path.join(PROJECTS_BASE_PATH, project.projectId))) {
      return res.status(403).json({ error: 'Invalid file path' });
    }

    const content = await fs.readFile(fullPath, 'utf-8');

    res.json({
      filepath: safePath,
      content
    });
  } catch (error) {
    if (error.code === 'ENOENT') {
      return res.status(404).json({ error: 'File not found' });
    }
    console.error('Read file error:', error);
    res.status(500).json({ error: 'Failed to read file' });
  }
});

/**
 * POST /api/files/:projectId/write
 * Write content to a file
 */
router.post('/:projectId/write', verifyProjectAccess, [
  body('filepath').notEmpty(),
  body('content').exists()
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { project } = req;
    const { filepath, content } = req.body;

    // Security: prevent path traversal
    const safePath = path.normalize(filepath).replace(/^(\.\.(\/|\\|$))+/, '');
    const fullPath = path.join(PROJECTS_BASE_PATH, project.projectId, safePath);

    // Verify path is within project directory
    if (!fullPath.startsWith(path.join(PROJECTS_BASE_PATH, project.projectId))) {
      return res.status(403).json({ error: 'Invalid file path' });
    }

    // Ensure directory exists
    await fs.mkdir(path.dirname(fullPath), { recursive: true });

    // Write file
    await fs.writeFile(fullPath, content, 'utf-8');

    res.json({
      message: 'File written successfully',
      filepath: safePath
    });
  } catch (error) {
    console.error('Write file error:', error);
    res.status(500).json({ error: 'Failed to write file' });
  }
});

/**
 * POST /api/files/:projectId/create
 * Create a new file or directory
 */
router.post('/:projectId/create', verifyProjectAccess, [
  body('filepath').notEmpty(),
  body('type').isIn(['file', 'directory'])
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { project } = req;
    const { filepath, type } = req.body;

    // Security: prevent path traversal
    const safePath = path.normalize(filepath).replace(/^(\.\.(\/|\\|$))+/, '');
    const fullPath = path.join(PROJECTS_BASE_PATH, project.projectId, safePath);

    // Verify path is within project directory
    if (!fullPath.startsWith(path.join(PROJECTS_BASE_PATH, project.projectId))) {
      return res.status(403).json({ error: 'Invalid file path' });
    }

    if (type === 'directory') {
      await fs.mkdir(fullPath, { recursive: true });
    } else {
      await fs.mkdir(path.dirname(fullPath), { recursive: true });
      await fs.writeFile(fullPath, '', 'utf-8');
    }

    res.json({
      message: `${type} created successfully`,
      filepath: safePath
    });
  } catch (error) {
    console.error('Create file/directory error:', error);
    res.status(500).json({ error: 'Failed to create file/directory' });
  }
});

/**
 * DELETE /api/files/:projectId/delete
 * Delete a file or directory
 */
router.delete('/:projectId/delete', verifyProjectAccess, async (req, res) => {
  try {
    const { project } = req;
    const { filepath } = req.query;

    if (!filepath) {
      return res.status(400).json({ error: 'Filepath is required' });
    }

    // Security: prevent path traversal
    const safePath = path.normalize(filepath).replace(/^(\.\.(\/|\\|$))+/, '');
    const fullPath = path.join(PROJECTS_BASE_PATH, project.projectId, safePath);

    // Verify path is within project directory
    if (!fullPath.startsWith(path.join(PROJECTS_BASE_PATH, project.projectId))) {
      return res.status(403).json({ error: 'Invalid file path' });
    }

    // Check if it's a directory
    const stats = await fs.stat(fullPath);
    
    if (stats.isDirectory()) {
      await fs.rm(fullPath, { recursive: true, force: true });
    } else {
      await fs.unlink(fullPath);
    }

    res.json({
      message: 'File/directory deleted successfully',
      filepath: safePath
    });
  } catch (error) {
    if (error.code === 'ENOENT') {
      return res.status(404).json({ error: 'File not found' });
    }
    console.error('Delete file error:', error);
    res.status(500).json({ error: 'Failed to delete file' });
  }
});

/**
 * Helper function to build file tree
 */
async function buildFileTree(dirPath, relativePath) {
  const items = await fs.readdir(dirPath, { withFileTypes: true });
  const tree = [];

  // Ignore common directories
  const ignoreDirs = ['node_modules', '.git', 'dist', 'build', '.next', '__pycache__', 'venv'];

  for (const item of items) {
    if (item.name.startsWith('.') && item.name !== '.env.example') {
      continue;
    }

    if (item.isDirectory() && ignoreDirs.includes(item.name)) {
      continue;
    }

    const itemPath = path.join(dirPath, item.name);
    const itemRelativePath = path.join(relativePath, item.name);

    if (item.isDirectory()) {
      tree.push({
        name: item.name,
        type: 'directory',
        path: itemRelativePath,
        children: await buildFileTree(itemPath, itemRelativePath)
      });
    } else {
      const stats = await fs.stat(itemPath);
      tree.push({
        name: item.name,
        type: 'file',
        path: itemRelativePath,
        size: stats.size
      });
    }
  }

  return tree.sort((a, b) => {
    if (a.type === b.type) return a.name.localeCompare(b.name);
    return a.type === 'directory' ? -1 : 1;
  });
}

module.exports = router;