/**
 * AI Modules — public surface
 *
 * Barrel export for the ai-modules feature set.
 * Import from here rather than diving into subdirectories.
 *
 * Usage in app.ts:
 *   import { aiRoutes } from './ai-modules';
 *   await app.register(aiRoutes, { prefix: '/api/ai' });
 *
 * Usage in sockets/index.ts:
 *   import { registerAIHandlers } from '../ai-modules';
 *   registerAIHandlers(io, socket);
 */

export { default as aiRoutes } from './routes/ai.routes';
export { registerAIHandlers } from './sockets/ai-socket-handler';
