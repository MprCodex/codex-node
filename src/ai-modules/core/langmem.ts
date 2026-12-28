/**
 * LangMem - Simple JSON-based context storage for AI modules.
 *
 * Stores and retrieves error context per project to help the Error Detective
 * learn from past errors and provide better solutions. The context includes:
 *   - Previous errors and their solutions
 *   - Project structure: directory snapshots per path
 *   - Common patterns for the project type
 *
 * Storage format: JSON file per project in the data directory.
 * Example file: data/langmem/<projectId>.json
 *
 * Schema:
 * {
 *   errorHistory: [ { timestamp, command, errorType, diagnosis, solution, correctCommand } ],
 *   projectStructure: { rootPath, entryPoint, packageManager, mainFiles, capturedAt },
 *   directorySnapshots: {
 *     "/workspace": { dirs: [...], files: [...], capturedAt: "..." },
 *     "/workspace/src": { dirs: [...], files: [...], capturedAt: "..." }
 *   },
 *   commonPatterns: [],
 *   updatedAt: "..."
 * }
 */

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createLogger } from '../../utils/logger';
import { errorMessage } from '../../utils/errors';

const log = createLogger('AI:LangMem');

const DATA_DIR = path.resolve(
  process.env.LANGMEM_DATA_DIR ||
    path.join(process.cwd(), 'data', 'langmem')
);

export interface ErrorHistoryEntry {
  timestamp: string;
  command: string;
  errorType: string;
  diagnosis: string;
  solution: string;
  correctCommand: string | null;
}

/** Input to recordError — the entry minus the fields langmem fills in. */
export interface ErrorRecordInput {
  command: string;
  errorType: string;
  diagnosis: string;
  solution: string;
  correctCommand?: string | null;
}

export interface ProjectStructure {
  rootPath?: string;
  entryPoint?: string;
  packageManager?: string;
  mainFiles?: string[];
  capturedAt?: string;
  [key: string]: unknown;
}

export interface DirectoryListing {
  dirs: string[];
  files: string[];
}

export interface DirectorySnapshot extends DirectoryListing {
  capturedAt: string;
}

export interface LangMemContext {
  errorHistory: ErrorHistoryEntry[];
  projectStructure: ProjectStructure | null;
  /** keyed by absolute path */
  directorySnapshots: Record<string, DirectorySnapshot>;
  commonPatterns: unknown[];
  updatedAt: string;
}

const errorCode = (err: unknown): unknown =>
  err && typeof err === 'object' && 'code' in err ? err.code : undefined;

const MAX_ERROR_HISTORY = 10;   // Keep last N errors per project
const MAX_DIR_SNAPSHOTS = 20;   // Keep at most N directory path snapshots
const MAX_CONTEXT_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

/**
 * Ensure the data directory exists.
 */
async function ensureDataDir(): Promise<void> {
  try {
    await fs.mkdir(DATA_DIR, { recursive: true });
  } catch (err) {
    if (errorCode(err) !== 'EEXIST') {
      log.error(`Failed to create langmem data directory: ${errorMessage(err)}`);
    }
  }
}

/**
 * Strict UUID v1-v5 pattern. langmem stores one JSON file per project keyed
 * on the projectId, and the value flows into `path.join` — without this
 * guard, an attacker can supply `../../../etc/foo` and write outside DATA_DIR
 * (audit AUDIT-010).
 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isValidProjectId(projectId: unknown): projectId is string {
  return typeof projectId === 'string' && UUID_RE.test(projectId);
}

/**
 * Get the path to a project's context file.
 * Throws if projectId is not a UUID — defense in depth against caller bugs.
 */
function getContextPath(projectId: string): string {
  if (!isValidProjectId(projectId)) {
    throw new Error(`langmem: invalid projectId (expected UUID): ${projectId}`);
  }
  return path.join(DATA_DIR, `${projectId}.json`);
}

/** Load context for a project. */
export async function loadContext(projectId: string): Promise<LangMemContext> {
  if (!isValidProjectId(projectId)) return createEmptyContext();

  await ensureDataDir();
  const contextPath = getContextPath(projectId);

  try {
    const data = await fs.readFile(contextPath, 'utf-8');
    const context = JSON.parse(data) as LangMemContext;

    // Prune old entries
    const now = Date.now();
    if (context.errorHistory) {
      context.errorHistory = context.errorHistory.filter(
        (e) => now - new Date(e.timestamp).getTime() < MAX_CONTEXT_AGE_MS
      );
    }

    return context;
  } catch (err) {
    if (errorCode(err) === 'ENOENT') {
      return createEmptyContext();
    }
    log.warn(`Failed to load context for ${projectId}: ${errorMessage(err)}`);
    return createEmptyContext();
  }
}

/** Save context for a project. */
export async function saveContext(projectId: string, context: LangMemContext): Promise<void> {
  if (!isValidProjectId(projectId)) return;

  await ensureDataDir();
  const contextPath = getContextPath(projectId);

  try {
    context.updatedAt = new Date().toISOString();
    await fs.writeFile(contextPath, JSON.stringify(context, null, 2));
    log.debug(`Saved context for project ${projectId}`);
  } catch (err) {
    log.error(`Failed to save context for ${projectId}: ${errorMessage(err)}`);
  }
}

/** Create an empty context object. */
function createEmptyContext(): LangMemContext {
  return {
    errorHistory: [],
    projectStructure: null,
    directorySnapshots: {},  // keyed by absolute path
    commonPatterns: [],
    updatedAt: new Date().toISOString(),
  };
}

/** Record an error and its solution for future reference. */
export async function recordError(projectId: string, errorData: ErrorRecordInput): Promise<void> {
  if (!projectId) return;

  const context = await loadContext(projectId);

  const entry: ErrorHistoryEntry = {
    timestamp: new Date().toISOString(),
    command: errorData.command,
    errorType: errorData.errorType,
    diagnosis: errorData.diagnosis,
    solution: errorData.solution,
    correctCommand: errorData.correctCommand || null,
  };

  // Add to history, keeping only the most recent entries
  context.errorHistory.unshift(entry);
  if (context.errorHistory.length > MAX_ERROR_HISTORY) {
    context.errorHistory = context.errorHistory.slice(0, MAX_ERROR_HISTORY);
  }

  await saveContext(projectId, context);
}

/** Update the stored project structure metadata (files, dirs, etc.). */
export async function updateProjectStructure(projectId: string, structure: ProjectStructure): Promise<void> {
  if (!projectId || !structure) return;

  const context = await loadContext(projectId);
  context.projectStructure = {
    ...structure,
    capturedAt: new Date().toISOString(),
  };
  await saveContext(projectId, context);
}

/**
 * Save a live directory listing snapshot for a given path.
 * This is the primary source of truth for directory contents.
 *
 * @param dirPath Absolute path inside the container (e.g. /workspace)
 */
export async function updateDirectorySnapshot(projectId: string, dirPath: string, listing: DirectoryListing): Promise<void> {
  if (!projectId || !dirPath || !listing) return;

  const context = await loadContext(projectId);

  if (!context.directorySnapshots) {
    context.directorySnapshots = {};
  }

  context.directorySnapshots[dirPath] = {
    dirs: listing.dirs || [],
    files: listing.files || [],
    capturedAt: new Date().toISOString(),
  };

  // Evict oldest entries if over the limit
  const keys = Object.keys(context.directorySnapshots);
  if (keys.length > MAX_DIR_SNAPSHOTS) {
    const snapshots = context.directorySnapshots;
    keys
      .sort((a, b) => new Date(snapshots[a].capturedAt).getTime() - new Date(snapshots[b].capturedAt).getTime())
      .slice(0, keys.length - MAX_DIR_SNAPSHOTS)
      .forEach((k) => delete snapshots[k]);
  }

  await saveContext(projectId, context);
  log.debug(`Saved directory snapshot for ${dirPath} in project ${projectId}  dirs=${listing.dirs.length}  files=${listing.files.length}`);
}

/**
 * Get relevant past errors that might help diagnose current error.
 * @param _errorSignature A hash/signature of the current error (currently unused)
 * @returns Related past errors
 */
export async function getRelevantHistory(projectId: string, _errorSignature?: string): Promise<ErrorHistoryEntry[]> {
  if (!projectId) return [];

  const context = await loadContext(projectId);
  return context.errorHistory.slice(0, 3); // Return most recent 3
}

/**
 * Build context string for the AI prompt from persisted langmem data.
 * This supplements the live directory listing fetched at request time.
 *
 * @param currentCwd The cwd for the current request, to prioritise that snapshot
 * @returns Context string for the prompt
 */
export async function buildContextForPrompt(projectId: string, currentCwd?: string): Promise<string> {
  if (!projectId) return '';

  const context = await loadContext(projectId);
  const parts: string[] = [];

  // Add project structure metadata if available
  if (context.projectStructure) {
    const struct = context.projectStructure;
    if (struct.rootPath) parts.push(`Project root: ${struct.rootPath}`);
    if (struct.entryPoint) parts.push(`Entry point: ${struct.entryPoint}`);
    if (struct.packageManager) parts.push(`Package manager: ${struct.packageManager}`);
    if (struct.mainFiles && struct.mainFiles.length > 0) {
      parts.push(`Key files: ${struct.mainFiles.slice(0, 8).join(', ')}`);
    }
  }

  // Add stored directory snapshots
  const snapshots = context.directorySnapshots || {};
  const snapshotKeys = Object.keys(snapshots);
  if (snapshotKeys.length > 0) {
    // Sort: current cwd first, then others alphabetically
    const sorted = snapshotKeys.sort((a, b) => {
      if (currentCwd && a === currentCwd) return -1;
      if (currentCwd && b === currentCwd) return 1;
      return a.localeCompare(b);
    });

    parts.push('\nKnown filesystem layout (from previous scans):');
    for (const dirPath of sorted) {
      const snap = snapshots[dirPath];
      const age = Math.round((Date.now() - new Date(snap.capturedAt).getTime()) / 1000);
      const ageStr = age < 60 ? `${age}s ago` : age < 3600 ? `${Math.round(age / 60)}m ago` : `${Math.round(age / 3600)}h ago`;
      if (snap.dirs.length > 0) {
        parts.push(`  ${dirPath}/ subdirs: ${snap.dirs.join(', ')}  [scanned ${ageStr}]`);
      }
      if (snap.files.length > 0) {
        parts.push(`  ${dirPath}/ files: ${snap.files.join(', ')}`);
      }
    }
  }

  // Add relevant error history
  if (context.errorHistory && context.errorHistory.length > 0) {
    const recentErrors = context.errorHistory.slice(0, 3);
    parts.push('\nRecent errors in this project:');
    recentErrors.forEach((err, i) => {
      parts.push(`${i + 1}. ${err.errorType}: "${err.command}" → ${err.diagnosis}`);
      if (err.correctCommand) {
        parts.push(`   Fixed with: ${err.correctCommand}`);
      }
    });
  }

  return parts.join('\n');
}
