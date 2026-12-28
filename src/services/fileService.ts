/**
 * File Service
 * Handles file operations: CRUD, watching, path validation
 */

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { v4 as uuidv4 } from 'uuid';
import { Models } from '../models';
import { resolveProjectsBasePath } from '../utils/projectPath';
import { fileLogger as log } from '../utils/logger';
import { errorMessage } from '../utils/errors';
import type { ProjectDoc, ProjectFileDoc } from '../types/models';

// AUDIT-036 — single source of truth, derived once per process from
// PROJECTS_DIR / PROJECTS_BASE_PATH / cwd in resolveProjectsBasePath().
const PROJECTS_BASE_PATH = resolveProjectsBasePath();
const MAX_FILE_SIZE = parseInt(process.env.MAX_FILE_SIZE_BYTES ?? '') || 10 * 1024 * 1024; // 10MB

export type FileEntryType = 'file' | 'directory';

export interface FileTreeDirectoryNode {
  name: string;
  type: 'directory';
  path: string;
  children: FileTreeNode[];
}

export interface FileTreeFileNode {
  name: string;
  type: 'file';
  path: string;
  size: number;
  extension: string;
}

/** Placeholder emitted when maxDepth is reached. */
export interface FileTreeTruncatedNode {
  name: '...';
  type: 'truncated';
  path: string;
}

export type FileTreeNode = FileTreeDirectoryNode | FileTreeFileNode | FileTreeTruncatedNode;

export interface PathValidationSuccess {
  valid: true;
  fullPath: string;
  safePath: string;
  projectDir: string;
}

export interface PathValidationFailure {
  valid: false;
  error: string;
}

export type PathValidationResult = PathValidationSuccess | PathValidationFailure;

export interface ReadFileResult {
  projectId: string;
  path: string;
  name: string;
  content: string;
  size: number;
  extension: string;
  mimeType: string;
}

export interface WriteFileResult {
  success: true;
  path: string;
  size: number;
  version: number;
}

export interface DeleteResult {
  success: true;
  path: string;
  type: FileEntryType;
}

export interface RenameResult {
  success: true;
  oldPath: string;
  newPath: string;
}

/** The fields of a project that locate it on disk. */
export type ProjectLocation = Pick<ProjectDoc, 'projectId' | 'teamId' | 'filesystem'>;

const MIME_TYPES: Record<string, string> = {
  '.js': 'text/javascript',
  '.jsx': 'text/javascript',
  '.ts': 'text/typescript',
  '.tsx': 'text/typescript',
  '.json': 'application/json',
  '.md': 'text/markdown',
  '.txt': 'text/plain',
  '.html': 'text/html',
  '.css': 'text/css',
  '.scss': 'text/x-scss',
  '.less': 'text/x-less',
  '.py': 'text/x-python',
  '.rb': 'text/x-ruby',
  '.go': 'text/x-go',
  '.java': 'text/x-java',
  '.c': 'text/x-c',
  '.cpp': 'text/x-c++',
  '.h': 'text/x-c',
  '.hpp': 'text/x-c++',
  '.yml': 'text/yaml',
  '.yaml': 'text/yaml',
  '.xml': 'application/xml',
  '.svg': 'image/svg+xml',
  '.sql': 'text/x-sql',
  '.sh': 'text/x-shellscript',
  '.bash': 'text/x-shellscript',
};

/** Node errno code (`ENOENT`, ...) of an unknown `catch` value, if it has one. */
function errnoCode(error: unknown): string | undefined {
  if (error instanceof Error && 'code' in error && typeof error.code === 'string') {
    return error.code;
  }
  return undefined;
}

const escapeRegex = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export class FileService {
  watchers = new Map<string, unknown>(); // projectId -> watcher instance

  /**
   * Get the correct project directory path
   * Uses teamId/projectId structure for team projects
   */
  getProjectDir(project: ProjectLocation): string {
    if (project.filesystem?.projectPath) {
      return project.filesystem.projectPath;
    }
    // Use teamId/projectId structure for team projects
    if (project.teamId) {
      return path.join(PROJECTS_BASE_PATH, project.teamId, project.projectId);
    }
    return path.join(PROJECTS_BASE_PATH, project.projectId);
  }

  /**
   * Create a new file or directory
   */
  async createFileOrDirectory(
    projectId: string,
    userId: string,
    filepath: string,
    type: FileEntryType,
    content = '',
  ): Promise<ProjectFileDoc> {
    const project = await Models.projects().findOne({ projectId });
    if (!project) {
      throw new Error('Project not found');
    }

    // Validate and sanitize path
    const pathValidation = this.validateFilePath(filepath, this.getProjectDir(project));
    if (!pathValidation.valid) {
      throw new Error(pathValidation.error);
    }

    const { fullPath, safePath } = pathValidation;

    // Check if already exists
    const exists = await this.pathExists(fullPath);
    if (exists) {
      throw new Error(`${type === 'directory' ? 'Directory' : 'File'} already exists at: ${safePath}`);
    }

    try {
      if (type === 'directory') {
        await fs.mkdir(fullPath, { recursive: true });
      } else {
        // Ensure parent directory exists
        await fs.mkdir(path.dirname(fullPath), { recursive: true });

        // Validate content size
        if (content && Buffer.byteLength(content, 'utf-8') > MAX_FILE_SIZE) {
          throw new Error(`Content exceeds maximum file size of ${MAX_FILE_SIZE} bytes`);
        }

        await fs.writeFile(fullPath, content, 'utf-8');
      }

      const stats = await fs.stat(fullPath);
      const extension = type === 'file' ? path.extname(safePath) : '';

      // Create file record in MongoDB
      const fileDoc: ProjectFileDoc = {
        fileId: uuidv4(),
        projectId,
        path: safePath,
        name: path.basename(safePath),
        type,
        extension,
        size: stats.size,
        content: type === 'file' && stats.size < MAX_FILE_SIZE ? content : null,
        isLarge: stats.size > MAX_FILE_SIZE,
        mimeType: this.getMimeType(extension),
        lockedBy: null,
        lockedAt: null,
        version: 1,
        lastModifiedBy: userId,
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      await Models.projectFiles().insertOne(fileDoc);

      // Update project filesystem stats
      await this.updateFilesystemStats(projectId);

      return fileDoc;
    } catch (error) {
      log.error(`Create error: ${errorMessage(error)}`);
      throw new Error(`Failed to create ${type}: ${errorMessage(error)}`);
    }
  }

  /**
   * Read file content
   */
  async readFile(projectId: string, _userId: string, filepath: string): Promise<ReadFileResult> {
    const project = await Models.projects().findOne({ projectId });
    if (!project) {
      throw new Error('Project not found');
    }

    const pathValidation = this.validateFilePath(filepath, this.getProjectDir(project));
    if (!pathValidation.valid) {
      throw new Error(pathValidation.error);
    }

    const { fullPath, safePath } = pathValidation;

    try {
      const stats = await fs.stat(fullPath);

      if (stats.isDirectory()) {
        throw new Error('Cannot read directory as file');
      }

      if (stats.size > MAX_FILE_SIZE) {
        throw new Error(`File too large to read (${stats.size} bytes). Maximum: ${MAX_FILE_SIZE}`);
      }

      const content = await fs.readFile(fullPath, 'utf-8');

      // Update cache in MongoDB
      await Models.projectFiles().updateOne(
        { projectId, path: safePath },
        {
          $set: {
            content,
            size: stats.size,
            updatedAt: new Date(),
          },
          $setOnInsert: {
            fileId: uuidv4(),
            name: path.basename(safePath),
            type: 'file',
            extension: path.extname(safePath),
            mimeType: this.getMimeType(path.extname(safePath)),
            lockedBy: null,
            lockedAt: null,
            version: 1,
            createdAt: new Date(),
          },
        },
        { upsert: true },
      );

      return {
        projectId,
        path: safePath,
        name: path.basename(safePath),
        content,
        size: stats.size,
        extension: path.extname(safePath),
        mimeType: this.getMimeType(path.extname(safePath)),
      };
    } catch (error) {
      if (errnoCode(error) === 'ENOENT') {
        throw new Error('File not found');
      }
      throw new Error(`Failed to read file: ${errorMessage(error)}`);
    }
  }

  /**
   * Write/Update file content
   */
  async writeFile(projectId: string, userId: string, filepath: string, content: string): Promise<WriteFileResult> {
    const project = await Models.projects().findOne({ projectId });
    if (!project) {
      throw new Error('Project not found');
    }

    const pathValidation = this.validateFilePath(filepath, this.getProjectDir(project));
    if (!pathValidation.valid) {
      throw new Error(pathValidation.error);
    }

    const { fullPath, safePath } = pathValidation;

    // Check content size
    const contentSize = Buffer.byteLength(content, 'utf-8');
    if (contentSize > MAX_FILE_SIZE) {
      throw new Error(`Content exceeds maximum file size of ${MAX_FILE_SIZE} bytes`);
    }

    // Check file lock
    const lock = await Models.fileLocks().findOne({
      projectId,
      filename: safePath,
    });

    if (lock && String(lock.lockedBy) !== String(userId)) {
      throw new Error('File is locked by another user');
    }

    try {
      // Ensure parent directory exists
      await fs.mkdir(path.dirname(fullPath), { recursive: true });

      // Write to disk
      await fs.writeFile(fullPath, content, 'utf-8');
      const stats = await fs.stat(fullPath);

      // Update MongoDB
      const result = await Models.projectFiles().findOneAndUpdate(
        { projectId, path: safePath },
        {
          $set: {
            size: stats.size,
            content: stats.size < MAX_FILE_SIZE ? content : null,
            isLarge: stats.size > MAX_FILE_SIZE,
            lastModifiedBy: userId,
            updatedAt: new Date(),
          },
          $setOnInsert: {
            fileId: uuidv4(),
            name: path.basename(safePath),
            type: 'file',
            extension: path.extname(safePath),
            mimeType: this.getMimeType(path.extname(safePath)),
            lockedBy: null,
            lockedAt: null,
            createdAt: new Date(),
          },
          $inc: { version: 1 },
        },
        { upsert: true, returnDocument: 'after' },
      );

      // Update lock timestamp (AUDIT-028 — must match the TTL-indexed field).
      if (lock) {
        await Models.fileLocks().updateOne(
          { projectId, filename: safePath, lockedBy: String(userId) },
          { $set: { timestamp: new Date() } },
        );
      }

      // Update project stats
      await this.updateFilesystemStats(projectId);

      return {
        success: true,
        path: safePath,
        size: stats.size,
        version: result?.version || 1,
      };
    } catch (error) {
      log.error(`Write error: ${errorMessage(error)}`);
      throw new Error(`Failed to write file: ${errorMessage(error)}`);
    }
  }

  /**
   * Delete file or directory
   */
  async deleteFileOrDirectory(projectId: string, _userId: string, filepath: string): Promise<DeleteResult> {
    const project = await Models.projects().findOne({ projectId });
    if (!project) {
      throw new Error('Project not found');
    }

    const pathValidation = this.validateFilePath(filepath, this.getProjectDir(project));
    if (!pathValidation.valid) {
      throw new Error(pathValidation.error);
    }

    const { fullPath, safePath, projectDir } = pathValidation;

    // Prevent deleting project root
    if (fullPath === projectDir) {
      throw new Error('Cannot delete project root directory');
    }

    try {
      const stats = await fs.stat(fullPath);
      // Capture entry type up-front — used in the return value below.
      // Was previously undeclared in this function (audit AUDIT-011), causing
      // every successful delete to throw ReferenceError after the disk
      // operation had already happened, which suppressed the file-deleted
      // socket broadcast and left other users with stale trees.
      const entryType: FileEntryType = stats.isDirectory() ? 'directory' : 'file';

      if (stats.isDirectory()) {
        // Delete directory and all contents
        await fs.rm(fullPath, { recursive: true, force: true });

        // Delete all files in this directory from DB
        // `(/|$)` boundary below: `src` must not match siblings like `src-old/x` or `src.txt`
        const escapedPath = escapeRegex(safePath);
        await Models.projectFiles().deleteMany({
          projectId,
          path: { $regex: `^${escapedPath}(/|$)` },
        });

        // Release locks on files in this directory
        await Models.fileLocks().deleteMany({
          projectId,
          filename: { $regex: `^${escapedPath}(/|$)` },
        });
      } else {
        await fs.unlink(fullPath);

        await Models.projectFiles().deleteOne({
          projectId,
          path: safePath,
        });

        // Release lock
        await Models.fileLocks().deleteOne({
          projectId,
          filename: safePath,
        });
      }

      await this.updateFilesystemStats(projectId);

      return { success: true, path: safePath, type: entryType };
    } catch (error) {
      if (errnoCode(error) === 'ENOENT') {
        throw new Error('File or directory not found');
      }
      throw new Error(`Failed to delete: ${errorMessage(error)}`);
    }
  }

  /**
   * Rename/Move file or directory
   */
  async renameFileOrDirectory(
    projectId: string,
    userId: string,
    oldPath: string,
    newPath: string,
  ): Promise<RenameResult> {
    const project = await Models.projects().findOne({ projectId });
    if (!project) {
      throw new Error('Project not found');
    }

    const projectDir = this.getProjectDir(project);

    const oldValidation = this.validateFilePath(oldPath, projectDir);
    const newValidation = this.validateFilePath(newPath, projectDir);

    if (!oldValidation.valid) {
      throw new Error(`Old path: ${oldValidation.error}`);
    }
    if (!newValidation.valid) {
      throw new Error(`New path: ${newValidation.error}`);
    }

    // Check if destination exists
    const destExists = await this.pathExists(newValidation.fullPath);
    if (destExists) {
      throw new Error('Destination already exists');
    }

    try {
      // Ensure destination directory exists
      await fs.mkdir(path.dirname(newValidation.fullPath), { recursive: true });

      // Rename on disk
      await fs.rename(oldValidation.fullPath, newValidation.fullPath);

      // Check if it's a directory
      const stats = await fs.stat(newValidation.fullPath);

      if (stats.isDirectory()) {
        // Update all paths that start with old path
        const files = await Models.projectFiles()
          .find({
            projectId,
            path: { $regex: `^${escapeRegex(oldValidation.safePath)}(/|$)` },
          })
          .toArray();

        for (const file of files) {
          const updatedPath = file.path.replace(oldValidation.safePath, newValidation.safePath);
          await Models.projectFiles().updateOne(
            { fileId: file.fileId },
            {
              $set: {
                path: updatedPath,
                name: file.path === oldValidation.safePath ? path.basename(newValidation.safePath) : file.name,
                updatedAt: new Date(),
              },
            },
          );
        }

        // Update file locks
        // Rewrite only the directory prefix of each lock so locks keep
        // pointing at the moved files (a blanket $set collapsed them all onto
        // the directory path).
        const locks = await Models.fileLocks()
          .find({ projectId, filename: { $regex: `^${escapeRegex(oldValidation.safePath)}(/|$)` } })
          .toArray();

        for (const lock of locks) {
          await Models.fileLocks().updateOne(
            { _id: lock._id },
            { $set: { filename: lock.filename.replace(oldValidation.safePath, newValidation.safePath) } },
          );
        }
      } else {
        // Update single file
        await Models.projectFiles().updateOne(
          { projectId, path: oldValidation.safePath },
          {
            $set: {
              path: newValidation.safePath,
              name: path.basename(newValidation.safePath),
              extension: path.extname(newValidation.safePath),
              lastModifiedBy: userId,
              updatedAt: new Date(),
            },
          },
        );

        // Update file lock
        await Models.fileLocks().updateOne(
          { projectId, filename: oldValidation.safePath },
          { $set: { filename: newValidation.safePath } },
        );
      }

      return {
        success: true,
        oldPath: oldValidation.safePath,
        newPath: newValidation.safePath,
      };
    } catch (error) {
      throw new Error(`Failed to rename: ${errorMessage(error)}`);
    }
  }

  /**
   * Get file tree structure
   */
  async getFileTree(projectId: string, rootPath = '', maxDepth = 10): Promise<FileTreeNode[]> {
    const project = await Models.projects().findOne({ projectId });
    if (!project) {
      throw new Error('Project not found');
    }

    const projectDir = this.getProjectDir(project);
    const startPath = rootPath ? path.join(projectDir, this.sanitizePath(rootPath)) : projectDir;

    // Validate path is within project
    if (!startPath.startsWith(projectDir)) {
      throw new Error('Invalid path');
    }

    try {
      return await this.buildFileTree(startPath, '', maxDepth, 0);
    } catch (error) {
      throw new Error(`Failed to get file tree: ${errorMessage(error)}`);
    }
  }

  /**
   * Build file tree recursively with parallel processing
   */
  async buildFileTree(
    dirPath: string,
    relativePath: string,
    maxDepth: number,
    currentDepth: number,
  ): Promise<FileTreeNode[]> {
    if (currentDepth >= maxDepth) {
      return [{ name: '...', type: 'truncated', path: relativePath }];
    }

    let items;
    try {
      items = await fs.readdir(dirPath, { withFileTypes: true });
    } catch (error) {
      if (errnoCode(error) === 'ENOENT') return [];
      throw error;
    }

    // Filter ignored items
    const ignoreDirs = ['node_modules', '.git', 'dist', 'build', '.next', '__pycache__', 'venv', '.venv'];
    const ignoreFiles = ['.DS_Store', 'Thumbs.db'];

    const filteredItems = items.filter((item) => {
      if (item.name.startsWith('.') && !item.name.match(/^\.(env|gitignore|prettierrc|eslintrc)/)) {
        return false;
      }
      if (item.isDirectory() && ignoreDirs.includes(item.name)) {
        return false;
      }
      if (!item.isDirectory() && ignoreFiles.includes(item.name)) {
        return false;
      }
      if (item.isSymbolicLink()) {
        return false;
      }
      return true;
    });

    // Process in parallel
    const promises = filteredItems.map(async (item): Promise<FileTreeNode | null> => {
      const itemPath = path.join(dirPath, item.name);
      const itemRelativePath = relativePath ? path.join(relativePath, item.name) : item.name;

      try {
        if (item.isDirectory()) {
          return {
            name: item.name,
            type: 'directory',
            path: itemRelativePath,
            children: await this.buildFileTree(itemPath, itemRelativePath, maxDepth, currentDepth + 1),
          };
        } else {
          const stats = await fs.stat(itemPath);
          return {
            name: item.name,
            type: 'file',
            path: itemRelativePath,
            size: stats.size,
            extension: path.extname(item.name),
          };
        }
      } catch (error) {
        if (errnoCode(error) === 'ENOENT') return null;
        log.error(`Error processing ${itemPath}: ${errorMessage(error)}`);
        return null;
      }
    });

    const tree = (await Promise.all(promises)).filter((item): item is FileTreeNode => item !== null);

    // Sort: directories first, then alphabetically
    return tree.sort((a, b) => {
      if (a.type === b.type) return a.name.localeCompare(b.name);
      return a.type === 'directory' ? -1 : 1;
    });
  }

  /**
   * Validate and resolve file path
   */
  validateFilePath(filepath: unknown, projectDir: string): PathValidationResult {
    if (!filepath || typeof filepath !== 'string') {
      return { valid: false, error: 'Filepath is required' };
    }

    // Sanitize the path
    const safePath = this.sanitizePath(filepath);

    // Resolve full path
    const resolvedProjectDir = path.resolve(projectDir);
    const fullPath = path.resolve(resolvedProjectDir, safePath);

    // Security: ensure path is within project directory
    if (!fullPath.startsWith(resolvedProjectDir + path.sep) && fullPath !== resolvedProjectDir) {
      return { valid: false, error: 'Invalid file path: access denied' };
    }

    // Check for null bytes
    if (/\0/.test(filepath)) {
      return { valid: false, error: 'Invalid file path: forbidden characters' };
    }

    // Reject shell metacharacters — these names later flow into `docker exec`
    // mkdir/ls calls (audit AUDIT-009). Even though file IO itself is safe,
    // letting these through gives attackers a shell-injection sink.
    if (/[`$;&|<>"'\n\r\\]/.test(safePath)) {
      return { valid: false, error: 'Invalid file path: shell metacharacters not allowed' };
    }

    return {
      valid: true,
      fullPath,
      safePath,
      projectDir: resolvedProjectDir,
    };
  }

  /**
   * Sanitize file path
   */
  sanitizePath(filepath: string): string {
    return path
      .normalize(filepath)
      .replace(/^(\.\.([\\/]|$))+/, '')
      .replace(/\\/g, '/');
  }

  /**
   * Check if path exists
   */
  async pathExists(filepath: string): Promise<boolean> {
    try {
      await fs.access(filepath);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Update filesystem stats for a project
   */
  async updateFilesystemStats(projectId: string): Promise<void> {
    const project = await Models.projects().findOne({ projectId });
    if (!project?.filesystem?.projectPath) return;

    let totalSize = 0;
    let fileCount = 0;

    const calculateSize = async (dirPath: string): Promise<void> => {
      try {
        const entries = await fs.readdir(dirPath, { withFileTypes: true });
        for (const entry of entries) {
          const fullPath = path.join(dirPath, entry.name);
          if (entry.isDirectory() && !['node_modules', '.git', '__pycache__'].includes(entry.name)) {
            await calculateSize(fullPath);
          } else if (!entry.isDirectory()) {
            try {
              const stats = await fs.stat(fullPath);
              totalSize += stats.size;
              fileCount++;
            } catch {}
          }
        }
      } catch {}
    };

    await calculateSize(project.filesystem.projectPath);

    await Models.projects().updateOne(
      { projectId },
      {
        $set: {
          'filesystem.totalSize': totalSize,
          'filesystem.fileCount': fileCount,
          'filesystem.lastSyncedAt': new Date(),
        },
      },
    );
  }

  /**
   * Get MIME type from extension
   */
  getMimeType(extension?: string | null): string {
    return MIME_TYPES[extension?.toLowerCase() ?? ''] || 'application/octet-stream';
  }

  /**
   * Sync file from disk to MongoDB
   */
  async syncFileToDb(projectId: string, filepath: string): Promise<void> {
    const project = await Models.projects().findOne({ projectId });
    if (!project) return;

    const projectDir = this.getProjectDir(project);
    const fullPath = path.join(projectDir, filepath);

    try {
      const stats = await fs.stat(fullPath);
      const isLarge = stats.size > MAX_FILE_SIZE;

      let content: string | null = null;
      if (!isLarge && !stats.isDirectory()) {
        try {
          content = await fs.readFile(fullPath, 'utf-8');
        } catch {}
      }

      await Models.projectFiles().updateOne(
        { projectId, path: filepath },
        {
          $set: {
            size: stats.size,
            content,
            isLarge,
            updatedAt: new Date(),
          },
        },
        { upsert: true },
      );
    } catch (error) {
      log.error(`Failed to sync ${filepath}: ${errorMessage(error)}`);
    }
  }
}

const fileService = new FileService();
export default fileService;
