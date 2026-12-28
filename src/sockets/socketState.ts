import path from 'node:path';
import type { ChildProcess } from 'node:child_process';
import type { FSWatcher } from 'node:fs';
import { Models } from '../models';
import DockerUtils from '../utils/docker';
import fileService from '../services/fileService';
import { socketLogger as log } from '../utils/logger';
import { errorMessage } from '../utils/errors';

export interface ActiveSession {
  userId: string;
  teamId: string;
  projectId: string;
  connectedAt?: Date;
}

// Shared state maps
export const activeSessions = new Map<string, ActiveSession>(); // socketId -> { userId, teamId, projectId }
export const projectStreamProcesses = new Map<string, ChildProcess>(); // projectId -> child_process
export const fileWatchers = new Map<string, FSWatcher>(); // projectId -> FSWatcher
export const fileSaveTimers = new Map<string, NodeJS.Timeout>(); // key: `${projectId}:${filename}` -> timeout
export const DEFAULT_WORKDIR = '/workspace';

/**
 * Resolve the next working directory while keeping users inside /workspace
 */
export function resolveWorkingDir(currentDir: string | null | undefined, targetDir: string | null | undefined): string {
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
export function debouncedFileSave(
  projectId: string,
  teamId: string | null | undefined,
  userId: string,
  filename: string,
  content: string,
  delay = 500,
): void {
  const key = `${projectId}:${filename}`;

  // Clear existing timer
  clearTimeout(fileSaveTimers.get(key));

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
          log.warn(`Failed to sync file to container: ${errorMessage(syncError)}`);
        }
      } else {
        log.warn(`No container found for project ${projectId}`);
      }
    } catch (error) {
      log.error(`Auto-save failed for ${filename}: ${errorMessage(error)}`);
    } finally {
      fileSaveTimers.delete(key);
    }
  }, delay);

  fileSaveTimers.set(key, timer);
}
