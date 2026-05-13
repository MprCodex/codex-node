/**
 * AI Socket Event Handlers
 *
 * Registers three socket events per connected user:
 *
 *   ai-suggest      → streams inline completion chunks back as `ai-suggestion`
 *   ai-explain      → returns a one-shot explanation as `ai-explain-result`
 *   ai-debug-error  → streams Error Detective analysis as `ai-error-fix`
 *
 * Each handler:
 *  - Validates the required payload fields
 *  - Cancels any in-flight request from the same socket before starting a new one
 *  - Streams results back with `{ requestId, chunk, isFinal }` payloads
 *  - Handles errors gracefully without crashing the socket connection
 */

const { streamCompletion } = require('../completion/completion-service');
const { explainCode } = require('../explanation/explanation-service');
const { streamErrorAnalysis } = require('../error-detective/error-detective-service');
const { authorizeProject } = require('../../sockets/socketAuth');
const { createLogger } = require('../../utils/logger');

const log = createLogger('AI:Socket');

/**
 * Per-socket in-flight cancellation tokens.
 * Key: socketId  Value: { cancelled: boolean }
 */
const activeTokens = new Map();

/**
 * Register AI socket event handlers for a single connected socket.
 *
 * @param {import('socket.io').Server} io
 * @param {import('socket.io').Socket} socket
 */
function registerAIHandlers(io, socket) {

  // ── ai-suggest ─────────────────────────────────────────────────────────────
  // Payload: { requestId, content, cursorLine, language, filepath, projectType? }
  // Emits:   ai-suggestion { requestId, chunk, isFinal, error? }
  socket.on('ai-suggest', async (payload) => {
    const { requestId, content, cursorLine, language, filepath, projectType } = payload ?? {};

    if (!requestId || !content) {
      socket.emit('ai-suggestion', { requestId, chunk: '', isFinal: true, error: 'Missing required fields' });
      return;
    }

    // Cancel any previous in-flight request from this socket
    const existing = activeTokens.get(socket.id);
    if (existing) existing.cancelled = true;

    const cancelToken = { cancelled: false };
    activeTokens.set(socket.id, cancelToken);

    log.debug(`ai-suggest  socket=${socket.id}  req=${requestId}  file=${filepath}`);

    try {
      for await (const chunk of streamCompletion({
        content,
        cursorLine: Number(cursorLine) || 1,
        language: language || 'plaintext',
        filepath: filepath || 'unknown',
        projectType,
        cancelToken,
      })) {
        if (cancelToken.cancelled) break;
        socket.emit('ai-suggestion', { requestId, chunk, isFinal: false });
      }

      if (!cancelToken.cancelled) {
        socket.emit('ai-suggestion', { requestId, chunk: '', isFinal: true });
      }
    } catch (err) {
      log.error(`ai-suggest error  socket=${socket.id}: ${err.message}`);
      socket.emit('ai-suggestion', { requestId, chunk: '', isFinal: true, error: err.message });
    } finally {
      if (activeTokens.get(socket.id) === cancelToken) {
        activeTokens.delete(socket.id);
      }
    }
  });

  // ── ai-explain ─────────────────────────────────────────────────────────────
  // Payload: { requestId, selection, language, filename, level? }
  // Emits:   ai-explain-result { requestId, explanation, error? }
  socket.on('ai-explain', async (payload) => {
    const { requestId, selection, language, filename, level } = payload ?? {};

    if (!requestId || !selection) {
      socket.emit('ai-explain-result', { requestId, explanation: '', error: 'Missing required fields' });
      return;
    }

    log.debug(`ai-explain  socket=${socket.id}  req=${requestId}  file=${filename}`);

    try {
      const explanation = await explainCode({
        selection,
        language: language || 'plaintext',
        filename: filename || 'unknown',
        level: level || 'brief',
      });
      socket.emit('ai-explain-result', { requestId, explanation });
    } catch (err) {
      log.error(`ai-explain error  socket=${socket.id}: ${err.message}`);
      socket.emit('ai-explain-result', { requestId, explanation: '', error: err.message });
    }
  });

  // ── ai-debug-error ─────────────────────────────────────────────────────────
  // Payload: { requestId, command, stdout, stderr, exitCode, filepath, fileContent, language, projectId?, cwd?, projectType? }
  // Emits:   ai-error-fix { requestId, chunk, isFinal, error? }
  socket.on('ai-debug-error', async (payload) => {
    const {
      requestId,
      command,
      stdout,
      stderr,
      exitCode,
      filepath,
      fileContent,
      language,
      projectId,
      cwd,
      projectType,
    } = payload ?? {};

    if (!requestId) {
      socket.emit('ai-error-fix', { requestId, chunk: '', isFinal: true, error: 'Missing requestId' });
      return;
    }

    const cancelToken = { cancelled: false };
    // Use a separate slot for debug requests so they don't cancel completion streams
    const debugKey = `${socket.id}:debug`;
    const existingDebug = activeTokens.get(debugKey);
    if (existingDebug) existingDebug.cancelled = true;
    activeTokens.set(debugKey, cancelToken);

    // Get container ID from project for live filesystem access.
    // AUTHZ — verify the caller is a member of the project's team before
    // touching the container; ai-debug-error otherwise leaks workspace listings.
    let containerId = null;
    const effectiveProjectId = projectId || socket.projectId;
    if (effectiveProjectId) {
      const ctx = await authorizeProject(socket, effectiveProjectId);
      if (!ctx) {
        socket.emit('ai-error-fix', { requestId, chunk: '', isFinal: true, error: 'Forbidden' });
        return;
      }
      if (ctx.project.container?.containerId && ctx.project.container?.status === 'running') {
        containerId = ctx.project.container.containerId;
      }
    }

    // Use cwd from payload, socket state, or default
    const effectiveCwd = cwd || socket.terminalCwd || '/workspace';

    log.debug(`ai-debug-error  socket=${socket.id}  req=${requestId}  exit=${exitCode}  project=${effectiveProjectId || 'none'}  cwd=${effectiveCwd}`);

    try {
      for await (const chunk of streamErrorAnalysis({
        command: command || '',
        stdout: stdout || '',
        stderr: stderr || '',
        exitCode: Number(exitCode) || 1,
        filepath: filepath || 'unknown',
        fileContent: fileContent || '',
        language: language || 'plaintext',
        projectId: effectiveProjectId || null,
        containerId,
        cwd: effectiveCwd,
        projectType,
        cancelToken,
      })) {
        if (cancelToken.cancelled) break;
        socket.emit('ai-error-fix', { requestId, chunk, isFinal: false });
      }

      if (!cancelToken.cancelled) {
        socket.emit('ai-error-fix', { requestId, chunk: '', isFinal: true });
      }
    } catch (err) {
      log.error(`ai-debug-error error  socket=${socket.id}: ${err.message}`);
      socket.emit('ai-error-fix', { requestId, chunk: '', isFinal: true, error: err.message });
    } finally {
      if (activeTokens.get(debugKey) === cancelToken) {
        activeTokens.delete(debugKey);
      }
    }
  });

  // ── Cleanup on disconnect ──────────────────────────────────────────────────
  socket.on('disconnect', () => {
    const token = activeTokens.get(socket.id);
    if (token) { token.cancelled = true; activeTokens.delete(socket.id); }
    const debugToken = activeTokens.get(`${socket.id}:debug`);
    if (debugToken) { debugToken.cancelled = true; activeTokens.delete(`${socket.id}:debug`); }
  });
}

module.exports = { registerAIHandlers };
