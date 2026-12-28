/**
 * On-Demand Container Service
 * Creates containers only when projects need them, with persistent mapping
 *
 * Key behaviors:
 * 1. No pre-created containers - containers created on demand
 * 2. Container-to-project mapping stored in MongoDB
 * 3. Same container reused for same project across sessions
 * 4. Containers paused when idle, resumed when needed
 */

import path from 'node:path';
import { promises as fs } from 'node:fs';
import type { Filter, WithId } from 'mongodb';
import DockerUtils from '../utils/docker';
import containerConfig from '../config/containerConfig';
import portManager from '../utils/portManager';
import { Models } from '../models';
import { resolveProjectsBasePath } from '../utils/projectPath';
import { containerLogger as log } from '../utils/logger';
import { errorMessage } from '../utils/errors';
import type { ContainerMappingDoc, ProjectDoc } from '../types/models';

/** `error.message || ''` as the JS read it: structural, so non-Error throwables with a message still match. */
const thrownMessage = (error: unknown): string =>
  typeof error === 'object' && error !== null && 'message' in error && typeof error.message === 'string'
    ? error.message
    : '';

/**
 * What the service needs to know about a container: either a stored
 * containerMappings document or one reconstructed from `project.container`.
 */
export interface ContainerRef {
  containerId: string;
  containerName?: string | null;
  type: string;
  projectId: string | null;
  teamId: string | null;
  hostPort?: number | null;
  internalPorts?: Array<number | null | undefined>;
  status?: string;
  assignedAt?: Date | null;
  lastActivity?: Date;
}

/** Container details handed to routes/sockets. */
export interface ContainerDetails {
  containerId: string;
  containerName?: string | null;
  type: string;
  /** Absent on a freshly created container (createNewContainer). */
  projectId?: string | null;
  teamId?: string | null;
  hostPort?: number | null;
  internalPort?: number | null;
  status: string;
  assignedAt?: Date | null;
  lastActivity?: Date;
}

export interface ContainerExecResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

export class OnDemandContainerService {
  isInitialized = false;

  /**
   * Initialize - just ensure images are available (no running containers)
   */
  async initialize(): Promise<void> {
    if (this.isInitialized) return;

    log.info('Initializing on-demand container service...');

    try {
      // Check Docker availability
      const dockerAvailable = await DockerUtils.isDockerAvailable();
      if (!dockerAvailable) {
        throw new Error('Docker is not available. Please ensure Docker is running.');
      }

      // Ensure network exists
      await DockerUtils.ensureNetworkExists();

      // Pull/verify images (but don't start any containers)
      for (const type of containerConfig.supportedTypes) {
        const imageName = containerConfig.getImage(type);
        try {
          await DockerUtils.ensureImageExists(imageName);
          log.info(`Image ready: ${imageName}`);
        } catch {
          log.warn(`Image ${imageName} not found. Build it using: docker/images/build.sh`);
        }
      }

      this.isInitialized = true;
      log.success('On-demand container service initialized (no containers running)');
    } catch (error) {
      log.error(`Initialization failed: ${errorMessage(error)}`);
      throw error;
    }
  }

  /**
   * Get or create a container for a project
   * - If project has existing container mapping, reuse it
   * - If container is paused/stopped, resume it
   * - If no container, create a new one
   *
   * @param projectType - Project type (python, nodejs, nextjs, etc.)
   */
  async getOrCreateContainer(projectId: string, projectType: string, teamId: string): Promise<ContainerDetails> {
    // Check for existing container mapping in containerMappings collection
    const existingMapping = await Models.containerMappings().findOne({ projectId });

    if (existingMapping) {
      log.debug(`Found existing container for project ${projectId}: ${existingMapping.containerId}`);
      return this.ensureContainerRunning(existingMapping, projectId, teamId);
    }

    // Also check the project document for container info (may exist if mapping was cleaned up)
    const project = await Models.projects().findOne({ projectId });
    if (project?.container?.containerId) {
      log.debug(`Found container info in project document: ${project.container.containerId}`);

      // Reconstruct mapping from project data and try to use existing container
      const reconstructedMapping: ContainerRef = {
        containerId: project.container.containerId,
        containerName: project.container.containerName,
        type: containerConfig.getContainerType(projectType),
        projectId,
        teamId,
        hostPort: project.container.hostPort,
        internalPorts: [project.container.internalPort],
        status: project.container.status || 'unknown',
      };

      return this.ensureContainerRunning(reconstructedMapping, projectId, teamId);
    }

    // No existing container - create a new one
    log.info(`Creating new container for project ${projectId} (${projectType})`);
    return this.createNewContainer(projectId, projectType, teamId);
  }

  /**
   * Ensure an existing container is running
   * @param mapping - Container mapping from DB
   */
  async ensureContainerRunning(
    mapping: ContainerRef,
    projectId: string,
    teamId: string | null,
  ): Promise<ContainerDetails> {
    const { containerId } = mapping;

    try {
      const status: string | null = await DockerUtils.getContainerStatus(containerId);

      if (!status) {
        // Container no longer exists - recreate it
        log.warn(`Container ${containerId} no longer exists, recreating...`);
        await Models.containerMappings().deleteOne({ projectId });
        return this.createNewContainer(projectId, mapping.type, teamId);
      }

      if (status === 'running') {
        // Already running - just update activity
        await this.restoreRestartPolicy(containerId);
        await this.updateActivity(containerId);
        return this.formatContainerDetails(mapping, 'running');
      }

      if (status === 'paused') {
        // Unpause the container
        log.info(`Resuming paused container ${containerId} for project ${projectId}`);
        await this.restoreRestartPolicy(containerId);
        await DockerUtils.unpauseContainer(containerId);
        await this.updateContainerStatus(containerId, 'active');
        return this.formatContainerDetails(mapping, 'running');
      }

      if (status === 'exited' || status === 'stopped' || status === 'created') {
        // Start the stopped container
        log.info(`Starting stopped container ${containerId} for project ${projectId}`);
        await this.restoreRestartPolicy(containerId);
        await DockerUtils.startContainer(containerId);
        await this.updateContainerStatus(containerId, 'active');
        return this.formatContainerDetails(mapping, 'running');
      }

      // Unknown status - try to start anyway
      log.warn(`Container ${containerId} has unknown status: ${status}, attempting start`);
      await this.restoreRestartPolicy(containerId);
      await DockerUtils.startContainer(containerId);
      await this.updateContainerStatus(containerId, 'active');
      return this.formatContainerDetails(mapping, 'running');
    } catch (error) {
      // Handle specific error cases
      const errorMsg = thrownMessage(error);
      log.error(`Error ensuring container running: ${errorMsg}`);

      // Port conflict - the old container's port is in use by another process
      if (errorMsg.includes('port is already allocated') || errorMsg.includes('address already in use')) {
        log.warn(`Port conflict for container ${containerId}, removing and recreating with new port`);

        // Force remove the old container (it's stopped anyway and port is stuck)
        try {
          await DockerUtils.removeContainer(containerId, true); // force remove
        } catch (removeErr) {
          log.warn(`Could not remove old container: ${errorMessage(removeErr)}`);
        }

        // Clean up mapping and recreate
        await Models.containerMappings().deleteOne({ projectId });
        return this.createNewContainer(projectId, mapping.type, teamId);
      }

      // Container exists but corrupted - need to remove before recreating
      if (errorMsg.includes('Conflict') || errorMsg.includes('already in use')) {
        log.warn(`Container conflict, attempting to remove old container ${containerId}`);
        try {
          await DockerUtils.removeContainer(containerId, true);
        } catch (removeErr) {
          log.warn(`Could not remove conflicting container: ${errorMessage(removeErr)}`);
        }
      }

      // Clean up mapping and create new container
      await Models.containerMappings().deleteOne({ projectId });
      return this.createNewContainer(projectId, mapping.type, teamId);
    }
  }

  /**
   * Create a new container for a project
   */
  async createNewContainer(projectId: string, projectType: string, teamId: string | null): Promise<ContainerDetails> {
    const containerType = containerConfig.getContainerType(projectType);
    const imageName = containerConfig.getImage(containerType);

    // Fetch project to get its name
    const project = await Models.projects().findOne({ projectId });
    if (!project) {
      throw new Error(`Project ${projectId} not found`);
    }

    // Sanitize project name for Docker (only alphanumeric, dash, underscore, period)
    const sanitizedName = project.name
      .toLowerCase()
      .replace(/[^a-z0-9._-]/gi, '-')
      .replace(/-+/g, '-')
      .replace(/^[-._]+|[-._]+$/g, '') // Remove leading/trailing special chars
      .substring(0, 50); // Docker name limit is 63 chars, leave room for suffix

    // Generate container name using project name + projectId shard to avoid conflicts
    const idShard = projectId.replace(/[^a-z0-9]/gi, '').substring(0, 6) || 'proj';
    const containerName = `codex-${sanitizedName}-${idShard}-${containerType}`;

    // Check if a container with this name already exists in Docker (orphaned from DB)
    // This can happen if DB mapping was deleted but Docker container still exists
    try {
      const existingContainerId: string | null = await DockerUtils.getContainerIdByName(containerName);
      if (existingContainerId) {
        log.warn(`Found orphaned container ${existingContainerId} with name ${containerName}, removing...`);
        await DockerUtils.removeContainer(existingContainerId, true); // force remove
      }
    } catch (checkErr) {
      // Ignore errors - container may not exist
      log.debug(`No existing container with name ${containerName}: ${errorMessage(checkErr)}`);
    }

    // Allocate a port
    const hostPort: number = await portManager.allocatePort();

    let createdContainerId: string | null = null;
    try {
      // Get project path. A mapping without a team (teamId null) fails here,
      // exactly where path.join used to reject the non-string argument.
      if (teamId === null) {
        throw new TypeError('The "path" argument must be of type string. Received null');
      }
      const projectPath = this.getProjectPath(projectId, teamId);
      await fs.mkdir(projectPath, { recursive: true });

      // Create and start container
      const container = await DockerUtils.createPoolContainer(containerType, containerName, hostPort);
      createdContainerId = container.containerId;

      // Copy project files to container
      await DockerUtils.assignContainerToProject(container.containerId, projectPath);

      // Warmup the container
      await DockerUtils.warmupContainer(container.containerId, containerType);

      // Store mapping in database
      const mapping: ContainerMappingDoc = {
        containerId: container.containerId,
        containerName: container.containerName,
        type: containerType,
        projectId,
        teamId,
        status: 'active',
        hostPort: container.hostPort,
        internalPorts: container.internalPorts,
        createdAt: new Date(),
        assignedAt: new Date(),
        lastActivity: new Date(),
      };

      await Models.containerMappings().insertOne(mapping);

      // Update project document
      await Models.projects().updateOne(
        { projectId },
        {
          $set: {
            container: {
              containerId: container.containerId,
              containerName: container.containerName,
              imageName,
              status: 'running',
              assignedAt: new Date(),
              lastUsed: new Date(),
              hostPort: container.hostPort,
              internalPort: container.internalPorts[0],
              error: null,
            },
          },
        },
      );

      log.success(`Container ${container.containerId} created for project ${projectId} on port ${hostPort}`);

      return {
        containerId: container.containerId,
        containerName: container.containerName,
        type: containerType,
        hostPort: container.hostPort,
        internalPort: container.internalPorts[0],
        status: 'running',
      };
    } catch (error) {
      // Release port on failure
      portManager.releasePort(hostPort);

      // Clean up orphaned Docker container if it was created before the error
      if (createdContainerId) {
        try {
          await DockerUtils.removeContainer(createdContainerId, true);
          log.info(`Cleaned up orphaned container ${createdContainerId} after setup failure`);
        } catch (cleanupErr) {
          log.error(`Failed to clean up orphaned container ${createdContainerId}: ${errorMessage(cleanupErr)}`);
        }
      }

      const message = thrownMessage(error) || 'Failed to create container';
      log.error(`Failed to create container: ${message}`);

      // Surface a clear message for name conflicts
      if (message.toLowerCase().includes('conflict') || message.toLowerCase().includes('already in use')) {
        throw new Error('Container name conflict. Please rename the project and try again.');
      }

      throw new Error(message);
    }
  }

  /**
   * Stop/pause a project's container
   * @param pause - If true, pause instead of stop (false = hard stop for shutdown)
   */
  async stopContainer(projectId: string, pause = true): Promise<void> {
    log.info(`stopContainer called for project ${projectId}, pause=${pause}`);
    const mapping = await Models.containerMappings().findOne({ projectId });

    if (!mapping) {
      log.warn(`No container found for project ${projectId}`);
      return;
    }

    const status: string | null = await DockerUtils.getContainerStatus(mapping.containerId);
    log.info(`Container ${mapping.containerId} status: ${status}`);

    // Stop if running or in any active state
    if (status && status !== 'exited' && status !== 'dead' && status !== 'created') {
      // Only sync files if pausing (not during hard shutdown)
      if (pause) {
        const project = await Models.projects().findOne({ projectId });
        if (project) {
          try {
            const projectPath = this.getProjectPath(projectId, project.teamId);
            await DockerUtils.syncContainerToHost(mapping.containerId, projectPath);
          } catch (syncErr) {
            log.warn(`Sync before stop failed: ${errorMessage(syncErr)}`);
          }
        }
      }

      if (pause && status === 'running') {
        await DockerUtils.pauseContainer(mapping.containerId);
        await this.updateContainerStatus(mapping.containerId, 'paused');
        log.info(`Container ${mapping.containerId} paused for project ${projectId}`);
      } else {
        log.info(`Stopping container ${mapping.containerId}...`);
        // Explicit hard-stop should not auto-restart.
        if (!pause) {
          try {
            await DockerUtils.setRestartPolicy(mapping.containerId, 'no');
          } catch (policyError) {
            log.warn(`Could not disable restart policy for ${mapping.containerId}: ${errorMessage(policyError)}`);
          }
        }

        await DockerUtils.stopContainer(mapping.containerId);
        await this.updateContainerStatus(mapping.containerId, 'stopped');
        log.info(`Container ${mapping.containerId} stopped for project ${projectId}`);
      }
    } else {
      log.info(`Container ${mapping.containerId} already stopped (status: ${status})`);
    }
  }

  /**
   * Remove a container and its mapping.
   * `projectId` is null only for a mapping that was never assigned (see
   * cleanupStaleContainers).
   */
  async removeContainer(projectId: string | null): Promise<void> {
    const mapping = await Models.containerMappings().findOne({ projectId });
    const projectFilter = { projectId } as Filter<ProjectDoc>;

    if (!mapping) {
      // Fallback: check the project document for a container reference (orphaned container case)
      const project = await Models.projects().findOne(projectFilter);
      if (project?.container?.containerId) {
        log.warn(`No mapping found for project ${projectId}, attempting removal via project document`);
        try {
          await DockerUtils.removeContainer(project.container.containerId, true);
          log.info(`Removed orphaned container ${project.container.containerId} for project ${projectId}`);
        } catch (err) {
          log.error(`Failed to remove orphaned container for project ${projectId}: ${errorMessage(err)}`);
        }
      } else {
        log.debug(`No container mapping or reference for project ${projectId}`);
      }
      return;
    }

    try {
      // Remove the container
      await DockerUtils.removeContainer(mapping.containerId, true);

      // Release the port
      if (mapping.hostPort) {
        portManager.releasePort(mapping.hostPort);
      }

      // Remove mapping
      await Models.containerMappings().deleteOne({ projectId });

      // Update project
      await Models.projects().updateOne(projectFilter, {
        $set: {
          'container.containerId': null,
          'container.status': 'removed',
        },
      });

      log.info(`Container ${mapping.containerId} removed for project ${projectId}`);
    } catch (error) {
      log.error(`Error removing container: ${errorMessage(error)}`);
      // Still remove the mapping even if container removal fails
      await Models.containerMappings().deleteOne({ projectId });
    }
  }

  /**
   * Get container details for a project (null when it has no container)
   */
  async getProjectContainer(projectId: string): Promise<ContainerDetails | null> {
    const mapping = await Models.containerMappings().findOne({ projectId });

    if (!mapping) {
      return null;
    }

    const status: string | null = await DockerUtils.getContainerStatus(mapping.containerId);
    return this.formatContainerDetails(mapping, status || 'unknown');
  }

  /**
   * Execute command in project's container
   */
  async execInContainer(projectId: string, command: string): Promise<ContainerExecResult> {
    const mapping = await Models.containerMappings().findOne({ projectId });

    if (!mapping) {
      throw new Error(`No container found for project ${projectId}`);
    }

    // Ensure container is running
    const status: string | null = await DockerUtils.getContainerStatus(mapping.containerId);
    if (status !== 'running') {
      await this.ensureContainerRunning(mapping, projectId, mapping.teamId);
    }

    await this.updateActivity(mapping.containerId);
    return DockerUtils.execInContainer(mapping.containerId, command);
  }

  /**
   * Sync files from container to host
   */
  async syncToHost(projectId: string): Promise<void> {
    const mapping = await Models.containerMappings().findOne({ projectId });
    const project = await Models.projects().findOne({ projectId });

    if (!mapping || !project) {
      throw new Error(`No container or project found for ${projectId}`);
    }

    const projectPath = this.getProjectPath(projectId, project.teamId);
    await DockerUtils.syncContainerToHost(mapping.containerId, projectPath);
    log.debug(`Files synced from container to host for project ${projectId}`);
  }

  /**
   * Sync files from host to container
   */
  async syncToContainer(projectId: string): Promise<void> {
    const mapping = await Models.containerMappings().findOne({ projectId });
    const project = await Models.projects().findOne({ projectId });

    if (!mapping || !project) {
      throw new Error(`No container or project found for ${projectId}`);
    }

    const projectPath = this.getProjectPath(projectId, project.teamId);
    await DockerUtils.assignContainerToProject(mapping.containerId, projectPath);
    log.debug(`Files synced from host to container for project ${projectId}`);
  }

  // ============================================
  // Helper Methods
  // ============================================

  getProjectPath(projectId: string, teamId: string): string {
    // AUDIT-036 — single resolver call shared with the rest of the codebase.
    return path.join(resolveProjectsBasePath(), teamId, projectId);
  }

  async updateContainerStatus(containerId: string, status: string): Promise<void> {
    await Models.containerMappings().updateOne(
      { containerId },
      {
        $set: {
          status,
          lastActivity: new Date(),
        },
      },
    );

    // Also update project document
    await Models.projects().updateOne(
      { 'container.containerId': containerId },
      {
        $set: {
          'container.status': status === 'active' ? 'running' : status,
          'container.lastUsed': new Date(),
        },
      },
    );
  }

  async updateActivity(containerId: string): Promise<void> {
    await Models.containerMappings().updateOne({ containerId }, { $set: { lastActivity: new Date() } });
  }

  formatContainerDetails(mapping: ContainerRef, status: string): ContainerDetails {
    return {
      containerId: mapping.containerId,
      containerName: mapping.containerName,
      type: mapping.type,
      projectId: mapping.projectId,
      teamId: mapping.teamId,
      hostPort: mapping.hostPort,
      internalPort: mapping.internalPorts?.[0],
      status,
      assignedAt: mapping.assignedAt,
      lastActivity: mapping.lastActivity,
    };
  }

  /**
   * Get all containers (for admin/monitoring)
   */
  async getAllContainers(): Promise<WithId<ContainerMappingDoc>[]> {
    return Models.containerMappings().find({}).toArray();
  }

  /**
   * Cleanup stale containers (containers without valid projects)
   * @returns number of containers removed
   */
  async cleanupStaleContainers(): Promise<number> {
    const mappings = await Models.containerMappings().find({}).toArray();
    let cleaned = 0;

    for (const mapping of mappings) {
      const project = await Models.projects().findOne({ projectId: mapping.projectId } as Filter<ProjectDoc>);

      if (!project) {
        log.info(`Cleaning up stale container ${mapping.containerId} (no project)`);
        await this.removeContainer(mapping.projectId);
        cleaned++;
      }
    }

    return cleaned;
  }

  /** A resumed container must come back after a daemon restart; failure is non-fatal. */
  private async restoreRestartPolicy(containerId: string): Promise<void> {
    try {
      await DockerUtils.setRestartPolicy(containerId, 'unless-stopped');
    } catch (policyError) {
      log.warn(`Could not restore restart policy for ${containerId}: ${errorMessage(policyError)}`);
    }
  }
}

// Export singleton
const onDemandContainerService = new OnDemandContainerService();
export default onDemandContainerService;
