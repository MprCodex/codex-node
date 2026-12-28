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

import { stream, MODELS, type CancelToken } from '../core/groq-client';
import { buildErrorDetectivePrompt } from '../core/prompt-builder';
import { scrubSecrets, truncate } from '../core/sanitizer';
import * as langmem from '../core/langmem';
import { Models } from '../../models';
import DockerUtils from '../../utils/docker';
import { errorMessage } from '../../utils/errors';
import { createLogger } from '../../utils/logger';

const log = createLogger('AI:ErrorDetective');

const MAX_FILE_CHARS = 5000;    // limit file content sent to Groq
const MAX_OUTPUT_CHARS = 2000;  // limit terminal output sent to Groq
const MAX_FIX_TOKENS = parseInt(process.env.AI_MAX_FIX_TOKENS || '1024', 10);

interface ProjectMetadataSummary {
  name: string;
  type: string;
  language: string;
  rootPath: string | null;
  entryPoint: string | null;
  packageManager: string | null;
}

interface DirectoryListing {
  files: string[];
  dirs: string[];
}

export interface ParsedErrorResponse {
  diagnosis: string;
  fix: string;
  command: string | null;
  code: string | null;
}

export interface StreamErrorAnalysisParams {
  /** The failed shell command */
  command: string;
  /** Terminal stdout */
  stdout: string;
  /** Terminal stderr */
  stderr: string;
  /** Non-zero exit code */
  exitCode: number;
  /** Currently open file path */
  filepath: string;
  /** Currently open file content */
  fileContent: string;
  /** Language of the open file */
  language: string;
  /** Project ID for context retrieval */
  projectId?: string | null;
  /** Container ID for live filesystem access */
  containerId?: string | null;
  /** Current working directory in container */
  cwd?: string;
  /** Project type hint */
  projectType?: string;
  /** `{ cancelled: false }` to abort */
  cancelToken?: CancelToken | null;
}

/**
 * Fetch project metadata from MongoDB for context.
 */
async function getProjectMetadata(projectId: string): Promise<ProjectMetadataSummary | null> {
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
    log.warn(`Failed to fetch project metadata: ${errorMessage(err)}`);
    return null;
  }
}

/**
 * Get project file structure for context.
 */
async function getProjectFiles(projectId: string): Promise<string[]> {
  if (!projectId) return [];

  try {
    const files = await Models.projectFiles().find(
      { projectId },
      { projection: { path: 1, name: 1 } }
    ).limit(20).toArray();

    return files.map((f) => f.path || f.name || '');
  } catch (err) {
    log.warn(`Failed to fetch project files: ${errorMessage(err)}`);
    return [];
  }
}

/**
 * Get LIVE directory listing from the container.
 * This is crucial for suggesting correct file/folder names.
 * @param cwd Current working directory in the container
 */
async function getContainerDirectoryListing(containerId: string, cwd: string): Promise<DirectoryListing> {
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
    const files: string[] = [];
    const dirs: string[] = [];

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
    log.warn(`Failed to get container directory listing: ${errorMessage(err)}`);
    return { files: [], dirs: [] };
  }
}

/**
 * Parse the AI response to extract command and fix blocks.
 */
export function parseResponse(fullResponse: string): ParsedErrorResponse {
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
 */
function classifyError(stderr: string, stdout: string, _command: string): string {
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
 * Stream an error diagnosis and suggested fix. Yields response text chunks.
 */
export async function* streamErrorAnalysis({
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
}: StreamErrorAnalysisParams): AsyncGenerator<string> {
  log.debug(`streamErrorAnalysis  cmd="${command}"  exit=${exitCode}  file=${filepath}  project=${projectId || 'none'}  cwd=${cwd || 'unknown'}`);

  // Sanitize all user-controlled inputs before sending to external API
  const safeFileContent = scrubSecrets(truncate(fileContent, MAX_FILE_CHARS));
  const safeStdout = scrubSecrets(truncate(stdout, MAX_OUTPUT_CHARS));
  const safeStderr = scrubSecrets(truncate(stderr, MAX_OUTPUT_CHARS));
  const safeCommand = scrubSecrets(command || '');

  // Fetch LIVE directory listing from container — crucial for suggesting correct names
  let directoryListing: DirectoryListing = { files: [], dirs: [] };
  if (containerId && cwd) {
    directoryListing = await getContainerDirectoryListing(containerId, cwd);
    log.debug(`Directory listing in ${cwd}: dirs=[${directoryListing.dirs.join(', ')}] files=[${directoryListing.files.slice(0, 5).join(', ')}...]`);

    // Persist to langmem immediately — so future requests benefit even if this one is cancelled
    if (projectId && (directoryListing.dirs.length > 0 || directoryListing.files.length > 0)) {
      langmem.updateDirectorySnapshot(projectId, cwd, directoryListing)
        .catch((e: unknown) => log.warn(`Failed to persist directory snapshot: ${errorMessage(e)}`));
    }
  }

  // Fetch project context from MongoDB and langmem
  let projectMetadata: ProjectMetadataSummary | null = null;
  let projectContext = '';
  let projectRoot: string | null = null;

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
      const contextParts: string[] = [];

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
      log.warn(`Failed to build project context: ${errorMessage(err)}`);
    }
  } else if (directoryListing.dirs.length > 0 || directoryListing.files.length > 0) {
    // Even without projectId, include directory listing if we have it
    const contextParts: string[] = [];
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
    // null -> undefined: the prompt builder only truthiness-checks it.
    projectRoot: projectRoot ?? undefined,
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
          rootPath: projectMetadata.rootPath ?? undefined,
          entryPoint: projectMetadata.entryPoint ?? undefined,
          packageManager: projectMetadata.packageManager ?? undefined,
          mainFiles: await getProjectFiles(projectId),
        });
      }
    } catch (err) {
      log.warn(`Failed to record error context: ${errorMessage(err)}`);
    }
  }

  log.debug(`streamErrorAnalysis done  chars=${totalChars}`);
}
