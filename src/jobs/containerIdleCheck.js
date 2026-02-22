/**
 * Container Idle Check
 * Background job to auto-pause idle containers
 */

const containerConfig = require('../config/containerConfig');
const containerService = require('../services/containerService');
const DockerUtils = require('../utils/docker');
const { Models } = require('../models');
const { createLogger } = require('../utils/logger');

const log = createLogger('IdleCheck');

class ContainerIdleCheck {
  constructor() {
    this.isRunning = false;
    this.interval = null;
    this.checkInterval = containerConfig.lifecycle.idleCheckInterval || 300000; // Default: 5 minutes
    this.idleTimeout = containerConfig.lifecycle.idleTimeout || 300000; // Default: 5 minutes
    this.pauseTimeout = containerConfig.lifecycle.pauseTimeout || 1800000; // Default: 30 minutes
  }

  /**
   * Start the idle checker
   */
  start() {
    if (this.isRunning) {
      log.warn('Container idle checker already running');
      return;
    }

    this.isRunning = true;
    this.interval = setInterval(() => this.run(), this.checkInterval);
    
    log.info(`Container idle checker started (interval: ${this.checkInterval}ms, timeout: ${this.idleTimeout}ms)`);
  }

  /**
   * Stop the idle checker
   */
  stop() {
    if (!this.isRunning) {
      return;
    }

    if (this.interval) {
      clearInterval(this.interval);
      this.interval = null;
    }

    this.isRunning = false;
    log.info('Container idle checker stopped');
  }

  /**
   * Main check loop
   */
  async run() {
    try {
      log.debug('Running idle container check...');
      
      // 1. Find containers with lastActivity > idle threshold
      const idleContainers = await this.findIdleContainers();
      
      // 2. Check for active sessions
      const containersToProcess = await this.filterByActiveSessions(idleContainers);
      
      // 3. Pause idle containers
      await this.pauseIdleContainers(containersToProcess.toPause);
      
      // 4. Stop long-paused containers
      await this.stopPausedContainers(containersToProcess.toStop);
      
      // Log summary
      log.debug(`Paused: ${containersToProcess.toPause.length}, Stopped: ${containersToProcess.toStop.length}`);
      
    } catch (error) {
      log.error(`Error: ${error.message}`);
    }
  }

  /**
   * Find containers that have been idle beyond threshold
   * NOTE: Only processes pool containers, NOT project-assigned containers.
   * Project-assigned containers persist until project deletion.
   * @returns {Array} Idle containers
   */
  async findIdleContainers() {
    const idleThreshold = new Date(Date.now() - this.idleTimeout);
    const pauseThreshold = new Date(Date.now() - this.pauseTimeout);
    
    // IMPORTANT: Skip containers that are permanently assigned to projects
    // Only process temporary pool containers (projectId is null or temporary)
    // In on-demand mode, ALL containers have projectId, so this will return empty arrays
    // which means project containers will never be auto-paused/stopped
    const permanentProjectFilter = { projectId: { $exists: false } };
    
    // Find active containers that are idle (only temporary/pool containers)
    const idleActive = await Models.containerMappings().find({
      status: 'active',
      lastActivity: { $lt: idleThreshold },
      ...permanentProjectFilter
    }).toArray();
    
    // Find paused containers that have been paused too long (only temporary/pool containers)
    const idlePaused = await Models.containerMappings().find({
      status: 'paused',
      lastActivity: { $lt: pauseThreshold },
      ...permanentProjectFilter
    }).toArray();
    
    return {
      activeIdle: idleActive,
      pausedIdle: idlePaused
    };
  }

  /**
   * Filter out containers with active WebSocket sessions
   * @param {Object} idleContainers - Idle containers
   * @returns {Object} Containers to process
   */
  async filterByActiveSessions(idleContainers) {
    const toPause = [];
    const toStop = [];
    
    // Check active sessions for each idle active container
    for (const container of idleContainers.activeIdle) {
      const activeSessions = await Models.sessions().countDocuments({
        projectId: container.projectId
      });
      
      if (activeSessions === 0) {
        toPause.push(container);
      } else {
        // Has active sessions - update lastActivity
        await Models.containerMappings().updateOne(
          { containerId: container.containerId },
          { $set: { lastActivity: new Date() } }
        );
      }
    }
    
    // All long-paused containers can be stopped
    toStop.push(...idleContainers.pausedIdle);
    
    return { toPause, toStop };
  }

  /**
   * Pause idle containers
   * @param {Array} containers - Containers to pause
   */
  async pauseIdleContainers(containers) {
    for (const container of containers) {
      try {
        const dockerStatus = await DockerUtils.getContainerStatus(container.containerId);
        
        if (dockerStatus === 'running') {
          log.info(`Pausing idle container: ${container.containerId} (project: ${container.projectId})`);
          
          // Sync files before pausing
          try {
            await containerService.syncProjectFiles(container.projectId);
          } catch (syncError) {
            log.warn(`File sync warning: ${syncError.message}`);
          }
          
          await DockerUtils.pauseContainer(container.containerId);
          
          await Models.containerMappings().updateOne(
            { containerId: container.containerId },
            { $set: { status: 'paused' } }
          );
          
          await Models.projects().updateOne(
            { projectId: container.projectId },
            { $set: { 'container.status': 'paused' } }
          );
        }
      } catch (error) {
        log.error(`Error pausing container ${container.containerId}: ${error.message}`);
      }
    }
  }

  /**
   * Stop containers that have been paused too long
   * @param {Array} containers - Containers to stop
   */
  async stopPausedContainers(containers) {
    for (const container of containers) {
      try {
        const dockerStatus = await DockerUtils.getContainerStatus(container.containerId);
        
        if (dockerStatus === 'paused') {
          // Unpause first (can't stop paused container)
          await DockerUtils.unpauseContainer(container.containerId);
        }
        
        if (dockerStatus && dockerStatus !== 'exited') {
          log.info(`Stopping long-paused container: ${container.containerId} (project: ${container.projectId})`);
          
          await DockerUtils.stopContainer(container.containerId);
          
          await Models.containerMappings().updateOne(
            { containerId: container.containerId },
            { $set: { status: 'idle' } }
          );
          
          await Models.projects().updateOne(
            { projectId: container.projectId },
            { $set: { 'container.status': 'stopped' } }
          );
        }
      } catch (error) {
        log.error(`Error stopping container ${container.containerId}: ${error.message}`);
      }
    }
  }

  /**
   * Get current checker status
   * @returns {Object} Checker status
   */
  getStatus() {
    return {
      isRunning: this.isRunning,
      checkInterval: this.checkInterval,
      idleTimeout: this.idleTimeout,
      pauseTimeout: this.pauseTimeout
    };
  }
}

// Export singleton instance
const idleCheck = new ContainerIdleCheck();
module.exports = idleCheck;
