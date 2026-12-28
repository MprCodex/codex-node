/**
 * Inline Code Completion Service
 *
 * Streams token-by-token completions from Groq using the fast model.
 * Designed for low-latency, debounced calls from the Monaco editor.
 */

import { stream, MODELS, type CancelToken } from '../core/groq-client';
import { buildCompletionPrompt } from '../core/prompt-builder';
import { scrubSecrets, buildContextWindow } from '../core/sanitizer';
import { createLogger } from '../../utils/logger';

const log = createLogger('AI:Completion');

const MAX_COMPLETION_TOKENS = parseInt(process.env.AI_MAX_COMPLETION_TOKENS || '256', 10);

export type { CancelToken };

export interface StreamCompletionParams {
  /** Full file content (will be windowed) */
  content: string;
  /** 1-based cursor line */
  cursorLine: number;
  /** Language id (e.g. 'python', 'typescript') */
  language: string;
  /** File path (for context in prompt) */
  filepath: string;
  /** Project type hint */
  projectType?: string;
  cancelToken?: CancelToken | null;
}

/**
 * Stream an inline code completion. Yields completion text chunks.
 */
export async function* streamCompletion({
  content,
  cursorLine,
  language,
  filepath,
  cancelToken,
}: StreamCompletionParams): AsyncGenerator<string> {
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
