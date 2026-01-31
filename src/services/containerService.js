/**
 * Container Service
 * Handles container assignment to projects and lifecycle management
 * 
 * Supports two modes:
 * 1. Pool mode (ENABLE_CONTAINER_POOL=true): Pre-warmed container pool
 * 2. On-demand mode (ENABLE_CONTAINER_POOL=false): Create containers on demand
 */

const path = require('path');
const fs = require('fs').promises;
const DockerUtils = require('../utils/docker');
const containerPool = require('../utils/containerPool');
const containerConfig = require('../config/containerConfig');
const { Models } = require('../models');
const { containerLogger: log } = require('../utils/logger');

// Lazy-load on-demand service to avoid circular dependency
let _onDemandService = null;
const getOnDemandService = () => {
  if (!_onDemandService) {
    _onDemandService = require('./onDemandContainerService');
  }
  return _onDemandService;
};

/**
 * Check if pool mode is enabled
 */
const isPoolMode = () => process.env.ENABLE_CONTAINER_POOL === 'true';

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
    // Use on-demand service if pool is disabled
    if (!isPoolMode()) {
      log.debug(`Using on-demand container for project ${projectId}`);
      return getOnDemandService().getOrCreateContainer(projectId, projectType, teamId);
    }

    // Pool mode - original logic follows
    // Check if project already has a container
    const existingMapping = await Models.containerMappings().findOne({ projectId });
    
    if (existingMapping) {
      log.debug(`Project ${projectId} already has container ${existingMapping.containerId}`);
      
      // Ensure container is running
      const status = await DockerUtils.getContainerStatus(existingMapping.containerId);
      
      if (status === 'paused') {
        await DockerUtils.unpauseContainer(existingMapping.containerId);
        await this.updateContainerStatus(existingMapping.containerId, 'active');
      } else if (status === 'exited' || status === 'stopped') {
        await DockerUtils.startContainer(existingMapping.containerId);
        await this.updateContainerStatus(existingMapping.containerId, 'active');
      }
      
      return this.getContainerDetails(existingMapping.containerId);
    }

    // Get container type from project type
    const containerType = containerConfig.getContainerType(projectType);
    
    // Get available container from pool
    const poolContainer = await containerPool.getAvailableContainer(containerType);
    
    if (!poolContainer) {
      throw new Error(`No containers available for type: ${containerType}`);
    }

    // Get project directory path
    const projectPath = this.getProjectPath(projectId, teamId);
    
    // Ensure project directory exists
    await fs.mkdir(projectPath, { recursive: true });

    // Assign container to project (mount/copy files)
    await DockerUtils.assignContainerToProject(poolContainer.containerId, projectPath);

    // Create container mapping
    const mapping = {
      containerId: poolContainer.containerId,
      containerName: poolContainer.containerName,
      type: containerType,
      projectId,
      teamId,
      status: 'active',
      hostPort: poolContainer.hostPort,
      internalPorts: poolContainer.internalPorts,
      createdAt: poolContainer.createdAt,
      assignedAt: new Date(),
      lastActivity: new Date(),
      usageStats: {
        totalUptime: 0,
        projectsServed: 1,
        lastRecycled: null
      }
    };

    await Models.containerMappings().insertOne(mapping);

    // Update project with container info
    await Models.projects().updateOne(
      { projectId },
      {
        $set: {
          container: {
            containerId: poolContainer.containerId,
            containerName: poolContainer.containerName,
            imageName: containerConfig.getImage(containerType),
            status: 'running',
            assignedAt: new Date(),
            lastUsed: new Date(),
            hostPort: poolContainer.hostPort,
            internalPort: poolContainer.internalPorts[0],
            error: null
          }
        }
      }
    );

    log.info(`Container ${poolContainer.containerId} assigned to project ${projectId}`);
    
    return {
      containerId: poolContainer.containerId,
      containerName: poolContainer.containerName,
      type: containerType,
      hostPort: poolContainer.hostPort,
      internalPort: poolContainer.internalPorts[0],
      status: 'running'
    };
  }

  /**
   * Release container from a project (return to pool or destroy)
   * @param {string} projectId - Project ID
   * @param {boolean} keepContainer - Whether to return container to pool
   * @returns {Promise<void>}
   */
  async releaseContainer(projectId, keepContainer = true) {
    // Use on-demand service if pool is disabled
    if (!isPoolMode()) {
      // In on-demand mode, we don't return to pool - we stop/pause
      return getOnDemandService().stopContainer(projectId, keepContainer);
    }

    // Pool mode - original logic follows
    const mapping = await Models.containerMappings().findOne({ projectId });
    
    if (!mapping) {
      log.debug(`No container mapping found for project ${projectId}`);
      return;
    }

    const project = await Models.projects().findOne({ projectId });
    const projectPath = project ? this.getProjectPath(projectId, project.teamId) : null;

    try {
      // Sync files back to host before release
      if (projectPath) {
        await DockerUtils.releaseContainer(mapping.containerId, projectPath);
      }

      // Remove from container mappings
      await Models.containerMappings().deleteOne({ projectId });

      // Update project to remove container info
      await Models.projects().updateOne(
        { projectId },
        {
          $set: {
            container: {
              containerId: null,
              containerName: null,
              imageName: null,
              status: 'stopped',
              assignedAt: null,
              lastUsed: new Date(),
              hostPort: null,
              internalPort: null,
              error: null
            }
          }
        }
      );

      if (keepContainer) {
        // Return container to pool
        await containerPool.returnToPool(mapping, true);
        log.info(`Container ${mapping.containerId} released and returned to pool`);
      } else {
        // Remove container entirely
        await DockerUtils.removeContainer(mapping.containerId, true);
        log.info(`Container ${mapping.containerId} released and removed`);
      }
    } catch (error) {
      log.error(`Error releasing container for project ${projectId}: ${error.message}`);
      // Force remove on error
      await DockerUtils.removeContainer(mapping.containerId, true).catch(() => {});
      await Models.containerMappings().deleteOne({ projectId });
      throw error;
    }
  }

  /**
   * Get container for an active session
   * @param {string} projectId - Project ID
   * @returns {Promise<Object|null>} Container details
   */
  async getProjectContainer(projectId) {
    // Use on-demand service if pool is disabled
    if (!isPoolMode()) {
      return getOnDemandService().getProjectContainer(projectId);
    }

    // Pool mode
    const mapping = await Models.containerMappings().findOne({ projectId });
    
    if (!mapping) {
      return null;
    }

    // Verify container is running
    const status = await DockerUtils.getContainerStatus(mapping.containerId);
    
    if (!status) {
      // Container doesn't exist, clean up mapping
      await Models.containerMappings().deleteOne({ projectId });
      return null;
    }

    // Resume if paused
    if (status === 'paused') {
      await DockerUtils.unpauseContainer(mapping.containerId);
      await this.updateContainerStatus(mapping.containerId, 'active');
    } else if (status === 'exited' || status === 'stopped') {
      await DockerUtils.startContainer(mapping.containerId);
      await this.updateContainerStatus(mapping.containerId, 'active');
    }

    // Update last activity
    await Models.containerMappings().updateOne(
      { containerId: mapping.containerId },
      { $set: { lastActivity: new Date() } }
    );

    return {
      containerId: mapping.containerId,
      containerName: mapping.containerName,
      type: mapping.type,
      hostPort: mapping.hostPort,
      internalPort: mapping.internalPorts[0],
      status: 'running',
      assignedAt: mapping.assignedAt
    };
  }

  /**
   * Start a project's container
   * @param {string} projectId - Project ID
   * @returns {Promise<Object>} Container details
   */
  async startContainer(projectId) {
    const mapping = await Models.containerMappings().findOne({ projectId });
    
    if (!mapping) {
      throw new Error(`No container found for project ${projectId}`);
    }

    const status = await DockerUtils.getContainerStatus(mapping.containerId);
    
    if (status === 'running') {
      return this.getContainerDetails(mapping.containerId);
    }

    if (status === 'paused') {
      await DockerUtils.unpauseContainer(mapping.containerId);
    } else {
      await DockerUtils.startContainer(mapping.containerId);
    }

    await this.updateContainerStatus(mapping.containerId, 'active');
    await this.updateProjectContainerStatus(projectId, 'running');

    return this.getContainerDetails(mapping.containerId);
  }

  /**
   * Stop/pause a project's container
   * @param {string} projectId - Project ID
   * @param {boolean} pause - Pause instead of stop
   * @returns {Promise<void>}
   */
  async stopContainer(projectId, pause = true) {
    // Use on-demand service if pool is disabled
    if (!isPoolMode()) {
      return getOnDemandService().stopContainer(projectId, pause);
    }

    // Pool mode
    const mapping = await Models.containerMappings().findOne({ projectId });
    
    if (!mapping) {
      throw new Error(`No container found for project ${projectId}`);
    }

    const project = await Models.projects().findOne({ projectId });
    const projectPath = project ? this.getProjectPath(projectId, project.teamId) : null;

    // Sync files before stopping
    if (projectPath) {
      await DockerUtils.syncContainerToHost(mapping.containerId, projectPath);
    }

    if (pause) {
      await DockerUtils.pauseContainer(mapping.containerId);
      await this.updateContainerStatus(mapping.containerId, 'paused');
      await this.updateProjectContainerStatus(projectId, 'paused');
    } else {
      await DockerUtils.stopContainer(mapping.containerId);
      await this.updateContainerStatus(mapping.containerId, 'idle');
      await this.updateProjectContainerStatus(projectId, 'stopped');
    }

    log.info(`Container for project ${projectId} ${pause ? 'paused' : 'stopped'}`);
  }

  /**
   * Execute a command in a project's container
   * @param {string} projectId - Project ID
   * @param {string} command - Command to execute
   * @returns {Promise<Object>} Execution result
   */
  async execInContainer(projectId, command) {
    // Use on-demand service if pool is disabled
    if (!isPoolMode()) {
      return getOnDemandService().execInContainer(projectId, command);
    }

    // Pool mode
    const mapping = await Models.containerMappings().findOne({ projectId });
    
    if (!mapping) {
      throw new Error(`No container found for project ${projectId}`);
    }

    // Ensure container is running
    const status = await DockerUtils.getContainerStatus(mapping.containerId);
    
    if (status !== 'running') {
      await this.startContainer(projectId);
    }

    // Update activity timestamp
    await Models.containerMappings().updateOne(
      { containerId: mapping.containerId },
      { $set: { lastActivity: new Date() } }
    );

    return DockerUtils.execInContainer(mapping.containerId, command);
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
    const baseDir = process.env.PROJECTS_DIR || '/var/codex/projects';
    return path.join(baseDir, teamId, projectId);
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
    const mapping = await Models.containerMappings().findOne({ projectId });
    
    if (!mapping) {
      throw new Error(`No container found for project ${projectId}`);
    }

    const project = await Models.projects().findOne({ projectId });
    const projectPath = this.getProjectPath(projectId, project.teamId);

    await DockerUtils.syncContainerToHost(mapping.containerId, projectPath);
    log.debug(`Files synced for project ${projectId}`);
  }

  /**
   * Copy files from host to container
   * @param {string} projectId - Project ID
   * @returns {Promise<void>}
   */
  async pushProjectFiles(projectId) {
    const mapping = await Models.containerMappings().findOne({ projectId });
    
    if (!mapping) {
      throw new Error(`No container found for project ${projectId}`);
    }

    const project = await Models.projects().findOne({ projectId });
    const projectPath = this.getProjectPath(projectId, project.teamId);

    await DockerUtils.assignContainerToProject(mapping.containerId, projectPath);
    log.debug(`Files pushed to container for project ${projectId}`);
  }
}

// Export singleton instance
const containerService = new ContainerService();
module.exports = containerService;
