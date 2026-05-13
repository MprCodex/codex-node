/**
 * AI Error Detective Service
 *
 * When a terminal command exits with a non-zero code, this service:
 *  1. Receives the command, stderr/stdout, the open file content
 *  2. Retrieves project context from MongoDB and langmem for better solutions
 *  3. Fetches LIVE directory listing from the container for accurate suggestions
 *  4. Asks Groq (smart model, streaming) to diagnose & produce a definitive fix
 *  5. Streams the response back so the UI can show it token-by-token
 *  6. Records the error for future context improvement
 *
 * The AI outputs a structured response with:
 *   - DIAGNOSIS: The exact root cause (definitive, not hedged)
 *   - FIX: What needs to change
 *   - ```command```: The correct command to run (for command errors)
 *   - ```fix```: The corrected code (for code errors)
 */

const { stream, MODELS } = require('../core/groq-client');
const { buildErrorDetectivePrompt } = require('../core/prompt-builder');
const { scrubSecrets, truncate } = require('../core/sanitizer');
const langmem = require('../core/langmem');
const { Models } = require('../../models');
const DockerUtils = require('../../utils/docker');
const { createLogger } = require('../../utils/logger');

const log = createLogger('AI:ErrorDetective');

const MAX_FILE_CHARS = 5000;    // limit file content sent to Groq
const MAX_OUTPUT_CHARS = 2000;  // limit terminal output sent to Groq
const MAX_FIX_TOKENS = parseInt(process.env.AI_MAX_FIX_TOKENS || '1024', 10);

/**
 * Fetch project metadata from MongoDB for context.
 * @param {string} projectId
 * @returns {Promise<object|null>}
 */
async function getProjectMetadata(projectId) {
  if (!projectId) return null;

  try {
    const project = await Models.projects().findOne({ projectId });
    if (!project) return null;

    return {
      name: project.name,
      type: project.type,
      language: project.metadata?.language || project.type,
      rootPath: project.filesystem?.projectPath || null,
      entryPoint: project.metadata?.entryPoint || null,
      packageManager: project.metadata?.packageManager || null,
    };
  } catch (err) {
    log.warn(`Failed to fetch project metadata: ${err.message}`);
    return null;
  }
}

/**
 * Get project file structure for context.
 * @param {string} projectId
 * @returns {Promise<string[]>}
 */
async function getProjectFiles(projectId) {
  if (!projectId) return [];

  try {
    const files = await Models.projectFiles().find(
      { projectId },
      { projection: { path: 1, name: 1 } }
    ).limit(20).toArray();

    return files.map((f) => f.path || f.name);
  } catch (err) {
    log.warn(`Failed to fetch project files: ${err.message}`);
    return [];
  }
}

/**
 * Get LIVE directory listing from the container.
 * This is crucial for suggesting correct file/folder names.
 * @param {string} containerId
 * @param {string} cwd - Current working directory in the container
 * @returns {Promise<{ files: string[], dirs: string[] }>}
 */
async function getContainerDirectoryListing(containerId, cwd) {
  if (!containerId || !cwd) return { files: [], dirs: [] };

  try {
    // Get directory listing with file types.
    // Argv form — no shell, so an attacker-controlled `cwd` cannot break out
    // of the ls argument list (audit AUDIT-009 / AUDIT-013).
    const result = await DockerUtils.execArgvInContainer(
      containerId,
      ['ls', '-la', cwd]
    );

    if (!result.stdout) return { files: [], dirs: [] };

    // Drop the totals line that `ls -la` prints first.
    const lines = result.stdout.trim().split('\n').filter(Boolean).slice(1);
    const files = [];
    const dirs = [];

    for (const line of lines) {
      // Parse ls -la output: drwxr-xr-x 2 root root 4096 Feb 28 10:00 dirname
      const parts = line.split(/\s+/);
      if (parts.length < 9) continue;

      const name = parts.slice(8).join(' '); // Handle names with spaces
      if (name === '.' || name === '..') continue;

      if (line.startsWith('d')) {
        dirs.push(name);
      } else if (line.startsWith('-') || line.startsWith('l')) {
        files.push(name);
      }
    }

    return { files, dirs };
  } catch (err) {
    log.warn(`Failed to get container directory listing: ${err.message}`);
    return { files: [], dirs: [] };
  }
}

/**
 * Parse the AI response to extract command and fix blocks.
 * @param {string} fullResponse
 * @returns {{ diagnosis: string, fix: string, command: string|null, code: string|null }}
 */
function parseResponse(fullResponse) {
  const diagnosisMatch = fullResponse.match(/DIAGNOSIS:\s*(.+?)(?=\n|FIX:|$)/s);
  const fixMatch = fullResponse.match(/FIX:\s*(.+?)(?=```|$)/s);
  const commandMatch = fullResponse.match(/```command\n([\s\S]+?)```/);
  const codeMatch = fullResponse.match(/```(?:fix|patch|diff)\n([\s\S]+?)```/);

  return {
    diagnosis: diagnosisMatch?.[1]?.trim() || '',
    fix: fixMatch?.[1]?.trim() || '',
    command: commandMatch?.[1]?.trim() || null,
    code: codeMatch?.[1]?.trim() || null,
  };
}

/**
 * Determine error type from stderr/stdout content.
 * @param {string} stderr
 * @param {string} stdout
 * @param {string} command
 * @returns {string}
 */
function classifyError(stderr, stdout, command) {
  const combined = `${stderr} ${stdout}`.toLowerCase();

  if (combined.includes('command not found') || combined.includes('not recognized')) {
    return 'command_not_found';
  }
  if (combined.includes('permission denied') || combined.includes('access denied')) {
    return 'permission';
  }
  if (combined.includes('module not found') || combined.includes('cannot find module') ||
      combined.includes('no module named') || combined.includes('import error')) {
    return 'dependency';
  }
  if (combined.includes('syntaxerror') || combined.includes('syntax error') ||
      combined.includes('unexpected token') || combined.includes('parsing error')) {
    return 'syntax';
  }
  if (combined.includes('typeerror') || combined.includes('type error')) {
    return 'type';
  }
  if (combined.includes('referenceerror') || combined.includes('undefined')) {
    return 'reference';
  }
  if (combined.includes('connection refused') || combined.includes('econnrefused') ||
      combined.includes('network')) {
    return 'network';
  }

  return 'runtime';
}

/**
 * Stream an error diagnosis and suggested fix.
 *
 * @param {object} params
 * @param {string}  params.command       The failed shell command
 * @param {string}  params.stdout        Terminal stdout
 * @param {string}  params.stderr        Terminal stderr
 * @param {number}  params.exitCode      Non-zero exit code
 * @param {string}  params.filepath      Currently open file path
 * @param {string}  params.fileContent   Currently open file content
 * @param {string}  params.language      Language of the open file
 * @param {string}  [params.projectId]   Project ID for context retrieval
 * @param {string}  [params.containerId] Container ID for live filesystem access
 * @param {string}  [params.cwd]         Current working directory in container
 * @param {string}  [params.projectType] Project type hint
 * @param {object}  [params.cancelToken] `{ cancelled: false }` to abort
 *
 * @yields {{ chunk: string, metadata?: object }} Streaming response chunks with optional metadata
 */
async function* streamErrorAnalysis({
  command,
  stdout,
  stderr,
  exitCode,
  filepath,
  fileContent,
  language,
  projectId,
  containerId,
  cwd,
  projectType,
  cancelToken,
}) {
  log.debug(`streamErrorAnalysis  cmd="${command}"  exit=${exitCode}  file=${filepath}  project=${projectId || 'none'}  cwd=${cwd || 'unknown'}`);

  // Sanitize all user-controlled inputs before sending to external API
  const safeFileContent = scrubSecrets(truncate(fileContent, MAX_FILE_CHARS));
  const safeStdout = scrubSecrets(truncate(stdout, MAX_OUTPUT_CHARS));
  const safeStderr = scrubSecrets(truncate(stderr, MAX_OUTPUT_CHARS));
  const safeCommand = scrubSecrets(command || '');

  // Fetch LIVE directory listing from container — crucial for suggesting correct names
  let directoryListing = { files: [], dirs: [] };
  if (containerId && cwd) {
    directoryListing = await getContainerDirectoryListing(containerId, cwd);
    log.debug(`Directory listing in ${cwd}: dirs=[${directoryListing.dirs.join(', ')}] files=[${directoryListing.files.slice(0, 5).join(', ')}...]`);

    // Persist to langmem immediately — so future requests benefit even if this one is cancelled
    if (projectId && (directoryListing.dirs.length > 0 || directoryListing.files.length > 0)) {
      langmem.updateDirectorySnapshot(projectId, cwd, directoryListing)
        .catch((e) => log.warn(`Failed to persist directory snapshot: ${e.message}`));
    }
  }

  // Fetch project context from MongoDB and langmem
  let projectMetadata = null;
  let projectContext = '';
  let projectRoot = null;

  if (projectId) {
    try {
      // Get project metadata from MongoDB
      projectMetadata = await getProjectMetadata(projectId);
      if (projectMetadata) {
        projectRoot = projectMetadata.rootPath;
        projectType = projectType || projectMetadata.type;
      }

      // Get project files for structure awareness
      const projectFiles = await getProjectFiles(projectId);

      // Get stored context from langmem (pass cwd so that path's snapshot is listed first)
      const langmemContext = await langmem.buildContextForPrompt(projectId, cwd);

      // Build combined context
      const contextParts = [];

      // CRITICAL: Include current directory contents for accurate command suggestions
      if (cwd) {
        contextParts.push(`Current working directory: ${cwd}`);
      }
      if (directoryListing.dirs.length > 0) {
        contextParts.push(`Directories in cwd: ${directoryListing.dirs.join(', ')}`);
      }
      if (directoryListing.files.length > 0) {
        contextParts.push(`Files in cwd: ${directoryListing.files.slice(0, 15).join(', ')}`);
      }

      if (projectMetadata) {
        contextParts.push(`Project: ${projectMetadata.name} (${projectMetadata.type})`);
        if (projectMetadata.entryPoint) {
          contextParts.push(`Entry point: ${projectMetadata.entryPoint}`);
        }
        if (projectMetadata.packageManager) {
          contextParts.push(`Package manager: ${projectMetadata.packageManager}`);
        }
      }
      if (projectFiles.length > 0) {
        contextParts.push(`Project files: ${projectFiles.slice(0, 10).join(', ')}`);
      }
      if (langmemContext) {
        contextParts.push(langmemContext);
      }

      projectContext = contextParts.join('\n');
    } catch (err) {
      log.warn(`Failed to build project context: ${err.message}`);
    }
  } else if (directoryListing.dirs.length > 0 || directoryListing.files.length > 0) {
    // Even without projectId, include directory listing if we have it
    const contextParts = [];
    if (cwd) {
      contextParts.push(`Current working directory: ${cwd}`);
    }
    if (directoryListing.dirs.length > 0) {
      contextParts.push(`Directories in cwd: ${directoryListing.dirs.join(', ')}`);
    }
    if (directoryListing.files.length > 0) {
      contextParts.push(`Files in cwd: ${directoryListing.files.slice(0, 15).join(', ')}`);
    }
    projectContext = contextParts.join('\n');
  }

  const messages = buildErrorDetectivePrompt({
    command: safeCommand,
    stdout: safeStdout,
    stderr: safeStderr,
    exitCode,
    filepath: filepath || 'unknown',
    fileContent: safeFileContent,
    language: language || 'unknown',
    projectType,
    projectContext,
    projectRoot,
  });

  let fullResponse = '';
  let totalChars = 0;

  for await (const chunk of stream({
    messages,
    model: MODELS.smart,
    maxTokens: MAX_FIX_TOKENS,
    cancelToken,
  })) {
    totalChars += chunk.length;
    fullResponse += chunk;
    yield chunk;
  }

  // After streaming completes, parse and record for future context
  if (projectId && fullResponse) {
    try {
      const parsed = parseResponse(fullResponse);
      const errorType = classifyError(safeStderr, safeStdout, safeCommand);

      await langmem.recordError(projectId, {
        command: safeCommand,
        errorType,
        diagnosis: parsed.diagnosis,
        solution: parsed.fix,
        correctCommand: parsed.command,
      });

      // Update project structure if we have metadata
      if (projectMetadata) {
        await langmem.updateProjectStructure(projectId, {
          rootPath: projectMetadata.rootPath,
          entryPoint: projectMetadata.entryPoint,
          packageManager: projectMetadata.packageManager,
          mainFiles: await getProjectFiles(projectId),
        });
      }
    } catch (err) {
      log.warn(`Failed to record error context: ${err.message}`);
    }
  }

  log.debug(`streamErrorAnalysis done  chars=${totalChars}`);
}

module.exports = { streamErrorAnalysis, parseResponse };
