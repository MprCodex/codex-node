/**
 * AI HTTP Routes
 *
 * These are non-streaming HTTP fallbacks.  The primary path is WebSocket
 * (see sockets/ai-socket-handler.ts) but these endpoints are useful for:
 *  - Simple one-shot explain requests
 *  - Clients that cannot use WebSocket
 *  - Testing / curl
 *
 * All routes require auth + project access verification.
 */

import { Type } from '@sinclair/typebox';
import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { authenticate, verifyProjectAccess } from '../../plugins/auth';
import { ValidationError } from '../../utils/errors';
import { streamCompletion } from '../completion/completion-service';
import { explainCode, type ExplainLevel } from '../explanation/explanation-service';
import { createLogger } from '../../utils/logger';

const log = createLogger('AI:Routes');

const ProjectParams = Type.Object({ projectId: Type.String() });

// The original had no body validation beyond the handler checks below, so the
// bodies are deliberately NOT schema-constrained (no coercion, no stripping).
interface SuggestBody {
  content?: string;
  cursorLine?: unknown;
  language?: string;
  filepath?: string;
  projectType?: string;
}

interface ExplainBody {
  selection?: unknown;
  language?: string;
  filename?: string;
  level?: unknown;
}

const VALID_LEVELS: readonly ExplainLevel[] = ['brief', 'detailed', 'withExamples'];
const isExplainLevel = (level: unknown): level is ExplainLevel =>
  (VALID_LEVELS as readonly unknown[]).includes(level);

const aiRoutes: FastifyPluginAsyncTypebox = async (app) => {
  // ── POST /api/ai/:projectId/suggest ────────────────────────────────────────
  // HTTP (non-streaming) fallback for code completion.
  // Prefer the WebSocket `ai-suggest` event for lower latency.
  app.post(
    '/:projectId/suggest',
    {
      onRequest: [authenticate, verifyProjectAccess],
      schema: { tags: ['ai'], summary: 'Inline code completion (non-streaming fallback)', params: ProjectParams },
    },
    async (request) => {
      const { content, cursorLine, language, filepath, projectType } = (request.body ?? {}) as SuggestBody;

      if (!content) throw new ValidationError('content is required');

      log.info(`suggest  user=${request.user.userId}  project=${request.params.projectId}  file=${filepath}`);

      let suggestion = '';
      for await (const chunk of streamCompletion({
        content,
        cursorLine: Number(cursorLine) || 1,
        language: language || 'plaintext',
        filepath: filepath || 'unknown',
        projectType,
      })) {
        suggestion += chunk;
      }

      return { suggestion, requestId: `http-${Date.now()}` };
    },
  );

  // ── POST /api/ai/:projectId/explain ────────────────────────────────────────
  app.post(
    '/:projectId/explain',
    {
      onRequest: [authenticate, verifyProjectAccess],
      schema: { tags: ['ai'], summary: 'Explain a code selection', params: ProjectParams },
    },
    async (request) => {
      const { selection, language, filename, level } = (request.body ?? {}) as ExplainBody;

      // A non-string selection used to hit `selection.trim is not a function` (500); it is a 400 now.
      if (typeof selection !== 'string' || !selection.trim()) throw new ValidationError('selection is required');

      const resolvedLevel: ExplainLevel = isExplainLevel(level) ? level : 'brief';

      log.info(`explain  user=${request.user.userId}  project=${request.params.projectId}  level=${resolvedLevel}`);

      const explanation = await explainCode({
        selection,
        language: language || 'plaintext',
        filename: filename || 'unknown',
        level: resolvedLevel,
      });

      return { explanation, requestId: `http-${Date.now()}` };
    },
  );
};

export default aiRoutes;
