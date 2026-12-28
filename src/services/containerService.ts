/**
 * Container Service
 * Handles container assignment to projects and lifecycle management
 *
 * Supports two modes:
 * 1. Pool mode (ENABLE_CONTAINER_POOL=true): Pre-warmed container pool
 * 2. On-demand mode (ENABLE_CONTAINER_POOL=false): Create containers on demand
 */

import path from 'node:path';
import type { WithId } from 'mongodb';
import DockerUtils from '../utils/docker';
import containerConfig from '../config/containerConfig';
import { Models } from '../models';
import { resolveProjectsBasePath } from '../utils/projectPath';
import type { ContainerMappingDoc } from '../types/models';
// The JS version lazy-required this "to avoid a circular dependency"; there is
// none (the on-demand service never imports this module), so it is a plain import.
import onDemandContainerService from './onDemandContainerService';
import type { ContainerDetails, ContainerExecResult } from './onDemandContainerService';

const getOnDemandService = () => onDemandContainerService;

export class ContainerService {
  /**
   * Assign a container to a project
   * Uses pool mode or on-demand mode based on configuration
   * @param projectType - Project type (python|nextjs|nodejs|flask|etc.)
   */
  async assignContainer(projectId: string, projectType: string, teamId: string): Promise<ContainerDetails> {
    return getOnDemandService().getOrCreateContainer(projectId, projectType, teamId);
  }

  /**
   * Release container from a project (return to pool or destroy)
   * @param keepContainer - Whether to return container to pool
   */
  async releaseContainer(projectId: string, keepContainer = true): Promise<void> {
    if (keepContainer) {
      return getOnDemandService().stopContainer(projectId, true);
    }
    return getOnDemandService().removeContainer(projectId);
  }

  /**
   * Get container for an active session
   */
  async getProjectContainer(projectId: string): Promise<ContainerDetails | null> {
    return getOnDemandService().getProjectContainer(projectId);
  }

  /**
   * Start a project's container
   */
  async startContainer(projectId: string): Promise<ContainerDetails> {
    const project = await Models.projects().findOne({ projectId });
    if (!project) {
      throw new Error(`No project found for ${projectId}`);
    }

    // `framework` is the pre-`type` field name on legacy project documents.
    const rawType = project.type || project.framework;
    if (!rawType) {
      // 1:1 with the JS: getContainerType(undefined) threw, so a typeless project never got a container.
      throw new TypeError("Cannot read properties of undefined (reading 'toLowerCase')");
    }
    const projectType = containerConfig.getContainerType(rawType);
    return getOnDemandService().getOrCreateContainer(projectId, projectType, project.teamId);
  }

  /**
   * Stop/pause a project's container
   * @param pause - Pause instead of stop
   */
  async stopContainer(projectId: string, pause = true): Promise<void> {
    return getOnDemandService().stopContainer(projectId, pause);
  }

  /**
   * Execute a command in a project's container
   */
  async execInContainer(projectId: string, command: string): Promise<ContainerExecResult> {
    return getOnDemandService().execInContainer(projectId, command);
  }

  /**
   * Get container details (null when the container has no mapping)
   */
  async getContainerDetails(containerId: string) {
    const mapping = await Models.containerMappings().findOne({ containerId });

    if (!mapping) {
      return null;
    }

    const status: string | null = await DockerUtils.getContainerStatus(containerId);
    const health = await DockerUtils.checkContainerHealth(containerId);
    const ports = await DockerUtils.getContainerPorts(containerId);

    if (!mapping.internalPorts) {
      // 1:1 with the JS: `mapping.internalPorts[0]` threw on a mapping without internalPorts.
      throw new TypeError("Cannot read properties of undefined (reading '0')");
    }

    return {
      containerId: mapping.containerId,
      containerName: mapping.containerName,
      type: mapping.type,
      projectId: mapping.projectId,
      teamId: mapping.teamId,
      status: status || 'unknown',
      hostPort: mapping.hostPort,
      internalPort: mapping.internalPorts[0],
      ports,
      health: health.isHealthy,
      isResponsive: health.isResponsive,
      metrics: health.metrics,
      assignedAt: mapping.assignedAt,
      lastActivity: mapping.lastActivity,
    };
  }

  /**
   * Update container status in mapping
   */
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
  }

  /**
   * Update project container status
   */
  async updateProjectContainerStatus(projectId: string, status: string): Promise<void> {
    await Models.projects().updateOne(
      { projectId },
      {
        $set: {
          'container.status': status,
          'container.lastUsed': new Date(),
        },
      },
    );
  }

  /**
   * Get project directory path
   */
  getProjectPath(projectId: string, teamId: string): string {
    // AUDIT-036 — use the shared resolver instead of recomputing.
    return path.join(resolveProjectsBasePath(), teamId, projectId);
  }

  /**
   * Get all active containers
   */
  async getActiveContainers(): Promise<WithId<ContainerMappingDoc>[]> {
    return Models.containerMappings().find({ status: 'active' }).toArray();
  }

  /**
   * Get containers by team
   */
  async getTeamContainers(teamId: string): Promise<WithId<ContainerMappingDoc>[]> {
    return Models.containerMappings().find({ teamId }).toArray();
  }

  /**
   * Sync all project files from container to host
   */
  async syncProjectFiles(projectId: string): Promise<void> {
    return getOnDemandService().syncToHost(projectId);
  }

  /**
   * Copy files from host to container
   */
  async pushProjectFiles(projectId: string): Promise<void> {
    return getOnDemandService().syncToContainer(projectId);
  }
}

// Export singleton instance
const containerService = new ContainerService();
export default containerService;
