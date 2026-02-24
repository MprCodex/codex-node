/**
 * AI HTTP Routes
 *
 * These are non-streaming HTTP fallbacks.  The primary path is WebSocket
 * (see sockets/ai-socket-handler.js) but these endpoints are useful for:
 *  - Simple one-shot explain requests
 *  - Clients that cannot use WebSocket
 *  - Testing / curl
 *
 * All routes require auth + project access verification.
 */

const { Router } = require('express');
const { authMiddleware } = require('../../middleware/auth');
const { verifyProjectAccess } = require('../../middleware/teamAuth');
const { asyncHandler, ValidationError } = require('../../utils/errors');
const { streamCompletion } = require('../completion/completion-service');
const { explainCode } = require('../explanation/explanation-service');
const { createLogger } = require('../../utils/logger');

const router = Router();
const log = createLogger('AI:Routes');

// ── POST /api/ai/:projectId/suggest ──────────────────────────────────────────
// HTTP (non-streaming) fallback for code completion.
// Prefer the WebSocket `ai-suggest` event for lower latency.
router.post(
  '/:projectId/suggest',
  authMiddleware,
  verifyProjectAccess,
  asyncHandler(async (req, res) => {
    const { content, cursorLine, language, filepath, projectType } = req.body;

    if (!content) throw new ValidationError('content is required');

    log.info(`suggest  user=${req.user.userId}  project=${req.params.projectId}  file=${filepath}`);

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

    res.json({ suggestion, requestId: `http-${Date.now()}` });
  }),
);

// ── POST /api/ai/:projectId/explain ──────────────────────────────────────────
router.post(
  '/:projectId/explain',
  authMiddleware,
  verifyProjectAccess,
  asyncHandler(async (req, res) => {
    const { selection, language, filename, level } = req.body;

    if (!selection || !selection.trim()) throw new ValidationError('selection is required');

    const validLevels = ['brief', 'detailed', 'withExamples'];
    const resolvedLevel = validLevels.includes(level) ? level : 'brief';

    log.info(`explain  user=${req.user.userId}  project=${req.params.projectId}  level=${resolvedLevel}`);

    const explanation = await explainCode({
      selection,
      language: language || 'plaintext',
      filename: filename || 'unknown',
      level: resolvedLevel,
    });

    res.json({ explanation, requestId: `http-${Date.now()}` });
  }),
);

module.exports = router;
