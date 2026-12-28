/**
 * Input sanitizer for AI requests.
 *
 * Responsibilities:
 * - Strip secrets / credentials from code before sending to Groq
 * - Enforce hard limits on context size to cap token spend
 * - Build a context window centered around the cursor line
 */

// ── Secret patterns ───────────────────────────────────────────────────────────
// Conservative: only redact values that look like real secrets next to a key-like label.
const SECRET_PATTERNS: RegExp[] = [
  // API keys / tokens assigned to variables
  /(['"`]?(?:api[_-]?key|api[_-]?secret|access[_-]?token|auth[_-]?token|secret[_-]?key|private[_-]?key|client[_-]?secret|bearer)['"`]?\s*[:=]\s*)(['"`])[A-Za-z0-9\-._~+/]{16,}(\2)/gi,
  // Bearer header values
  /Bearer\s+[A-Za-z0-9\-._~+/]{16,}={0,2}/gi,
  // PEM blocks
  /-----BEGIN [A-Z ]+-----[\s\S]+?-----END [A-Z ]+-----/g,
  // AWS-style key patterns
  /(?:AKIA|ASIA|AROA|AIPA|AIDA|ABIA|ACCA)[A-Z0-9]{16}/g,
];

/**
 * Replace detected secrets with "[REDACTED]".
 * Falsy input is returned unchanged.
 */
export function scrubSecrets(text: string): string {
  if (!text) return text;
  let result = text;
  for (const pattern of SECRET_PATTERNS) {
    result = result.replace(pattern, (_match: string, prefix: unknown, quote: unknown) => {
      // Preserve the label part, only redact the value.
      // For the patterns without capture groups, String.replace passes
      // (match, offset, wholeString) — so `prefix` is a number there. The JS
      // original tested `if (prefix)` and, for any match at offset > 0, spliced
      // the offset and the WHOLE input (secret included) back into the output.
      // The typeof guard makes those patterns redact as intended.
      if (typeof prefix === 'string' && prefix) return `${prefix}${String(quote)}[REDACTED]${String(quote)}`;
      return '[REDACTED]';
    });
  }
  return result;
}

// ── Context window builder ────────────────────────────────────────────────────
export const MAX_CONTEXT_CHARS = 8000; // ~2 000 tokens — safe for all Groq models
const WINDOW_LINES = 80;               // lines around cursor

/**
 * Extract a focused context window from file content centered on `cursorLine`.
 * Marks the cursor position with <CURSOR> on a separate line.
 *
 * @param content     Full file content
 * @param cursorLine  1-based line number
 */
export function buildContextWindow(content: string, cursorLine = 1, windowLines = WINDOW_LINES): string {
  if (!content) return '';
  const lines = content.split('\n');
  const half = Math.floor(windowLines / 2);
  const start = Math.max(0, cursorLine - 1 - half);
  const end = Math.min(lines.length, cursorLine - 1 + half);

  const slice = lines.slice(start, end);
  const localCursorIdx = cursorLine - 1 - start;

  // Insert <CURSOR> marker AFTER the cursor line so the model sees the exact position
  if (localCursorIdx >= 0 && localCursorIdx < slice.length) {
    slice.splice(localCursorIdx + 1, 0, '<CURSOR>');
  }

  const joined = slice.join('\n');
  // Hard-cap chars to stay within token budget
  return joined.length > MAX_CONTEXT_CHARS
    ? joined.slice(0, MAX_CONTEXT_CHARS) + '\n... [truncated]'
    : joined;
}

/** Truncate arbitrary text to a char limit. */
export function truncate(text: string, limit = MAX_CONTEXT_CHARS): string {
  if (!text) return '';
  return text.length > limit ? text.slice(0, limit) + '\n... [truncated]' : text;
}
