/**
 * Container Pool Monitor
 * Background job to maintain healthy container pool
 */

const containerPool = require('../utils/containerPool');
const containerConfig = require('../config/containerConfig');
const DockerUtils = require('../utils/docker');
const { Models } = require('../models');

class ContainerPoolMonitor {
  constructor() {
    this.isRunning = false;
    this.interval = null;
    this.checkInterval = containerConfig.lifecycle.poolMonitorInterval || 60000; // Default: 1 minute
  }

  /**
   * Start the pool monitor
   */
  start() {
    if (this.isRunning) {
      console.log('Container pool monitor already running');
      return;
    }

    this.isRunning = true;
    this.interval = setInterval(() => this.run(), this.checkInterval);
    
    console.log(`Container pool monitor started (interval: ${this.checkInterval}ms)`);
    
    // Run initial check
    this.run().catch(err => {
      console.error('Initial pool monitor run failed:', err.message);
    });
  }

  /**
   * Stop the pool monitor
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
    console.log('Container pool monitor stopped');
  }

  /**
   * Main monitoring loop
   */
  async run() {
    try {
      console.log('[Pool Monitor] Running health check...');
      
      // 1. Check pool size for each type
      const stats = await this.checkPoolSizes();
      
      // 2. Remove unhealthy containers
      await this.removeUnhealthyContainers();
      
      // 3. Refill depleted pools
      await this.refillPools(stats);
      
      // 4. Log pool statistics
      await this.logPoolStatistics();
      
    } catch (error) {
      console.error('[Pool Monitor] Error:', error.message);
    }
  }

  /**
   * Check pool sizes for each type
   * @returns {Object} Pool statistics by type
   */
  async checkPoolSizes() {
    const stats = {};
    
    for (const type of containerConfig.supportedTypes) {
      const targetSize = containerConfig.poolSize[type] || 3;
      const poolContainers = await Models.containerPool().find({ type, status: 'ready' }).toArray();
      const currentSize = poolContainers.length;
      
      stats[type] = {
        target: targetSize,
        current: currentSize,
        deficit: Math.max(0, targetSize - currentSize)
      };
      
      if (stats[type].deficit > 0) {
        console.log(`[Pool Monitor] ${type} pool below target: ${currentSize}/${targetSize}`);
      }
    }
    
    return stats;
  }

  /**
   * Check and remove unhealthy containers from pool
   */
  async removeUnhealthyContainers() {
    const poolContainers = await Models.containerPool().find({}).toArray();
    let removedCount = 0;
    
    for (const container of poolContainers) {
      try {
        const health = await DockerUtils.checkContainerHealth(container.containerId);
        
        if (!health.isHealthy || !health.isResponsive) {
          const newFailures = (container.healthCheckFailures || 0) + 1;
          
          if (newFailures >= 3) {
            console.log(`[Pool Monitor] Removing unhealthy container: ${container.containerId}`);
            
            await Models.containerPool().deleteOne({ containerId: container.containerId });
            await DockerUtils.removeContainer(container.containerId, true).catch(() => {});
            
            removedCount++;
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
          // Container is healthy - reset failures
          if (container.status === 'unhealthy' || container.healthCheckFailures > 0) {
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
      } catch (error) {
        console.error(`[Pool Monitor] Error checking container ${container.containerId}:`, error.message);
      }
    }
    
    if (removedCount > 0) {
      console.log(`[Pool Monitor] Removed ${removedCount} unhealthy containers`);
    }
    
    return removedCount;
  }

  /**
   * Refill pools that are below target size
   * @param {Object} stats - Pool statistics
   */
  async refillPools(stats) {
    for (const type of containerConfig.supportedTypes) {
      const typeStats = stats[type];
      
      if (typeStats.deficit > 0) {
        console.log(`[Pool Monitor] Refilling ${type} pool with ${typeStats.deficit} containers`);
        
        try {
          await containerPool.refillPool(type);
        } catch (error) {
          console.error(`[Pool Monitor] Failed to refill ${type} pool:`, error.message);
        }
      }
    }
  }

  /**
   * Log pool statistics
   */
  async logPoolStatistics() {
    const stats = await containerPool.getPoolStats();
    
    console.log('[Pool Monitor] Statistics:', JSON.stringify({
      total: stats.total,
      healthy: stats.health.healthy,
      unhealthy: stats.health.unhealthy,
      byType: Object.entries(stats.byType).map(([type, data]) => ({
        type,
        ready: data.ready,
        target: data.target
      }))
    }));
  }

  /**
   * Get current monitor status
   * @returns {Object} Monitor status
   */
  getStatus() {
    return {
      isRunning: this.isRunning,
      checkInterval: this.checkInterval,
      lastRun: this.lastRun
    };
  }
}

// Export singleton instance
const poolMonitor = new ContainerPoolMonitor();
module.exports = poolMonitor;
