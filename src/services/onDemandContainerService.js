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

const path = require('path');
const fs = require('fs').promises;
const { v4: uuidv4 } = require('uuid');
const DockerUtils = require('../utils/docker');
const containerConfig = require('../config/containerConfig');
const portManager = require('../utils/portManager');
const { Models } = require('../models');
const { containerLogger: log } = require('../utils/logger');

class OnDemandContainerService {
  constructor() {
    this.isInitialized = false;
  }

  /**
   * Initialize - just ensure images are available (no running containers)
   */
  async initialize() {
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
        } catch (error) {
          log.warn(`Image ${imageName} not found. Build it using: docker/images/build.sh`);
        }
      }

      this.isInitialized = true;
      log.success('On-demand container service initialized (no containers running)');
    } catch (error) {
      log.error(`Initialization failed: ${error.message}`);
      throw error;
    }
  }

  /**
   * Get or create a container for a project
   * - If project has existing container mapping, reuse it
   * - If container is paused/stopped, resume it
   * - If no container, create a new one
   * 
   * @param {string} projectId - Project ID
   * @param {string} projectType - Project type (python, nodejs, nextjs, etc.)
   * @param {string} teamId - Team ID
   * @returns {Promise<Object>} Container details
   */
  async getOrCreateContainer(projectId, projectType, teamId) {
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
      const reconstructedMapping = {
        containerId: project.container.containerId,
        containerName: project.container.containerName,
        type: containerConfig.getContainerType(projectType),
        projectId,
        teamId,
        hostPort: project.container.hostPort,
        internalPorts: [project.container.internalPort],
        status: project.container.status || 'unknown'
      };
      
      return this.ensureContainerRunning(reconstructedMapping, projectId, teamId);
    }

    // No existing container - create a new one
    log.info(`Creating new container for project ${projectId} (${projectType})`);
    return this.createNewContainer(projectId, projectType, teamId);
  }

  /**
   * Ensure an existing container is running
   * @param {Object} mapping - Container mapping from DB
   * @param {string} projectId - Project ID
   * @param {string} teamId - Team ID
   * @returns {Promise<Object>} Container details
   */
  async ensureContainerRunning(mapping, projectId, teamId) {
    const { containerId } = mapping;
    
    try {
      const status = await DockerUtils.getContainerStatus(containerId);
      
      if (!status) {
        // Container no longer exists - recreate it
        log.warn(`Container ${containerId} no longer exists, recreating...`);
        await Models.containerMappings().deleteOne({ projectId });
        return this.createNewContainer(projectId, mapping.type, teamId);
      }

      if (status === 'running') {
        // Already running - just update activity
        try {
          await DockerUtils.setRestartPolicy(containerId, 'unless-stopped');
        } catch (policyError) {
          log.warn(`Could not restore restart policy for ${containerId}: ${policyError.message}`);
        }
        await this.updateActivity(containerId);
        return this.formatContainerDetails(mapping, 'running');
      }

      if (status === 'paused') {
        // Unpause the container
        log.info(`Resuming paused container ${containerId} for project ${projectId}`);
        try {
          await DockerUtils.setRestartPolicy(containerId, 'unless-stopped');
        } catch (policyError) {
          log.warn(`Could not restore restart policy for ${containerId}: ${policyError.message}`);
        }
        await DockerUtils.unpauseContainer(containerId);
        await this.updateContainerStatus(containerId, 'active');
        return this.formatContainerDetails(mapping, 'running');
      }

      if (status === 'exited' || status === 'stopped' || status === 'created') {
        // Start the stopped container
        log.info(`Starting stopped container ${containerId} for project ${projectId}`);
        try {
          await DockerUtils.setRestartPolicy(containerId, 'unless-stopped');
        } catch (policyError) {
          log.warn(`Could not restore restart policy for ${containerId}: ${policyError.message}`);
        }
        await DockerUtils.startContainer(containerId);
        await this.updateContainerStatus(containerId, 'active');
        return this.formatContainerDetails(mapping, 'running');
      }

      // Unknown status - try to start anyway
      log.warn(`Container ${containerId} has unknown status: ${status}, attempting start`);
      try {
        await DockerUtils.setRestartPolicy(containerId, 'unless-stopped');
      } catch (policyError) {
        log.warn(`Could not restore restart policy for ${containerId}: ${policyError.message}`);
      }
      await DockerUtils.startContainer(containerId);
      await this.updateContainerStatus(containerId, 'active');
      return this.formatContainerDetails(mapping, 'running');

    } catch (error) {
      log.error(`Error ensuring container running: ${error.message}`);
      
      // Handle specific error cases
      const errorMsg = error.message || '';
      
      // Port conflict - the old container's port is in use by another process
      if (errorMsg.includes('port is already allocated') || errorMsg.includes('address already in use')) {
        log.warn(`Port conflict for container ${containerId}, removing and recreating with new port`);
        
        // Force remove the old container (it's stopped anyway and port is stuck)
        try {
          await DockerUtils.removeContainer(containerId, true); // force remove
        } catch (removeErr) {
          log.warn(`Could not remove old container: ${removeErr.message}`);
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
          log.warn(`Could not remove conflicting container: ${removeErr.message}`);
        }
      }
      
      // Clean up mapping and create new container
      await Models.containerMappings().deleteOne({ projectId });
      return this.createNewContainer(projectId, mapping.type, teamId);
    }
  }

  /**
   * Create a new container for a project
   * @param {string} projectId - Project ID
   * @param {string} projectType - Project type
   * @param {string} teamId - Team ID
   * @returns {Promise<Object>} Container details
   */
  async createNewContainer(projectId, projectType, teamId) {
    const containerType = containerConfig.getContainerType(projectType);
    const imageName = containerConfig.getImage(containerType);
    const config = containerConfig.getConfig(containerType);
    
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
      const existingContainerId = await DockerUtils.getContainerIdByName(containerName);
      if (existingContainerId) {
        log.warn(`Found orphaned container ${existingContainerId} with name ${containerName}, removing...`);
        await DockerUtils.removeContainer(existingContainerId, true); // force remove
      }
    } catch (checkErr) {
      // Ignore errors - container may not exist
      log.debug(`No existing container with name ${containerName}: ${checkErr.message}`);
    }
    
    // Allocate a port
    const hostPort = await portManager.allocatePort();

    let createdContainerId = null;
    try {
      // Get project path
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
      const mapping = {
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
        lastActivity: new Date()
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
              error: null
            }
          }
        }
      );

      log.success(`Container ${container.containerId} created for project ${projectId} on port ${hostPort}`);

      return {
        containerId: container.containerId,
        containerName: container.containerName,
        type: containerType,
        hostPort: container.hostPort,
        internalPort: container.internalPorts[0],
        status: 'running'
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
          log.error(`Failed to clean up orphaned container ${createdContainerId}: ${cleanupErr.message}`);
        }
      }

      const message = error?.message || 'Failed to create container';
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
   * @param {string} projectId - Project ID
   * @param {boolean} pause - If true, pause instead of stop (false = hard stop for shutdown)
   */
  async stopContainer(projectId, pause = true) {
    log.info(`stopContainer called for project ${projectId}, pause=${pause}`);
    const mapping = await Models.containerMappings().findOne({ projectId });
    
    if (!mapping) {
      log.warn(`No container found for project ${projectId}`);
      return;
    }

    const status = await DockerUtils.getContainerStatus(mapping.containerId);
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
            log.warn(`Sync before stop failed: ${syncErr.message}`);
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
            log.warn(`Could not disable restart policy for ${mapping.containerId}: ${policyError.message}`);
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
   * Remove a container and its mapping
   * @param {string} projectId - Project ID
   */
  async removeContainer(projectId) {
    const mapping = await Models.containerMappings().findOne({ projectId });

    if (!mapping) {
      // Fallback: check the project document for a container reference (orphaned container case)
      const project = await Models.projects().findOne({ projectId });
      if (project?.container?.containerId) {
        log.warn(`No mapping found for project ${projectId}, attempting removal via project document`);
        try {
          await DockerUtils.removeContainer(project.container.containerId, true);
          log.info(`Removed orphaned container ${project.container.containerId} for project ${projectId}`);
        } catch (err) {
          log.error(`Failed to remove orphaned container for project ${projectId}: ${err.message}`);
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
      await Models.projects().updateOne(
        { projectId },
        {
          $set: {
            'container.containerId': null,
            'container.status': 'removed'
          }
        }
      );

      log.info(`Container ${mapping.containerId} removed for project ${projectId}`);
    } catch (error) {
      log.error(`Error removing container: ${error.message}`);
      // Still remove the mapping even if container removal fails
      await Models.containerMappings().deleteOne({ projectId });
    }
  }

  /**
   * Get container details for a project
   * @param {string} projectId - Project ID
   * @returns {Promise<Object|null>} Container details or null
   */
  async getProjectContainer(projectId) {
    const mapping = await Models.containerMappings().findOne({ projectId });
    
    if (!mapping) {
      return null;
    }

    const status = await DockerUtils.getContainerStatus(mapping.containerId);
    return this.formatContainerDetails(mapping, status || 'unknown');
  }

  /**
   * Execute command in project's container
   * @param {string} projectId - Project ID
   * @param {string} command - Command to execute
   */
  async execInContainer(projectId, command) {
    const mapping = await Models.containerMappings().findOne({ projectId });
    
    if (!mapping) {
      throw new Error(`No container found for project ${projectId}`);
    }

    // Ensure container is running
    const status = await DockerUtils.getContainerStatus(mapping.containerId);
    if (status !== 'running') {
      await this.ensureContainerRunning(mapping, projectId, mapping.teamId);
    }

    await this.updateActivity(mapping.containerId);
    return DockerUtils.execInContainer(mapping.containerId, command);
  }

  /**
   * Sync files from container to host
   * @param {string} projectId - Project ID
   */
  async syncToHost(projectId) {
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
   * @param {string} projectId - Project ID
   */
  async syncToContainer(projectId) {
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

  getProjectPath(projectId, teamId) {
    // Resolve to a writable, repo-local default unless overridden
    const baseDir = path.resolve(process.env.PROJECTS_DIR || process.env.PROJECTS_BASE_PATH || path.join(process.cwd(), 'projects'));
    return path.join(baseDir, teamId, projectId);
  }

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

    // Also update project document
    await Models.projects().updateOne(
      { 'container.containerId': containerId },
      { 
        $set: { 
          'container.status': status === 'active' ? 'running' : status,
          'container.lastUsed': new Date()
        }
      }
    );
  }

  async updateActivity(containerId) {
    await Models.containerMappings().updateOne(
      { containerId },
      { $set: { lastActivity: new Date() } }
    );
  }

  formatContainerDetails(mapping, status) {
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
      lastActivity: mapping.lastActivity
    };
  }

  /**
   * Get all containers (for admin/monitoring)
   */
  async getAllContainers() {
    return Models.containerMappings().find({}).toArray();
  }

  /**
   * Cleanup stale containers (containers without valid projects)
   */
  async cleanupStaleContainers() {
    const mappings = await Models.containerMappings().find({}).toArray();
    let cleaned = 0;

    for (const mapping of mappings) {
      const project = await Models.projects().findOne({ projectId: mapping.projectId });
      
      if (!project) {
        log.info(`Cleaning up stale container ${mapping.containerId} (no project)`);
        await this.removeContainer(mapping.projectId);
        cleaned++;
      }
    }

    return cleaned;
  }
}

// Export singleton
module.exports = new OnDemandContainerService();
