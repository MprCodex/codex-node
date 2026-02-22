const fs = require('fs').promises;
const path = require('path');
const { serverLogger: log } = require('./logger');

/**
 * Resolve the base path for projects with a writable default.
 * Priority: PROJECTS_DIR -> PROJECTS_BASE_PATH -> <repo>/projects
 */
function resolveProjectsBasePath() {
  return path.resolve(
    process.env.PROJECTS_DIR ||
    process.env.PROJECTS_BASE_PATH ||
    path.join(process.cwd(), 'projects')
  );
}

/**
 * Ensure the projects directory exists and is writable.
 * Creates it recursively if missing; throws if not writable.
 */
async function ensureProjectsDir() {
  const baseDir = resolveProjectsBasePath();

  // Create directory if it does not exist
  await fs.mkdir(baseDir, { recursive: true });

  // Verify write access
  try {
    await fs.access(baseDir, fs.constants.W_OK);
  } catch (err) {
    throw new Error(`Projects directory is not writable: ${baseDir} (${err.message})`);
  }

  log.info(`Projects directory ready at: ${baseDir}`);
  return baseDir;
}

module.exports = {
  resolveProjectsBasePath,
  ensureProjectsDir
};