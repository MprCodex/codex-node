/**
 * AI Error Detective Service
 *
 * When a terminal command exits with a non-zero code, this service:
 *  1. Receives the command, stderr/stdout, the open file content
 *  2. Asks Groq (smart model, streaming) to diagnose & produce a minimal fix
 *  3. Streams the response back so the UI can show it token-by-token
 *
 * The AI is instructed to output a structured response with DIAGNOSIS, FIX,
 * and a fenced ```fix``` code block — the frontend parses these segments.
 */

const { stream, MODELS } = require('../core/groq-client');
const { buildErrorDetectivePrompt } = require('../core/prompt-builder');
const { scrubSecrets, truncate } = require('../core/sanitizer');
const { createLogger } = require('../../utils/logger');

const log = createLogger('AI:ErrorDetective');

const MAX_FILE_CHARS = 5000;    // limit file content sent to Groq
const MAX_OUTPUT_CHARS = 2000;  // limit terminal output sent to Groq
const MAX_FIX_TOKENS = parseInt(process.env.AI_MAX_FIX_TOKENS || '768', 10);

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
 * @param {string}  [params.projectType] Project type hint
 * @param {object}  [params.cancelToken] `{ cancelled: false }` to abort
 *
 * @yields {string} Streaming response chunks
 */
async function* streamErrorAnalysis({
  command,
  stdout,
  stderr,
  exitCode,
  filepath,
  fileContent,
  language,
  projectType,
  cancelToken,
}) {
  log.debug(`streamErrorAnalysis  cmd="${command}"  exit=${exitCode}  file=${filepath}`);

  // Sanitize all user-controlled inputs before sending to external API
  const safeFileContent = scrubSecrets(truncate(fileContent, MAX_FILE_CHARS));
  const safeStdout = scrubSecrets(truncate(stdout, MAX_OUTPUT_CHARS));
  const safeStderr = scrubSecrets(truncate(stderr, MAX_OUTPUT_CHARS));
  const safeCommand = scrubSecrets(command || '');

  const messages = buildErrorDetectivePrompt({
    command: safeCommand,
    stdout: safeStdout,
    stderr: safeStderr,
    exitCode,
    filepath: filepath || 'unknown',
    fileContent: safeFileContent,
    language: language || 'unknown',
    projectType,
  });

  let totalChars = 0;
  for await (const chunk of stream({
    messages,
    model: MODELS.smart,
    maxTokens: MAX_FIX_TOKENS,
    cancelToken,
  })) {
    totalChars += chunk.length;
    yield chunk;
  }

  log.debug(`streamErrorAnalysis done  chars=${totalChars}`);
}

module.exports = { streamErrorAnalysis };
