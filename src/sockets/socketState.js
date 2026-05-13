const path = require('path');
const { Models } = require('../models');
const DockerUtils = require('../utils/docker');
const fileService = require('../services/fileService');
const { socketLogger: log } = require('../utils/logger');

// Shared state maps
const activeSessions = new Map(); // socketId -> { userId, teamId, projectId }
const projectStreamProcesses = new Map(); // projectId -> child_process
const fileWatchers = new Map(); // projectId -> FSWatcher
const fileSaveTimers = new Map(); // key: `${projectId}:${filename}` -> timeout
const DEFAULT_WORKDIR = '/workspace';

/**
 * Resolve the next working directory while keeping users inside /workspace
 */
function resolveWorkingDir(currentDir, targetDir) {
  const base = DEFAULT_WORKDIR;

  // No target means reset to base, similar to shell "cd".
  if (!targetDir || targetDir === '~') {
    return base;
  }

  const resolved = targetDir.startsWith('/')
    ? path.posix.normalize(targetDir)
    : path.posix.normalize(path.posix.join(currentDir || base, targetDir));

  // Prevent escaping the workspace root. Use exact-or-slash-prefix match —
  // plain startsWith(base) lets `/workspace2` slip through (audit AUDIT-013).
  if (resolved !== base && !resolved.startsWith(`${base}/`)) {
    return base;
  }

  return resolved;
}

/**
 * Debounced file save function
 */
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

module.exports = {
  activeSessions,
  projectStreamProcesses,
  fileWatchers,
  fileSaveTimers,
  DEFAULT_WORKDIR,
  resolveWorkingDir,
  debouncedFileSave
};
