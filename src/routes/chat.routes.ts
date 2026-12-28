/**
 * Team chat REST API — history and moderation. Sending is socket-only
 * (`chat-send`, see sockets/chatHandlers.ts).
 */
import { Type } from '@sinclair/typebox';
import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { authenticate, verifyProjectAccess } from '../plugins/auth';
import { deleteChatMessage, getChatHistory, parseChatCursor } from '../services/chatService';
import { errorMessage } from '../utils/errors';
import { createLogger } from '../utils/logger';

const log = createLogger('Chat');

const ProjectParams = Type.Object({ projectId: Type.String() });
const MessageParams = Type.Object({ projectId: Type.String(), messageId: Type.String() });
const HistoryQuery = Type.Object({
  before: Type.Optional(Type.String({ description: 'ISO 8601 createdAt cursor (createdAt of the oldest message already loaded): only older messages are returned' })),
  limit: Type.Optional(Type.Integer({ description: '1-100 (clamped), default 50; a page can exceed it to keep messages created in the same millisecond together' })),
});

const chatRoutes: FastifyPluginAsyncTypebox = async (app) => {
  app.addHook('onRequest', authenticate);

  /** GET /api/chat/:projectId/messages — one page of history, oldest -> newest. */
  app.get(
    '/:projectId/messages',
    {
      onRequest: verifyProjectAccess,
      schema: {
        tags: ['chat'],
        summary: 'Get a page of project chat messages',
        params: ProjectParams,
        querystring: HistoryQuery,
      },
    },
    async (request, reply) => {
      try {
        const before = parseChatCursor(request.query.before);
        if (before === null) {
          return reply.code(400).send({ error: 'Invalid before cursor', code: 'VALIDATION_ERROR' });
        }
        return await getChatHistory(request.project.projectId, before, request.query.limit);
      } catch (error) {
        log.error(`Chat history error: ${errorMessage(error)}`);
        return reply.code(500).send({ error: 'Failed to load messages' });
      }
    },
  );

  /** DELETE /api/chat/:projectId/messages/:messageId — author, or team owner/admin. */
  app.delete(
    '/:projectId/messages/:messageId',
    {
      onRequest: verifyProjectAccess,
      schema: {
        tags: ['chat'],
        summary: 'Delete a chat message (author or team admin/owner)',
        params: MessageParams,
      },
    },
    async (request, reply) => {
      try {
        const { project, team } = request;
        const { messageId } = request.params;

        const result = await deleteChatMessage(project.projectId, messageId, team, request.user.userId);
        if (result === 'not-found') return reply.code(404).send({ error: 'Message not found' });
        if (result === 'forbidden') {
          return reply.code(403).send({ error: 'Only the author or a team admin can delete this message' });
        }

        // Same room name join-project uses (sockets/sessionHandlers.ts).
        request.server.io.to(`${project.teamId}-${project.projectId}`).emit('chat-message-deleted', { messageId });
        return { message: 'Message deleted' };
      } catch (error) {
        log.error(`Chat delete error: ${errorMessage(error)}`);
        return reply.code(500).send({ error: 'Failed to delete message' });
      }
    },
  );
};

export default chatRoutes;
