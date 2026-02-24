/**
 * Inline Code Completion Service
 *
 * Streams token-by-token completions from Groq using the fast model.
 * Designed for low-latency, debounced calls from the Monaco editor.
 */

const { stream, MODELS } = require('../core/groq-client');
const { buildCompletionPrompt } = require('../core/prompt-builder');
const { scrubSecrets, buildContextWindow } = require('../core/sanitizer');
const { createLogger } = require('../../utils/logger');

const log = createLogger('AI:Completion');

const MAX_COMPLETION_TOKENS = parseInt(process.env.AI_MAX_COMPLETION_TOKENS || '256', 10);

/**
 * Stream an inline code completion.
 *
 * @param {object} params
 * @param {string}  params.content       Full file content (will be windowed)
 * @param {number}  params.cursorLine    1-based cursor line
 * @param {string}  params.language      Language id (e.g. 'python', 'typescript')
 * @param {string}  params.filepath      File path (for context in prompt)
 * @param {string}  [params.projectType] Project type hint
 * @param {object}  [params.cancelToken] `{ cancelled: false }` — set `.cancelled = true` to abort
 *
 * @yields {string} Completion text chunks
 */
async function* streamCompletion({ content, cursorLine, language, filepath, projectType, cancelToken }) {
  log.debug(`streamCompletion  file=${filepath}  line=${cursorLine}  lang=${language}`);

  // 1. Build context window around cursor
  const contextWindow = buildContextWindow(content, cursorLine);

  // 2. Scrub secrets from code before sending to external API
  const safeContext = scrubSecrets(contextWindow);

  // 3. Build prompt messages
  const messages = buildCompletionPrompt({
    contextWindow: safeContext,
    language,
    filepath,
    maxTokens: MAX_COMPLETION_TOKENS,
  });

  // 4. Stream from Groq — fast model for low latency
  let totalChars = 0;
  for await (const chunk of stream({
    messages,
    model: MODELS.fast,
    maxTokens: MAX_COMPLETION_TOKENS,
    cancelToken,
  })) {
    totalChars += chunk.length;
    yield chunk;
  }

  log.debug(`streamCompletion done  chars=${totalChars}`);
}

module.exports = { streamCompletion };
