/**
 * Groq API client singleton.
 *
 * Wraps the official groq-sdk with:
 * - Singleton instantiation (one client reused across all modules)
 * - Exponential-backoff retry for transient errors (429, 503, network blips)
 * - Timeout guard via AbortController so the event loop is never blocked
 * - Helper to build an async-generator from a streaming response
 */

const Groq = require('groq-sdk');
const { createLogger } = require('../../utils/logger');

const log = createLogger('AI:Groq');

// ── Constants ────────────────────────────────────────────────────────────────
const MAX_RETRIES = 3;
const BASE_DELAY_MS = 500;
const TIMEOUT_MS = parseInt(process.env.AI_TIMEOUT_MS || '20000', 10);

/** Model aliases resolved once at startup */
const MODELS = {
  fast: process.env.AI_FAST_MODEL || 'llama3-8b-8192',
  smart: process.env.AI_DEFAULT_MODEL || 'llama-3.3-70b-versatile',
};

// ── Singleton ────────────────────────────────────────────────────────────────
let _client = null;

function getClient() {
  if (!_client) {
    if (!process.env.GROQ_API_KEY) {
      throw new Error('GROQ_API_KEY is not set. Add it to backend/.env');
    }
    _client = new Groq({ apiKey: process.env.GROQ_API_KEY });
    log.info(`Groq client initialised  fast=${MODELS.fast}  smart=${MODELS.smart}`);
  }
  return _client;
}

// ── Retry helper ─────────────────────────────────────────────────────────────
/**
 * Run `fn` with exponential-backoff retry.
 * Only retries on status 429 (rate limit) or 503 (service unavailable).
 * @param {() => Promise<any>} fn
 * @returns {Promise<any>}
 */
async function withRetry(fn) {
  let lastErr;
  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const status = err?.status ?? err?.statusCode;
      const retryable = status === 429 || status === 503 || err?.code === 'ECONNRESET';
      if (!retryable || attempt === MAX_RETRIES - 1) throw err;
      const delay = BASE_DELAY_MS * 2 ** attempt;
      log.warn(`Groq transient error (attempt ${attempt + 1}/${MAX_RETRIES}), retrying in ${delay}ms: ${err.message}`);
      await new Promise((r) => setTimeout(r, delay));
    }
  }
  throw lastErr;
}

// ── Non-streaming request ────────────────────────────────────────────────────
/**
 * Make a non-streaming chat completion request.
 * @param {{ messages: object[], model?: string, maxTokens?: number }} opts
 * @returns {Promise<string>} The assistant's message content
 */
async function complete({ messages, model = MODELS.smart, maxTokens = 512 }) {
  const client = getClient();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const response = await withRetry(() =>
      client.chat.completions.create(
        { model, messages, max_tokens: maxTokens, stream: false },
        { signal: controller.signal },
      ),
    );
    const text = response.choices?.[0]?.message?.content ?? '';
    log.debug(`complete  model=${model}  tokens=${response.usage?.total_tokens ?? '?'}`);
    return text;
  } finally {
    clearTimeout(timer);
  }
}

// ── Streaming request ────────────────────────────────────────────────────────
/**
 * Make a streaming chat completion request.
 * Returns an async generator that yields text chunks as they arrive.
 * Pass `cancelToken` (a plain object `{ cancelled: false }`) to abort mid-stream.
 *
 * @param {{ messages: object[], model?: string, maxTokens?: number, cancelToken?: object }} opts
 * @returns {AsyncGenerator<string>}
 */
async function* stream({ messages, model = MODELS.fast, maxTokens = 512, cancelToken = null }) {
  const client = getClient();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const streamResponse = await withRetry(() =>
      client.chat.completions.create(
        { model, messages, max_tokens: maxTokens, stream: true },
        { signal: controller.signal },
      ),
    );

    for await (const chunk of streamResponse) {
      if (cancelToken?.cancelled) break;
      const text = chunk.choices?.[0]?.delta?.content;
      if (text) yield text;
    }
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { complete, stream, MODELS };
