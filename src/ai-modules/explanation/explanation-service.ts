/**
 * Code Explanation Service
 *
 * Generates natural-language explanations for selected code snippets.
 * Uses the smarter model (non-streaming) for higher-quality output.
 */

import { complete, MODELS } from '../core/groq-client';
import { buildExplainPrompt } from '../core/prompt-builder';
import { scrubSecrets, truncate } from '../core/sanitizer';
import { createLogger } from '../../utils/logger';

const log = createLogger('AI:Explanation');

const MAX_SELECTION_CHARS = 4000; // ~1 000 tokens — generous for most selections
const MAX_EXPLAIN_TOKENS = parseInt(process.env.AI_MAX_EXPLAIN_TOKENS || '512', 10);

/** Explanation depth */
export type ExplainLevel = 'brief' | 'detailed' | 'withExamples';

export interface ExplainCodeParams {
  /** The selected source code */
  selection: string;
  /** Language id */
  language: string;
  /** File name (for context) */
  filename: string;
  level?: ExplainLevel;
}

/**
 * Generate a plain-text explanation for a code selection.
 */
export async function explainCode({ selection, language, filename, level = 'brief' }: ExplainCodeParams): Promise<string> {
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
