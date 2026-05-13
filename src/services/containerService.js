/**
 * Container Service
 * Handles container assignment to projects and lifecycle management
 * 
 * Supports two modes:
 * 1. Pool mode (ENABLE_CONTAINER_POOL=true): Pre-warmed container pool
 * 2. On-demand mode (ENABLE_CONTAINER_POOL=false): Create containers on demand
 */

const path = require('path');
const DockerUtils = require('../utils/docker');
const containerConfig = require('../config/containerConfig');
const { Models } = require('../models');
const { resolveProjectsBasePath } = require('../utils/projectPath');

// Lazy-load on-demand service to avoid circular dependency
let _onDemandService = null;
const getOnDemandService = () => {
  if (!_onDemandService) {
    _onDemandService = require('./onDemandContainerService');
  }
  return _onDemandService;
};

class ContainerService {
  /**
   * Assign a container to a project
   * Uses pool mode or on-demand mode based on configuration
   * @param {string} projectId - Project ID
   * @param {string} projectType - Project type (python|nextjs|nodejs|flask|etc.)
   * @param {string} teamId - Team ID
   * @returns {Promise<Object>} Container details
   */
  async assignContainer(projectId, projectType, teamId) {
    return getOnDemandService().getOrCreateContainer(projectId, projectType, teamId);
  }

  /**
   * Release container from a project (return to pool or destroy)
   * @param {string} projectId - Project ID
   * @param {boolean} keepContainer - Whether to return container to pool
   * @returns {Promise<void>}
   */
  async releaseContainer(projectId, keepContainer = true) {
    if (keepContainer) {
      return getOnDemandService().stopContainer(projectId, true);
    }
    return getOnDemandService().removeContainer(projectId);
  }

  /**
   * Get container for an active session
   * @param {string} projectId - Project ID
   * @returns {Promise<Object|null>} Container details
   */
  async getProjectContainer(projectId) {
    return getOnDemandService().getProjectContainer(projectId);
  }

  /**
   * Start a project's container
   * @param {string} projectId - Project ID
   * @returns {Promise<Object>} Container details
   */
  async startContainer(projectId) {
    const project = await Models.projects().findOne({ projectId });
    if (!project) {
      throw new Error(`No project found for ${projectId}`);
    }

    const projectType = containerConfig.getContainerType(project.type || project.framework);
    return getOnDemandService().getOrCreateContainer(projectId, projectType, project.teamId);
  }

  /**
   * Stop/pause a project's container
   * @param {string} projectId - Project ID
   * @param {boolean} pause - Pause instead of stop
   * @returns {Promise<void>}
   */
  async stopContainer(projectId, pause = true) {
    return getOnDemandService().stopContainer(projectId, pause);
  }

  /**
   * Execute a command in a project's container
   * @param {string} projectId - Project ID
   * @param {string} command - Command to execute
   * @returns {Promise<Object>} Execution result
   */
  async execInContainer(projectId, command) {
    return getOnDemandService().execInContainer(projectId, command);
  }

  /**
   * Get container details
   * @param {string} containerId - Container ID
   * @returns {Promise<Object>} Container details
   */
  async getContainerDetails(containerId) {
    const mapping = await Models.containerMappings().findOne({ containerId });
    
    if (!mapping) {
      return null;
    }

    const status = await DockerUtils.getContainerStatus(containerId);
    const health = await DockerUtils.checkContainerHealth(containerId);
    const ports = await DockerUtils.getContainerPorts(containerId);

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
      lastActivity: mapping.lastActivity
    };
  }

  /**
   * Update container status in mapping
   * @param {string} containerId - Container ID
   * @param {string} status - New status
   */
  async updateContainerStatus(containerId, status) {
    await Models.containerMappings().updateOne(
      { containerId },
      { 
        $set: { 
          status,
          lastActivity: new Date()
        }
      }
    );
  }

  /**
   * Update project container status
   * @param {string} projectId - Project ID
   * @param {string} status - New status
   */
  async updateProjectContainerStatus(projectId, status) {
    await Models.projects().updateOne(
      { projectId },
      { 
        $set: { 
          'container.status': status,
          'container.lastUsed': new Date()
        }
      }
    );
  }

  /**
   * Get project directory path
   * @param {string} projectId - Project ID
   * @param {string} teamId - Team ID
   * @returns {string} Project path
   */
  getProjectPath(projectId, teamId) {
    // AUDIT-036 — use the shared resolver instead of recomputing.
    return path.join(resolveProjectsBasePath(), teamId, projectId);
  }

  /**
   * Get all active containers
   * @returns {Promise<Array>} Active containers
   */
  async getActiveContainers() {
    return Models.containerMappings().find({ status: 'active' }).toArray();
  }

  /**
   * Get containers by team
   * @param {string} teamId - Team ID
   * @returns {Promise<Array>} Team containers
   */
  async getTeamContainers(teamId) {
    return Models.containerMappings().find({ teamId }).toArray();
  }

  /**
   * Sync all project files from container to host
   * @param {string} projectId - Project ID
   * @returns {Promise<void>}
   */
  async syncProjectFiles(projectId) {
    return getOnDemandService().syncToHost(projectId);
  }

  /**
   * Copy files from host to container
   * @param {string} projectId - Project ID
   * @returns {Promise<void>}
   */
  async pushProjectFiles(projectId) {
    return getOnDemandService().syncToContainer(projectId);
  }
}

// Export singleton instance
const containerService = new ContainerService();
module.exports = containerService;
