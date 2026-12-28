/**
 * Container Management Routes (Admin)
 * Endpoints for managing the container pool and system-wide container operations
 */
import { Type } from '@sinclair/typebox';
import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import type { Filter } from 'mongodb';
import containerConfig from '../config/containerConfig';
import { Models } from '../models';
import { authenticate, requireAdmin } from '../plugins/auth';
import DockerUtils from '../utils/docker';
import { errorMessage } from '../utils/errors';
import { createLogger } from '../utils/logger';
import type { ContainerMappingDoc } from '../types/models';

const log = createLogger('ContainerAPI');

const ContainerParams = Type.Object({ containerId: Type.String() });
const ProjectParams = Type.Object({ projectId: Type.String() });
const MappingsQuery = Type.Object({
  status: Type.Optional(Type.String()),
  type: Type.Optional(Type.String()),
  teamId: Type.Optional(Type.String()),
});

const containerRoutes: FastifyPluginAsyncTypebox = async (app) => {
  // All routes require authentication
  app.addHook('onRequest', authenticate);

  // Admin check, applied to all routes.
  // Requires request.user.role === 'admin'. Set the role directly in MongoDB
  // (`db.users.updateOne({userId:'…'}, {$set:{role:'admin'}})`) — there is
  // intentionally no API for self-promotion. Replaces the previous
  // dev-allows-everyone / prod-locks-everyone-out logic (audit AUDIT-012).
  app.addHook('onRequest', requireAdmin);

  // ============================================
  // INDIVIDUAL CONTAINER ENDPOINTS
  // ============================================

  /** GET /api/containers/:containerId/stats — container metrics and stats. */
  app.get(
    '/:containerId/stats',
    { schema: { tags: ['containers'], summary: 'Get container metrics and stats', params: ContainerParams } },
    async (request, reply) => {
      try {
        const { containerId } = request.params;

        const metrics = await DockerUtils.getContainerMetrics(containerId);
        const health = await DockerUtils.checkContainerHealth(containerId);
        const ports = await DockerUtils.getContainerPorts(containerId);

        return {
          containerId,
          metrics,
          health,
          ports,
        };
      } catch (error) {
        log.error(`Get container stats error: ${errorMessage(error)}`);
        return reply.code(500).send({ error: 'Failed to get container stats' });
      }
    },
  );

  /** POST /api/containers/:containerId/recycle — force recycle a container. */
  app.post(
    '/:containerId/recycle',
    { schema: { tags: ['containers'], summary: 'Force recycle a container', params: ContainerParams } },
    async (request, reply) => {
      try {
        const { containerId } = request.params;

        await DockerUtils.recycleContainer(containerId);

        return { message: 'Container recycled', containerId };
      } catch (error) {
        log.error(`Recycle container error: ${errorMessage(error)}`);
        return reply.code(500).send({ error: 'Failed to recycle container' });
      }
    },
  );

  /** DELETE /api/containers/:containerId — force remove a container. */
  app.delete(
    '/:containerId',
    { schema: { tags: ['containers'], summary: 'Force remove a container', params: ContainerParams } },
    async (request, reply) => {
      try {
        const { containerId } = request.params;

        // Remove from mappings if assigned
        await Models.containerMappings().deleteOne({ containerId });

        // Force remove the container
        await DockerUtils.removeContainer(containerId, true);

        return { message: 'Container removed', containerId };
      } catch (error) {
        log.error(`Remove container error: ${errorMessage(error)}`);
        return reply.code(500).send({ error: 'Failed to remove container' });
      }
    },
  );

  // ============================================
  // MAPPINGS ENDPOINTS
  // ============================================

  /** GET /api/containers/mappings — view all container mappings. */
  app.get(
    '/mappings',
    { schema: { tags: ['containers'], summary: 'View all container mappings', querystring: MappingsQuery } },
    async (request, reply) => {
      try {
        const { status, type, teamId } = request.query;
        const query: Filter<ContainerMappingDoc> = {};

        if (status) query.status = status;
        if (type) query.type = type;
        if (teamId) query.teamId = teamId;

        const mappings = await Models.containerMappings().find(query).toArray();

        // Enrich with current Docker status
        const enrichedMappings = await Promise.all(
          mappings.map(async (mapping) => {
            const dockerStatus = await DockerUtils.getContainerStatus(mapping.containerId);
            return {
              ...mapping,
              dockerStatus,
            };
          }),
        );

        return {
          count: enrichedMappings.length,
          mappings: enrichedMappings,
        };
      } catch (error) {
        log.error(`Get mappings error: ${errorMessage(error)}`);
        return reply.code(500).send({ error: 'Failed to get mappings' });
      }
    },
  );

  /** GET /api/containers/mappings/:projectId — mapping for a specific project. */
  app.get(
    '/mappings/:projectId',
    { schema: { tags: ['containers'], summary: 'Get the container mapping of a project', params: ProjectParams } },
    async (request, reply) => {
      try {
        const { projectId } = request.params;

        const mapping = await Models.containerMappings().findOne({ projectId });

        if (!mapping) {
          return reply.code(404).send({ error: 'No mapping found for project' });
        }

        const dockerStatus = await DockerUtils.getContainerStatus(mapping.containerId);
        const health = await DockerUtils.checkContainerHealth(mapping.containerId);

        return {
          mapping: {
            ...mapping,
            dockerStatus,
            health,
          },
        };
      } catch (error) {
        log.error(`Get mapping error: ${errorMessage(error)}`);
        return reply.code(500).send({ error: 'Failed to get mapping' });
      }
    },
  );

  // ============================================
  // SYSTEM HEALTH ENDPOINTS
  // ============================================

  /** GET /api/containers/health — overall container system health check. */
  app.get(
    '/health',
    { schema: { tags: ['containers'], summary: 'Container system health check' } },
    async (_request, reply) => {
      try {
        const dockerAvailable = await DockerUtils.isDockerAvailable();
        const activeMappings = await Models.containerMappings().countDocuments({ status: 'active' });

        const health = {
          docker: dockerAvailable ? 'healthy' : 'unavailable',
          activeContainers: activeMappings,
          timestamp: new Date(),
        };

        const statusCode = dockerAvailable ? 200 : 503;
        return reply.code(statusCode).send(health);
      } catch (error) {
        log.error(`Health check error: ${errorMessage(error)}`);
        return reply.code(500).send({
          docker: 'unknown',
          error: errorMessage(error),
        });
      }
    },
  );

  /** GET /api/containers/config — current container configuration. */
  app.get(
    '/config',
    { schema: { tags: ['containers'], summary: 'Get current container configuration' } },
    async (_request, reply) => {
      try {
        return {
          poolSizes: containerConfig.poolSize,
          images: containerConfig.images,
          supportedTypes: containerConfig.supportedTypes,
          typeAliases: containerConfig.typeAliases,
          lifecycle: containerConfig.lifecycle,
          resourceLimits: containerConfig.resourceLimits,
          portAllocation: containerConfig.portAllocation,
        };
      } catch (error) {
        log.error(`Get config error: ${errorMessage(error)}`);
        return reply.code(500).send({ error: 'Failed to get config' });
      }
    },
  );
};

export default containerRoutes;
