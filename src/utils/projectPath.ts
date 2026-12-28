import { promises as fs, constants } from 'node:fs';
import path from 'node:path';
import { serverLogger as log } from './logger';

/**
 * Resolve the base path for projects with a writable default.
 * Priority: PROJECTS_DIR -> PROJECTS_BASE_PATH -> <cwd>/projects
 */
export function resolveProjectsBasePath(): string {
  return path.resolve(
    process.env.PROJECTS_DIR ||
      process.env.PROJECTS_BASE_PATH ||
      path.join(process.cwd(), 'projects'),
  );
}

/** Ensure the projects directory exists and is writable. */
export async function ensureProjectsDir(): Promise<string> {
  const baseDir = resolveProjectsBasePath();
  await fs.mkdir(baseDir, { recursive: true });

  try {
    await fs.access(baseDir, constants.W_OK);
  } catch (err) {
    throw new Error(`Projects directory is not writable: ${baseDir} (${(err as Error).message})`);
  }

  log.info(`Projects directory ready at: ${baseDir}`);
  return baseDir;
}
