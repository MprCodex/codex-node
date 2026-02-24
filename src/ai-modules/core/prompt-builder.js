/**
 * Prompt template builder.
 *
 * Each feature has its own builder function that returns a `messages` array
 * ready to pass to the Groq client.  Keeping prompts here (rather than
 * scattered across service files) makes them easy to tune independently.
 */

// ── Feature 1 — Inline code completion ───────────────────────────────────────
/**
 * Build messages for a single-completion request.
 * @param {{ contextWindow: string, language: string, filepath: string, maxTokens?: number }} p
 * @returns {Array<{role: string, content: string}>}
 */
function buildCompletionPrompt({ contextWindow, language, filepath, maxTokens = 256 }) {
  return [
    {
      role: 'system',
      content: [
        'You are an expert code-completion assistant embedded in a collaborative IDE.',
        `Language: ${language || 'unknown'}`,
        `File: ${filepath || 'unknown'}`,
        '',
        'Rules:',
        '- Return ONLY the completion text — no markdown fences, no explanations.',
        '- Complete the code at the <CURSOR> marker.',
        '- Match the existing indentation and coding style exactly.',
        '- Keep the completion concise (≤ 15 lines unless the context demands more).',
        '- If the cursor is inside a statement, complete only that statement.',
        '- Never repeat code that appears before <CURSOR>.',
      ].join('\n'),
    },
    {
      role: 'user',
      content: `Complete the code at <CURSOR>:\n\n${contextWindow}`,
    },
  ];
}

// ── Feature 2 — Code explanation / documentation ──────────────────────────────
/**
 * @param {{ selection: string, language: string, filename: string, level: 'brief'|'detailed'|'withExamples' }} p
 * @returns {Array<{role: string, content: string}>}
 */
function buildExplainPrompt({ selection, language, filename, level = 'brief' }) {
  const depthInstructions = {
    brief: [
      'Explain what this code does in 2-3 sentences.',
      'Focus on the intent, not implementation details.',
    ],
    detailed: [
      'Provide a detailed explanation:',
      '1. What the code does',
      '2. Parameters / inputs and their types',
      '3. Return value or side effects',
      '4. Edge cases or error conditions to be aware of',
    ],
    withExamples: [
      'Explain the code and then provide 1-2 concrete usage examples.',
      'Keep examples short and directly runnable.',
    ],
  };

  const instructions = (depthInstructions[level] || depthInstructions.brief).join('\n');

  return [
    {
      role: 'system',
      content: [
        'You are a senior engineer providing inline documentation for a code editor.',
        `Language: ${language || 'unknown'}  File: ${filename || 'unknown'}`,
        '',
        instructions,
        '',
        'Style:',
        '- Plain prose, no markdown headers.',
        '- Max 300 words.',
        '- No filler phrases ("Certainly!", "Sure!", etc.).',
      ].join('\n'),
    },
    {
      role: 'user',
      content: `Explain this code:\n\n${selection}`,
    },
  ];
}

// ── Feature 3 — AI Error Detective ───────────────────────────────────────────
/**
 * @param {{ command: string, stdout: string, stderr: string, exitCode: number,
 *           filepath: string, fileContent: string, language: string, projectType?: string }} p
 * @returns {Array<{role: string, content: string}>}
 */
function buildErrorDetectivePrompt({
  command,
  stdout,
  stderr,
  exitCode,
  filepath,
  fileContent,
  language,
  projectType,
}) {
  return [
    {
      role: 'system',
      content: [
        'You are an AI debugging assistant inside a collaborative code editor.',
        'A terminal command has failed. Your job is to:',
        '  1. Diagnose the root cause in one sentence.',
        '  2. Explain what needs to change.',
        '  3. Provide a minimal code fix as a unified diff or corrected snippet.',
        '',
        'Output format — you MUST follow this exactly:',
        'DIAGNOSIS: <one-sentence root cause>',
        'FIX: <short explanation of what to change>',
        '```fix',
        '<corrected file content OR unified diff — minimal change only>',
        '```',
        '',
        'If the error cannot be fixed by changing the file (e.g., missing package,',
        'permission issue, wrong command), output NO_FILE_FIX inside the fix block.',
        '',
        'Rules:',
        '- Be concise. No greetings, no padding.',
        `- Language: ${language || 'unknown'}  Project type: ${projectType || 'unknown'}`,
      ].join('\n'),
    },
    {
      role: 'user',
      content: [
        `Command: ${command}`,
        `Exit code: ${exitCode}`,
        '',
        '=== STDERR ===',
        stderr || '(empty)',
        '',
        '=== STDOUT ===',
        stdout || '(empty)',
        '',
        `=== FILE: ${filepath || 'unknown'} ===`,
        fileContent || '(no file content provided)',
      ].join('\n'),
    },
  ];
}

module.exports = { buildCompletionPrompt, buildExplainPrompt, buildErrorDetectivePrompt };
