/**
 * Code Explanation Service
 *
 * Generates natural-language explanations for selected code snippets.
 * Uses the smarter model (non-streaming) for higher-quality output.
 */

const { complete, MODELS } = require('../core/groq-client');
const { buildExplainPrompt } = require('../core/prompt-builder');
const { scrubSecrets, truncate } = require('../core/sanitizer');
const { createLogger } = require('../../utils/logger');

const log = createLogger('AI:Explanation');

const MAX_SELECTION_CHARS = 4000; // ~1 000 tokens — generous for most selections
const MAX_EXPLAIN_TOKENS = parseInt(process.env.AI_MAX_EXPLAIN_TOKENS || '512', 10);

/**
 * Generate an explanation for a code selection.
 *
 * @param {object} params
 * @param {string}  params.selection  The selected source code
 * @param {string}  params.language   Language id
 * @param {string}  params.filename   File name (for context)
 * @param {'brief'|'detailed'|'withExamples'} [params.level]  Explanation depth
 *
 * @returns {Promise<string>} Plain-text explanation
 */
async function explainCode({ selection, language, filename, level = 'brief' }) {
  log.debug(`explainCode  file=${filename}  lang=${language}  level=${level}`);

  if (!selection || selection.trim().length === 0) {
    throw new Error('No code selection provided');
  }

  // Sanitize before sending
  const safeSelection = scrubSecrets(truncate(selection, MAX_SELECTION_CHARS));

  const messages = buildExplainPrompt({
    selection: safeSelection,
    language,
    filename,
    level,
  });

  const explanation = await complete({
    messages,
    model: MODELS.smart,
    maxTokens: MAX_EXPLAIN_TOKENS,
  });

  log.debug(`explainCode done  chars=${explanation.length}`);
  return explanation;
}

module.exports = { explainCode };
