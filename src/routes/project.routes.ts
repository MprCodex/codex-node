import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import { Type } from '@sinclair/typebox';
import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { v4 as uuidv4 } from 'uuid';
import { Models } from '../models';
import { authenticate, isTeamAdmin, verifyProjectAccess } from '../plugins/auth';
import containerService from '../services/containerService';
import fileService from '../services/fileService';
import containerConfig from '../config/containerConfig';
import DockerUtils from '../utils/docker';
import { errorMessage } from '../utils/errors';
import { projectLogger as log } from '../utils/logger';
import type { ProjectDoc } from '../types/models';

const ProjectParams = Type.Object({ projectId: Type.String() });

/** Handler-level validation failure, same shape as the central handler's schema failures. */
const fieldError = (path: string, msg: string) => ({
  error: msg,
  code: 'VALIDATION_ERROR',
  errors: [{ type: 'field', msg, path, location: 'body' }],
});

const CreateProjectBody = Type.Object({
  name: Type.String(), // length is checked after trim, in the handler
  teamId: Type.String({ minLength: 1 }),
  // Untyped on purpose: ajv would coerce null/numbers to strings; the original
  // rejected non-strings. Checked in the handler.
  type: Type.Optional(Type.Unknown()),
});

const UpdateProjectBody = Type.Object({
  name: Type.Optional(Type.String()), // 1-100 chars after trim, checked in the handler
  // AUDIT-024: status was an unconstrained string. Restrict to the actual
  // states the system uses; arbitrary values broke downstream UI checks.
  status: Type.Optional(
    Type.Union([
      Type.Literal('running'),
      Type.Literal('paused'),
      Type.Literal('stopped'),
      Type.Literal('creating'),
      Type.Literal('error'),
    ]),
  ),
  // Cap notes length to a sane bound (50 KB). Markdown is rendered via MDX
  // on the frontend; oversized payloads are pure DoS surface.
  // Untyped so ajv does not coerce null/numbers (null -> '' would wipe notes);
  // string + length are checked in the handler.
  notes: Type.Optional(Type.Unknown()),
});

/** Dependency / build output directories left out of a project download. */
const DOWNLOAD_EXCLUDES = ['node_modules', '.next', '.git', '__pycache__', 'venv', '.venv', 'dist', 'build', 'target'];

const ExecBody = Type.Object({
  command: Type.String({ minLength: 1 }),
});

/** Per-project aggregate of the `sessions` collection. */
interface ProjectSessionStats {
  _id: string;
  activeSessionCount: number;
  activeUserIds: string[];
}

const projectRoutes: FastifyPluginAsyncTypebox = async (app) => {
  // All routes require authentication
  app.addHook('onRequest', authenticate);

  /**
   * POST /api/projects
   * Create a new project under a team with container assignment
   */
  app.post(
    '/',
    { schema: { tags: ['projects'], summary: 'Create a project under a team', body: CreateProjectBody } },
    async (request, reply) => {
      try {
        const name = request.body.name.trim();
        const { teamId, type } = request.body;
        const { userId } = request.user;

        if (name.length < 1) {
          return reply.code(400).send(fieldError('name', 'Project name is required'));
        }
        if (type !== undefined && typeof type !== 'string') {
          return reply.code(400).send(fieldError('type', 'Invalid value'));
        }
        if (type && !containerConfig.isSupported(type)) {
          return reply
            .code(400)
            .send(
              fieldError(
                'type',
                `Unsupported project type: ${type}. Supported types: ${containerConfig.supportedTypes.join(', ')}`,
              ),
            );
        }

        // Verify team exists and user is a member
        const team = await Models.teams().findOne({ teamId });
        if (!team) return reply.code(404).send({ error: 'Team not found' });

        // Use String() for type-safe comparison
        const userIdStr = String(userId);
        const isMember = team.members.some((m) => String(m.userId) === userIdStr);
        if (!isMember) return reply.code(403).send({ error: 'Not a team member' });

        const projectId = uuidv4();
        const projectType = type || 'nodejs';
        const containerType = containerConfig.getContainerType(projectType);

        // Create project in DB (without container initially)
        const project: ProjectDoc = {
          projectId,
          name,
          type: projectType,
          teamId,
          createdBy: userId,
          createdAt: new Date(),
          lastAccessed: new Date(),
          container: {
            containerId: null,
            containerName: null,
            imageName: null,
            status: 'creating',
            assignedAt: null,
            lastUsed: null,
            hostPort: null,
            internalPort: null,
            error: null,
          },
          metadata: {
            entryCommand: null,
            installedPackages: [],
            envVars: {},
            dependencies: {},
          },
        };

        await Models.projects().insertOne(project);

        // Add to team.projects
        await Models.teams().updateOne({ teamId }, { $push: { projects: projectId } });

        // Assign container from pool (async - don't block response)
        let containerDetails: Awaited<ReturnType<typeof containerService.assignContainer>> | null = null;
        try {
          containerDetails = await containerService.assignContainer(projectId, projectType, teamId);
          project.container = {
            containerId: containerDetails.containerId,
            containerName: containerDetails.containerName,
            imageName: containerConfig.getImage(containerType),
            status: 'running',
            assignedAt: new Date(),
            lastUsed: new Date(),
            hostPort: containerDetails.hostPort,
            internalPort: containerDetails.internalPort,
            error: null,
          };
        } catch (containerError) {
          const message = errorMessage(containerError);
          log.error(`Container assignment failed: ${message}`);
          project.container = { ...project.container, status: 'error', error: message };

          // Update project with error status
          await Models.projects().updateOne(
            { projectId },
            { $set: { 'container.status': 'error', 'container.error': message } },
          );
        }

        return reply.code(201).send({
          message: 'Project created',
          project,
          container: containerDetails,
        });
      } catch (error) {
        log.error(`Create project error: ${errorMessage(error)}`);
        return reply.code(500).send({ error: 'Failed to create project' });
      }
    },
  );

  /**
   * GET /api/projects
   * List projects accessible to current user
   */
  app.get(
    '/',
    { schema: { tags: ['projects'], summary: 'List projects accessible to the current user' } },
    async (request, reply) => {
      try {
        const { userId } = request.user;

        const teams = await Models.teams().find({ 'members.userId': userId }).toArray();
        const teamIds = teams.map((t) => t.teamId);

        const projects = await Models.projects().find({ teamId: { $in: teamIds } }).toArray();

        const projectIds = projects.map((project) => project.projectId);
        const sessionsByProject =
          projectIds.length > 0
            ? await Models.sessions()
                .aggregate<ProjectSessionStats>([
                  { $match: { projectId: { $in: projectIds } } },
                  {
                    $group: {
                      _id: '$projectId',
                      activeSessionCount: { $sum: 1 },
                      activeUserIds: { $addToSet: '$userId' },
                    },
                  },
                ])
                .toArray()
            : [];

        const sessionsMap = new Map(sessionsByProject.map((entry) => [entry._id, entry]));

        const projectsWithActivity = await Promise.all(
          projects.map(async (project) => {
            const sessionStats = sessionsMap.get(project.projectId);
            const activeUserIds = Array.isArray(sessionStats?.activeUserIds) ? sessionStats.activeUserIds : [];

            const activeTeammateCount = activeUserIds.filter((id) => String(id) !== String(userId)).length;

            // Resolve runtime status from Docker to avoid stale DB/UI state.
            let runtimeStatus = project.container?.status || 'not-assigned';
            const containerId = project.container?.containerId;

            if (containerId) {
              const dockerStatus = await DockerUtils.getContainerStatus(containerId);

              if (dockerStatus === 'running' || dockerStatus === 'paused') {
                runtimeStatus = dockerStatus;
              } else if (dockerStatus === 'exited' || dockerStatus === 'dead' || dockerStatus === 'created') {
                runtimeStatus = 'stopped';
              } else if (!dockerStatus) {
                runtimeStatus = 'stopped';
              }
            }

            const canForceStop = runtimeStatus === 'running' && activeTeammateCount === 0;

            return {
              ...project,
              container: {
                ...project.container,
                status: runtimeStatus,
              },
              activeSessionCount: sessionStats?.activeSessionCount || 0,
              activeTeammateCount,
              canForceStop,
            };
          }),
        );

        return { projects: projectsWithActivity };
      } catch (error) {
        log.error(`List projects error: ${errorMessage(error)}`);
        return reply.code(500).send({ error: 'Failed to list projects' });
      }
    },
  );

  /**
   * GET /api/projects/:projectId
   * Get project details (requires project access)
   */
  app.get(
    '/:projectId',
    {
      onRequest: verifyProjectAccess,
      schema: { tags: ['projects'], summary: 'Get project details', params: ProjectParams },
    },
    async (request, reply) => {
      try {
        return { project: request.project };
      } catch (error) {
        log.error(`Get project error: ${errorMessage(error)}`);
        return reply.code(500).send({ error: 'Failed to get project' });
      }
    },
  );

  /**
   * PATCH /api/projects/:projectId
   * Update project (requires project access)
   */
  app.patch(
    '/:projectId',
    {
      onRequest: verifyProjectAccess,
      schema: {
        tags: ['projects'],
        summary: 'Update project name, status or notes',
        params: ProjectParams,
        body: UpdateProjectBody,
      },
    },
    async (request, reply) => {
      try {
        const { projectId } = request.params;
        const updateFields: Partial<Pick<ProjectDoc, 'name' | 'status' | 'notes'>> = {};
        const { status, notes } = request.body;
        const name = request.body.name?.trim();

        if (name !== undefined && (name.length < 1 || name.length > 100)) {
          return reply.code(400).send(fieldError('name', 'Project name must be 1-100 characters'));
        }
        if (notes !== undefined && typeof notes !== 'string') {
          return reply.code(400).send(fieldError('notes', 'Invalid value'));
        }
        // Code-point length, like the original isLength (cheap .length check first).
        if (notes !== undefined && notes.length > 50_000 && [...notes].length > 50_000) {
          return reply.code(400).send(fieldError('notes', 'Notes must be at most 50000 characters'));
        }

        if (name) updateFields.name = name;
        if (status) updateFields.status = status;
        if (notes !== undefined) updateFields.notes = notes;

        if (Object.keys(updateFields).length === 0) {
          return reply.code(400).send({ error: 'No updatable fields provided' });
        }

        await Models.projects().updateOne({ projectId }, { $set: updateFields });
        const updated = await Models.projects().findOne({ projectId });

        return { message: 'Project updated', project: updated };
      } catch (error) {
        log.error(`Update project error: ${errorMessage(error)}`);
        return reply.code(500).send({ error: 'Failed to update project' });
      }
    },
  );

  /**
   * DELETE /api/projects/:projectId
   * Delete a project (requires team admin/owner)
   * Removes: container, project files on disk, MongoDB documents
   */
  app.delete(
    '/:projectId',
    {
      onRequest: verifyProjectAccess,
      schema: { tags: ['projects'], summary: 'Delete a project (team admin/owner)', params: ProjectParams },
    },
    async (request, reply) => {
      try {
        const { project, team } = request;
        const { userId } = request.user;

        const member = team.members.find((m) => String(m.userId) === String(userId));
        if (!member || !['owner', 'admin'].includes(member.role)) {
          return reply.code(403).send({ error: 'Admin access required to delete project' });
        }

        // 1. Remove container completely (not just release to pool)
        try {
          await containerService.releaseContainer(project.projectId, false);
        } catch (containerError) {
          log.error(`Error removing container: ${errorMessage(containerError)}`);
          // Continue with deletion even if container removal fails
        }

        // 2. Delete project files from disk
        try {
          const projectPath = containerService.getProjectPath(project.projectId, project.teamId);
          await fs.rm(projectPath, { recursive: true, force: true });
          log.info(`Deleted project files at ${projectPath}`);
        } catch (fsError) {
          log.error(`Error deleting project files: ${errorMessage(fsError)}`);
          // Continue even if file deletion fails
        }

        // 3. Delete project-related data from MongoDB
        try {
          // Delete file records
          await Models.getDB().collection('files').deleteMany({ projectId: project.projectId });
          // Delete project files indexed by fileService
          await Models.projectFiles().deleteMany({ projectId: project.projectId });
          // Delete command history
          await Models.getDB().collection('commandHistory').deleteMany({ projectId: project.projectId });
          // Delete container events
          await Models.getDB().collection('containerEvents').deleteMany({ projectId: project.projectId });
          // Delete resource stats
          await Models.getDB().collection('resourceStats').deleteMany({ projectId: project.projectId });
          // AUDIT-025: also wipe fileLocks and sessions referencing the project,
          // otherwise these orphan rows linger until their TTL (1h / 24h) and
          // confuse the idle-check job.
          await Models.fileLocks().deleteMany({ projectId: project.projectId });
          await Models.sessions().deleteMany({ projectId: project.projectId });
          await Models.chatMessages().deleteMany({ projectId: project.projectId });
        } catch (cleanupError) {
          log.error(`Error cleaning up project data: ${errorMessage(cleanupError)}`);
        }

        // 4. Delete the project document and remove from team
        await Models.projects().deleteOne({ projectId: project.projectId });
        await Models.teams().updateOne({ teamId: team.teamId }, { $pull: { projects: project.projectId } });

        log.info(`Project ${project.projectId} fully deleted by user ${userId}`);
        return { message: 'Project deleted' };
      } catch (error) {
        log.error(`Delete project error: ${errorMessage(error)}`);
        return reply.code(500).send({ error: 'Failed to delete project' });
      }
    },
  );

  // ============================================
  // CONTAINER MANAGEMENT ENDPOINTS
  // ============================================

  /**
   * GET /api/projects/:projectId/container
   * Get container info for a project
   */
  app.get(
    '/:projectId/container',
    {
      onRequest: verifyProjectAccess,
      schema: { tags: ['projects'], summary: 'Get container info for a project', params: ProjectParams },
    },
    async (request, reply) => {
      try {
        const { project } = request;

        // Get container details
        const container = await containerService.getProjectContainer(project.projectId);

        if (!container) {
          return reply.code(404).send({
            error: 'No container assigned to this project',
            containerStatus: project.container?.status || 'not-assigned',
          });
        }

        return { container };
      } catch (error) {
        log.error(`Get container error: ${errorMessage(error)}`);
        return reply.code(500).send({ error: 'Failed to get container info' });
      }
    },
  );

  /**
   * POST /api/projects/:projectId/container/start
   * Start project container
   */
  app.post(
    '/:projectId/container/start',
    {
      onRequest: verifyProjectAccess,
      schema: { tags: ['projects'], summary: 'Start (or assign) the project container', params: ProjectParams },
    },
    async (request, reply) => {
      try {
        const { project } = request;

        // Check if container exists
        const existingContainer = await containerService.getProjectContainer(project.projectId);

        if (!existingContainer) {
          // Assign a new container
          const containerDetails = await containerService.assignContainer(
            project.projectId,
            project.type,
            project.teamId,
          );

          return {
            message: 'Container assigned and started',
            container: containerDetails,
          };
        }

        // Start existing container
        const container = await containerService.startContainer(project.projectId);

        return {
          message: 'Container started',
          container,
        };
      } catch (error) {
        log.error(`Start container error: ${errorMessage(error)}`);
        return reply.code(500).send({ error: 'Failed to start container' });
      }
    },
  );

  /**
   * POST /api/projects/:projectId/container/stop
   * Stop/pause project container
   */
  app.post(
    '/:projectId/container/stop',
    {
      onRequest: verifyProjectAccess,
      schema: { tags: ['projects'], summary: 'Pause or stop the project container', params: ProjectParams },
    },
    async (request, reply) => {
      try {
        const { project } = request;
        const { userId } = request.user;
        // No body schema on purpose: the original accepted any value and only
        // a strict `false` means hard-stop (coercion would change that).
        const { pause = true } = (request.body ?? {}) as { pause?: boolean };

        // Hard-stop is denied if any teammate (excluding requester) is currently active.
        if (pause === false) {
          const activeTeammateCount = await Models.sessions().countDocuments({
            projectId: project.projectId,
            userId: { $ne: userId },
          });

          if (activeTeammateCount > 0) {
            return reply.code(409).send({
              error: 'Cannot stop container while teammates are active in this project',
            });
          }
        }

        await containerService.stopContainer(project.projectId, pause);

        return {
          message: pause ? 'Container paused' : 'Container stopped',
          status: pause ? 'paused' : 'stopped',
        };
      } catch (error) {
        log.error(`Stop container error: ${errorMessage(error)}`);
        return reply.code(500).send({ error: 'Failed to stop container' });
      }
    },
  );

  /**
   * POST /api/projects/:projectId/container/exec
   * Execute command in project container
   */
  app.post(
    '/:projectId/container/exec',
    {
      onRequest: verifyProjectAccess,
      schema: {
        tags: ['projects'],
        summary: 'Execute a command in the project container',
        params: ProjectParams,
        body: ExecBody,
      },
    },
    async (request, reply) => {
      try {
        const { project } = request;
        const { command } = request.body;

        const result = await containerService.execInContainer(project.projectId, command);

        return {
          code: result.code,
          stdout: result.stdout,
          stderr: result.stderr,
        };
      } catch (error) {
        log.error(`Exec command error: ${errorMessage(error)}`);
        return reply.code(500).send({ error: 'Failed to execute command' });
      }
    },
  );

  /**
   * POST /api/projects/:projectId/container/sync
   * Sync files between container and host
   */
  app.post(
    '/:projectId/container/sync',
    {
      onRequest: verifyProjectAccess,
      schema: { tags: ['projects'], summary: 'Sync files between container and host', params: ProjectParams },
    },
    async (request, reply) => {
      try {
        const { project } = request;
        const { direction = 'from-container' } = (request.body ?? {}) as { direction?: unknown };

        if (direction === 'from-container') {
          await containerService.syncProjectFiles(project.projectId);
        } else if (direction === 'to-container') {
          await containerService.pushProjectFiles(project.projectId);
        } else {
          return reply
            .code(400)
            .send({ error: 'Invalid direction. Use "from-container" or "to-container"' });
        }

        return { message: `Files synced ${direction}` };
      } catch (error) {
        log.error(`Sync files error: ${errorMessage(error)}`);
        return reply.code(500).send({ error: 'Failed to sync files' });
      }
    },
  );

  /**
   * POST /api/projects/:projectId/container/reassign
   * Reassign a new container to the project (force new container)
   */
  app.post(
    '/:projectId/container/reassign',
    {
      onRequest: verifyProjectAccess,
      schema: { tags: ['projects'], summary: 'Force a new container for the project (team admin/owner)', params: ProjectParams },
    },
    async (request, reply) => {
      try {
        const { project, team } = request;
        const { userId } = request.user;

        // Only admin/owner can reassign containers
        if (!isTeamAdmin(team, userId)) {
          return reply.code(403).send({ error: 'Admin access required to reassign container' });
        }

        // Release existing container
        try {
          await containerService.releaseContainer(project.projectId, true);
        } catch (releaseError) {
          log.warn(`Error releasing old container: ${errorMessage(releaseError)}`);
        }

        // Assign new container
        const containerDetails = await containerService.assignContainer(
          project.projectId,
          project.type,
          project.teamId,
        );

        return {
          message: 'Container reassigned',
          container: containerDetails,
        };
      } catch (error) {
        log.error(`Reassign container error: ${errorMessage(error)}`);
        return reply.code(500).send({ error: 'Failed to reassign container' });
      }
    },
  );

  /**
   * GET /api/projects/:projectId/download
   * Stream the project directory as a gzip tarball
   */
  app.get(
    '/:projectId/download',
    {
      onRequest: verifyProjectAccess,
      schema: { tags: ['projects'], summary: 'Download project files as a .tar.gz', params: ProjectParams },
    },
    async (request, reply) => {
      try {
        const { project } = request;
        const dir = fileService.getProjectDir(project);

        const stats = await fs.stat(dir).catch(() => null);
        if (!stats?.isDirectory()) {
          return reply.code(404).send({ error: 'Project files not found' });
        }

        // ponytail: no size cap — the archive is streamed, never buffered, but a huge
        // project still costs CPU and bandwidth. Add a du-based limit if projects get large.
        // Flags are limited to what both GNU tar and Alpine's busybox tar accept.
        const tar = spawn('tar', ['-czf', '-', '-C', dir, ...DOWNLOAD_EXCLUDES.map((name) => `--exclude=${name}`), '.'], {
          stdio: ['ignore', 'pipe', 'pipe'],
        });

        let stderr = '';
        tar.stderr.on('data', (chunk: Buffer) => {
          if (stderr.length < 2000) stderr += chunk.toString();
        });
        // Headers are already out by the time tar can fail, so the only honest
        // signal left is a broken transfer: destroy the stream.
        tar.on('error', (error) => {
          log.error(`Download: failed to run tar for ${project.projectId}: ${error.message}`);
          tar.stdout.destroy(error);
        });
        tar.on('exit', (code, signal) => {
          if (code === 0 || signal) return; // signal = killed below after a client disconnect
          // 1 = non-fatal warning (a file changed or vanished while being read, which
          // collaborators' saves make routine); the archive is still complete.
          if (code === 1) {
            log.warn(`Download: tar warnings for ${project.projectId}: ${stderr.trim()}`);
            return;
          }
          log.error(`Download: tar exited with code ${code} for ${project.projectId}: ${stderr.trim()}`);
          tar.stdout.destroy(new Error(`tar exited with code ${code}`));
        });
        // 'close' on the response (finished or client gone); request.raw 'close'
        // fires as soon as the body-less GET is read, which would kill tar at once.
        reply.raw.on('close', () => {
          if (tar.exitCode === null) tar.kill();
        });

        const filename = project.name.replace(/[^A-Za-z0-9._-]/g, '_') || 'project';
        return reply
          .header('Content-Type', 'application/gzip')
          .header('Content-Disposition', `attachment; filename="${filename}.tar.gz"`)
          .send(tar.stdout);
      } catch (error) {
        log.error(`Download project error: ${errorMessage(error)}`);
        return reply.code(500).send({ error: 'Failed to download project' });
      }
    },
  );
};

export default projectRoutes;
