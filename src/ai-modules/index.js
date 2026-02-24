/**
 * AI Modules — public surface
 *
 * Barrel export for the ai-modules feature set.
 * Import from here rather than diving into subdirectories.
 *
 * Usage in server.js:
 *   const { aiRoutes } = require('./ai-modules');
 *   app.use('/api/ai', aiRoutes);
 *
 * Usage in sockets/index.js:
 *   const { registerAIHandlers } = require('../ai-modules');
 *   registerAIHandlers(io, socket);
 */

const aiRoutes = require('./routes/ai.routes');
const { registerAIHandlers } = require('./sockets/ai-socket-handler');

module.exports = { aiRoutes, registerAIHandlers };
