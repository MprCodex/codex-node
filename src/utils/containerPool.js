/**
 * Container Pool Manager
 * Manages a pool of pre-started containers for instant allocation to projects
 */

const { v4: uuidv4 } = require('uuid');
const DockerUtils = require('./docker');
const containerConfig = require('../config/containerConfig');
const { Models } = require('../models');

class ContainerPool {
  constructor() {
    this.isInitialized = false;
    this.isInitializing = false;
    this.monitorInterval = null;
    this.portLock = false; // Lock for sequential port allocation
    this.allocatedPorts = new Set(); // Track ports we've allocated but not yet started
  }

  /**
   * Initialize the container pool
   * Creates containers to match configured pool sizes
   */
  async initialize() {
    if (this.isInitialized || this.isInitializing) {
      console.log('Container pool already initialized or initializing');
      return;
    }

    this.isInitializing = true;
    console.log('Initializing container pool...');

    try {
      // Check Docker availability
      const dockerAvailable = await DockerUtils.isDockerAvailable();
      if (!dockerAvailable) {
        throw new Error('Docker is not available. Please ensure Docker is running.');
      }

      // Ensure network exists
      await DockerUtils.ensureNetworkExists();

      // Ensure images exist
      for (const type of containerConfig.supportedTypes) {
        const imageName = containerConfig.getImage(type);
        try {
          await DockerUtils.ensureImageExists(imageName);
        } catch (error) {
          console.warn(`Image ${imageName} not found. Please build it using docker/images/build.sh`);
        }
      }

      // Initialize pool for each type
      for (const type of containerConfig.supportedTypes) {
        await this.initializePoolForType(type);
      }

      this.isInitialized = true;
      this.isInitializing = false;

      // Start monitoring
      this.startMonitoring();

      console.log('Container pool initialized successfully');
    } catch (error) {
      this.isInitializing = false;
      console.error('Failed to initialize container pool:', error.message);
      throw error;
    }
  }

  /**
   * Initialize pool containers for a specific type
   * @param {string} type - Container type (python|nextjs|nodejs)
   */
  async initializePoolForType(type) {
    const targetSize = containerConfig.poolSize[type] || 3;
    const currentPool = await this.getPoolStatus(type);
    const currentSize = currentPool.filter(c => c.status === 'ready').length;

    console.log(`Initializing ${type} pool: current=${currentSize}, target=${targetSize}`);

    const needed = targetSize - currentSize;
    
    if (needed > 0) {
      // Create containers sequentially to avoid port conflicts
      let successes = 0;
      let failures = 0;
      
      for (let i = 0; i < needed; i++) {
        try {
          await this.createPoolContainer(type);
          successes++;
        } catch (error) {
          failures++;
        }
      }
      
      console.log(`${type} pool: created ${successes} containers, ${failures} failures`);
    }
  }

  /**
   * Create a new pool container
   * @param {string} type - Container type
   * @returns {Promise<Object>} Container details
   */
  async createPoolContainer(type) {
    const containerId = uuidv4().substring(0, 8);
    const containerName = containerConfig.naming.getPoolContainerName(type, containerId);
    
    let hostPort = null;
    
    try {
      // Find available port (excluding ones we've already allocated)
      hostPort = await this.findAvailablePortWithLock();
      
      // Create the container
      const container = await DockerUtils.createPoolContainer(type, containerName, hostPort);
      
      // Release from our tracking since Docker now has it
      this.allocatedPorts.delete(hostPort);
      
      // Store in database
      const poolEntry = {
        containerId: container.containerId,
        containerName: container.containerName,
        type,
        status: 'ready',
        hostPort: container.hostPort,
        internalPorts: container.internalPorts,
        createdAt: new Date(),
        lastHealthCheck: new Date(),
        healthCheckFailures: 0
      };

      await Models.containerPool().insertOne(poolEntry);

      // Warmup container
      await DockerUtils.warmupContainer(container.containerId, type);

      console.log(`Pool container created: ${containerName} (${type}) on port ${hostPort}`);
      return poolEntry;
    } catch (error) {
      // Release port on failure
      if (hostPort) {
        this.allocatedPorts.delete(hostPort);
      }
      console.error(`Failed to create pool container for ${type}:`, error.message);
      throw error;
    }
  }

  /**
   * Find an available port with tracking to prevent race conditions
   * @returns {Promise<number>} Available port
   */
  async findAvailablePortWithLock() {
    const startPort = containerConfig.portAllocation.startPort;
    const endPort = containerConfig.portAllocation.endPort;
    
    // Get ports used by Docker
    const dockerPorts = await DockerUtils.getUsedPorts();
    const usedPorts = new Set([...dockerPorts, ...this.allocatedPorts]);
    
    for (let port = startPort; port <= endPort; port++) {
      if (!usedPorts.has(port)) {
        // Check if port is actually available on the system
        const isAvailable = await DockerUtils.isPortAvailable(port);
        if (isAvailable) {
          // Reserve this port immediately
          this.allocatedPorts.add(port);
          return port;
        }
      }
    }
    
    throw new Error(`No available ports in range ${startPort}-${endPort}`);
  }

  /**
   * Get an available container from the pool
   * @param {string} type - Container type needed
   * @returns {Promise<Object|null>} Container details or null if none available
   */
  async getAvailableContainer(type) {
    const poolContainer = await Models.containerPool().findOneAndDelete(
      { type, status: 'ready' },
      { sort: { createdAt: 1 } } // Get oldest first (FIFO)
    );

    if (!poolContainer) {
      console.log(`No ${type} containers available in pool, creating on-demand...`);
      
      // Create one on-demand
      try {
        const newContainer = await this.createPoolContainer(type);
        // Remove from pool (we just added it)
        await Models.containerPool().deleteOne({ containerId: newContainer.containerId });
        return newContainer;
      } catch (error) {
        console.error(`Failed to create on-demand container:`, error.message);
        return null;
      }
    }

    // Verify container is healthy
    const health = await DockerUtils.checkContainerHealth(poolContainer.containerId);
    
    if (!health.isHealthy || !health.isResponsive) {
      console.log(`Pool container ${poolContainer.containerId} is unhealthy, removing...`);
      await DockerUtils.removeContainer(poolContainer.containerId, true);
      // Try to get another one
      return this.getAvailableContainer(type);
    }

    // Trigger async refill
    this.refillPool(type).catch(err => {
      console.error(`Failed to refill ${type} pool:`, err.message);
    });

    return poolContainer;
  }

  /**
   * Return a container to the pool
   * @param {Object} container - Container details
   * @param {boolean} recycle - Whether to recycle (clean) the container
   */
  async returnToPool(container, recycle = true) {
    try {
      if (recycle) {
        await DockerUtils.recycleContainer(container.containerId);
      }

      // Unpause if paused
      const status = await DockerUtils.getContainerStatus(container.containerId);
      if (status === 'paused') {
        await DockerUtils.unpauseContainer(container.containerId);
      }

      // Add back to pool
      const poolEntry = {
        containerId: container.containerId,
        containerName: container.containerName,
        type: container.type,
        status: 'ready',
        hostPort: container.hostPort,
        internalPorts: container.internalPorts,
        createdAt: container.createdAt || new Date(),
        lastHealthCheck: new Date(),
        healthCheckFailures: 0
      };

      await Models.containerPool().insertOne(poolEntry);
      console.log(`Container ${container.containerId} returned to pool`);
    } catch (error) {
      console.error(`Failed to return container to pool:`, error.message);
      // Remove broken container
      await DockerUtils.removeContainer(container.containerId, true).catch(() => {});
    }
  }

  /**
   * Refill the pool for a specific type
   * @param {string} type - Container type
   */
  async refillPool(type) {
    const targetSize = containerConfig.poolSize[type] || 3;
    const currentPool = await this.getPoolStatus(type);
    const readyCount = currentPool.filter(c => c.status === 'ready').length;
    
    const needed = targetSize - readyCount;
    
    if (needed > 0) {
      console.log(`Refilling ${type} pool: need ${needed} containers`);
      
      for (let i = 0; i < needed; i++) {
        try {
          await this.createPoolContainer(type);
        } catch (error) {
          console.error(`Failed to refill pool container:`, error.message);
        }
      }
    }
  }

  /**
   * Get pool status for a type
   * @param {string} type - Container type (optional, returns all if not specified)
   * @returns {Promise<Array>} Pool containers
   */
  async getPoolStatus(type = null) {
    const query = type ? { type } : {};
    return Models.containerPool().find(query).toArray();
  }

  /**
   * Get overall pool statistics
   * @returns {Promise<Object>} Pool statistics
   */
  async getPoolStats() {
    const stats = {
      total: 0,
      byType: {},
      health: {
        healthy: 0,
        unhealthy: 0
      }
    };

    for (const type of containerConfig.supportedTypes) {
      const pool = await this.getPoolStatus(type);
      stats.byType[type] = {
        total: pool.length,
        ready: pool.filter(c => c.status === 'ready').length,
        starting: pool.filter(c => c.status === 'starting').length,
        unhealthy: pool.filter(c => c.status === 'unhealthy').length,
        target: containerConfig.poolSize[type] || 3
      };
      stats.total += pool.length;
      stats.health.healthy += stats.byType[type].ready;
      stats.health.unhealthy += stats.byType[type].unhealthy;
    }

    return stats;
  }

  /**
   * Start pool monitoring
   */
  startMonitoring() {
    if (this.monitorInterval) {
      clearInterval(this.monitorInterval);
    }

    this.monitorInterval = setInterval(async () => {
      await this.monitorPool();
    }, containerConfig.lifecycle.poolMonitorInterval);

    console.log('Container pool monitoring started');
  }

  /**
   * Stop pool monitoring
   */
  stopMonitoring() {
    if (this.monitorInterval) {
      clearInterval(this.monitorInterval);
      this.monitorInterval = null;
    }
    console.log('Container pool monitoring stopped');
  }

  /**
   * Monitor pool health and refill as needed
   */
  async monitorPool() {
    try {
      // Check health of all pool containers
      const poolContainers = await Models.containerPool().find({}).toArray();

      for (const container of poolContainers) {
        const health = await DockerUtils.checkContainerHealth(container.containerId);
        
        if (!health.isHealthy || !health.isResponsive) {
          // Increment failure count
          const newFailures = (container.healthCheckFailures || 0) + 1;
          
          if (newFailures >= 3) {
            // Remove unhealthy container
            console.log(`Removing unhealthy pool container: ${container.containerId}`);
            await Models.containerPool().deleteOne({ containerId: container.containerId });
            await DockerUtils.removeContainer(container.containerId, true).catch(() => {});
          } else {
            // Update failure count
            await Models.containerPool().updateOne(
              { containerId: container.containerId },
              { 
                $set: { 
                  status: 'unhealthy',
                  healthCheckFailures: newFailures,
                  lastHealthCheck: new Date()
                }
              }
            );
          }
        } else {
          // Reset failures on successful check
          await Models.containerPool().updateOne(
            { containerId: container.containerId },
            { 
              $set: { 
                status: 'ready',
                healthCheckFailures: 0,
                lastHealthCheck: new Date()
              }
            }
          );
        }
      }

      // Refill pools as needed
      for (const type of containerConfig.supportedTypes) {
        await this.refillPool(type);
      }
    } catch (error) {
      console.error('Pool monitoring error:', error.message);
    }
  }

  /**
   * Cleanup all pool containers (for shutdown)
   */
  async cleanup() {
    this.stopMonitoring();
    
    const poolContainers = await Models.containerPool().find({}).toArray();
    
    console.log(`Cleaning up ${poolContainers.length} pool containers...`);
    
    for (const container of poolContainers) {
      try {
        await DockerUtils.removeContainer(container.containerId, true);
      } catch (error) {
        console.error(`Failed to cleanup container ${container.containerId}:`, error.message);
      }
    }

    await Models.containerPool().deleteMany({});
    
    this.isInitialized = false;
    console.log('Container pool cleanup complete');
  }
}

// Export singleton instance
const containerPool = new ContainerPool();
module.exports = containerPool;
