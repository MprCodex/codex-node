/**
 * Prompt template builder.
 *
 * Each feature has its own builder function that returns a `messages` array
 * ready to pass to the Groq client.  Keeping prompts here (rather than
 * scattered across service files) makes them easy to tune independently.
 */

import type { ChatMessage } from './groq-client';

export interface CompletionPromptParams {
  contextWindow: string;
  language?: string;
  filepath?: string;
  maxTokens?: number;
}

export type ExplainLevel = 'brief' | 'detailed' | 'withExamples';

export interface ExplainPromptParams {
  selection: string;
  language?: string;
  filename?: string;
  level?: ExplainLevel;
}

export interface ErrorDetectivePromptParams {
  command: string;
  stdout?: string;
  stderr?: string;
  exitCode?: number | null;
  filepath?: string;
  fileContent?: string;
  language?: string;
  projectType?: string;
  projectContext?: string;
  projectRoot?: string;
}

// ── Feature 1 — Inline code completion ───────────────────────────────────────
/** Build messages for a single-completion request. */
export function buildCompletionPrompt({ contextWindow, language, filepath }: CompletionPromptParams): ChatMessage[] {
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
export function buildExplainPrompt({ selection, language, filename, level = 'brief' }: ExplainPromptParams): ChatMessage[] {
  const depthInstructions: Record<ExplainLevel, string[]> = {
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
export function buildErrorDetectivePrompt({
  command,
  stdout,
  stderr,
  exitCode,
  filepath,
  fileContent,
  language,
  projectType,
  projectContext,
  projectRoot,
}: ErrorDetectivePromptParams): ChatMessage[] {
  // Determine relative path for cleaner display
  const displayPath = filepath && projectRoot
    ? filepath.replace(projectRoot, '').replace(/^\//, '')
    : filepath;

  return [
    {
      role: 'system',
      content: [
        'You are an expert debugging assistant. You analyze errors with absolute certainty and provide definitive solutions.',
        '',
        'CRITICAL RULES:',
        '- Be DEFINITIVE. Never say "might be", "could be", "possibly", "perhaps", "maybe", or "try".',
        '- State the exact cause with confidence. You KNOW what the error is.',
        '- Provide the EXACT fix — not suggestions, not options, THE solution.',
        '- When the error is due to a wrong command, provide the CORRECT command that will work.',
        '',
        'OUTPUT FORMAT — follow EXACTLY:',
        '',
        'DIAGNOSIS: <single sentence stating the EXACT root cause — no hedging>',
        '',
        'FIX: <brief explanation of the EXACT change needed>',
        '',
        'If the error is due to a WRONG COMMAND (typo, wrong flags, wrong path, wrong syntax):',
        '```command',
        '<the EXACT corrected command to run — ready to execute>',
        '```',
        '',
        'If the error requires a CODE FIX in the file:',
        '```fix',
        '<the corrected code snippet — minimal change only>',
        '```',
        '',
        'If no fix is possible (e.g., external service down, hardware issue):',
        '```fix',
        'NO_FILE_FIX',
        '```',
        '',
        'Additional rules:',
        '- For command errors: always include ```command``` block with the corrected command.',
        '- For code errors: always include ```fix``` block with the corrected code.',
        '- For dependency errors: provide the install command in ```command``` block.',
        '- No greetings, no "I" statements, no explanations beyond DIAGNOSIS and FIX.',
        `- Language: ${language || 'unknown'}`,
        `- Project type: ${projectType || 'unknown'}`,
        projectRoot ? `- Project root: ${projectRoot}` : '',
      ].filter(Boolean).join('\n'),
    },
    {
      role: 'user',
      content: [
        `Failed command: ${command}`,
        `Exit code: ${exitCode}`,
        `Working file: ${displayPath || 'unknown'}`,
        '',
        '=== ERROR OUTPUT (STDERR) ===',
        stderr || '(empty)',
        '',
        '=== STANDARD OUTPUT (STDOUT) ===',
        stdout || '(empty)',
        '',
        ...(projectContext ? ['=== PROJECT CONTEXT ===', projectContext, ''] : []),
        `=== FILE CONTENT: ${displayPath || 'unknown'} ===`,
        fileContent || '(no file content provided)',
      ].join('\n'),
    },
  ];
}
