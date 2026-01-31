/**
 * Resource Monitor
 * Background job to monitor container resource usage
 */

const { Models } = require('../models');
const DockerUtils = require('../utils/docker');
const { resourceLogger: log } = require('../utils/logger');

class ResourceMonitor {
  constructor() {
    this.checkInterval = parseInt(process.env.RESOURCE_CHECK_INTERVAL_MS) || 30000; // 30 seconds
    this.isRunning = false;
    this.interval = null;
    
    // Alert thresholds
    this.thresholds = {
      cpuPercent: parseFloat(process.env.RESOURCE_CPU_THRESHOLD) || 80,
      memoryPercent: parseFloat(process.env.RESOURCE_MEMORY_THRESHOLD) || 85,
      diskPercent: parseFloat(process.env.RESOURCE_DISK_THRESHOLD) || 90
    };

    // Latest stats cache
    this.latestStats = new Map(); // containerId -> stats
  }

  /**
   * Start the resource monitor
   */
  start() {
    if (this.isRunning) {
      log.warn('Already running');
      return;
    }

    log.info(`Starting (interval: ${this.checkInterval}ms)`);
    this.isRunning = true;
    this.interval = setInterval(() => this.check(), this.checkInterval);

    // Run initial check
    this.check().catch(err => {
      log.error('Initial check failed:', err);
    });
  }

  /**
   * Stop the resource monitor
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
    log.info('Stopped');
  }

  /**
   * Run resource check on all running containers
   */
  async check() {
    try {
      const projects = await Models.projects().find({
        'container.status': 'running',
        'container.containerId': { $exists: true, $ne: null }
      }).toArray();

      if (projects.length === 0) {
        return;
      }

      log.debug(`Checking ${projects.length} running containers`);

      const checkPromises = projects.map(project => 
        this.checkContainerResources(project).catch(err => {
          log.error(`Error checking ${project.projectId}:`, err);
          return null;
        })
      );

      await Promise.all(checkPromises);

    } catch (error) {
      log.error('Check error:', error);
    }
  }

  /**
   * Check resources for a single container
   * @param {Object} project - Project document
   */
  async checkContainerResources(project) {
    const { projectId, container } = project;
    const { containerId } = container;

    try {
      const stats = await DockerUtils.getContainerStats(containerId);

      if (!stats) {
        return null;
      }

      // Parse and calculate percentages
      const resourceStats = this.parseStats(stats);
      resourceStats.projectId = projectId;
      resourceStats.containerId = containerId;
      resourceStats.timestamp = new Date();

      // Cache latest stats
      this.latestStats.set(containerId, resourceStats);

      // Check thresholds and emit alerts
      await this.checkThresholds(project, resourceStats);

      // Store stats in database (for historical analysis)
      await this.storeStats(resourceStats);

      return resourceStats;

    } catch (error) {
      log.error(`Failed to get stats for ${containerId}:`, error);
      return null;
    }
  }

  /**
   * Parse Docker stats output
   * @param {Object} stats - Raw Docker stats
   */
  parseStats(stats) {
    // Parse CPU percentage (format: "0.00%")
    const cpuPercent = parseFloat(stats.cpu?.replace('%', '') || 0);

    // Parse memory (format: "10.5MiB / 512MiB" or percentage)
    let memoryUsed = 0;
    let memoryLimit = 0;
    let memoryPercent = 0;

    if (stats.memory) {
      if (stats.memory.includes('/')) {
        const [used, limit] = stats.memory.split('/').map(s => s.trim());
        memoryUsed = this.parseMemoryValue(used);
        memoryLimit = this.parseMemoryValue(limit);
        memoryPercent = memoryLimit > 0 ? (memoryUsed / memoryLimit) * 100 : 0;
      } else if (stats.memory.includes('%')) {
        memoryPercent = parseFloat(stats.memory.replace('%', ''));
      }
    }

    // Parse network I/O (format: "1.5kB / 2.3kB")
    let netIn = 0;
    let netOut = 0;
    if (stats.network) {
      const [inBytes, outBytes] = stats.network.split('/').map(s => s.trim());
      netIn = this.parseByteValue(inBytes);
      netOut = this.parseByteValue(outBytes);
    }

    // Parse disk I/O
    let diskRead = 0;
    let diskWrite = 0;
    if (stats.disk) {
      const [read, write] = stats.disk.split('/').map(s => s.trim());
      diskRead = this.parseByteValue(read);
      diskWrite = this.parseByteValue(write);
    }

    return {
      cpu: {
        percent: cpuPercent
      },
      memory: {
        used: memoryUsed,
        limit: memoryLimit,
        percent: memoryPercent
      },
      network: {
        in: netIn,
        out: netOut
      },
      disk: {
        read: diskRead,
        write: diskWrite
      }
    };
  }

  /**
   * Parse memory value to bytes
   * @param {string} value - Memory value string (e.g., "10.5MiB")
   */
  parseMemoryValue(value) {
    const match = value.match(/^([\d.]+)\s*(B|KB|KiB|MB|MiB|GB|GiB)?$/i);
    if (!match) return 0;

    const num = parseFloat(match[1]);
    const unit = (match[2] || 'B').toUpperCase();

    const multipliers = {
      'B': 1,
      'KB': 1024,
      'KIB': 1024,
      'MB': 1024 * 1024,
      'MIB': 1024 * 1024,
      'GB': 1024 * 1024 * 1024,
      'GIB': 1024 * 1024 * 1024
    };

    return num * (multipliers[unit] || 1);
  }

  /**
   * Parse byte value string
   * @param {string} value - Byte value string
   */
  parseByteValue(value) {
    if (!value) return 0;
    return this.parseMemoryValue(value);
  }

  /**
   * Check if stats exceed thresholds
   * @param {Object} project - Project document
   * @param {Object} stats - Resource stats
   */
  async checkThresholds(project, stats) {
    const alerts = [];

    if (stats.cpu.percent > this.thresholds.cpuPercent) {
      alerts.push({
        type: 'cpu',
        message: `CPU usage ${stats.cpu.percent.toFixed(1)}% exceeds threshold ${this.thresholds.cpuPercent}%`,
        value: stats.cpu.percent,
        threshold: this.thresholds.cpuPercent
      });
    }

    if (stats.memory.percent > this.thresholds.memoryPercent) {
      alerts.push({
        type: 'memory',
        message: `Memory usage ${stats.memory.percent.toFixed(1)}% exceeds threshold ${this.thresholds.memoryPercent}%`,
        value: stats.memory.percent,
        threshold: this.thresholds.memoryPercent
      });
    }

    if (alerts.length > 0) {
      await this.handleAlerts(project, alerts, stats);
    }
  }

  /**
   * Handle resource alerts
   * @param {Object} project - Project document
   * @param {Array} alerts - List of alerts
   * @param {Object} stats - Current stats
   */
  async handleAlerts(project, alerts, stats) {
    log.warn(`Alerts for project ${project.projectId}:`, alerts);

    // Log alert to container events
    for (const alert of alerts) {
      await Models.containerEvents().insertOne({
        eventId: require('uuid').v4(),
        containerId: project.container.containerId,
        projectId: project.projectId,
        eventType: 'resource-alert',
        details: {
          alertType: alert.type,
          message: alert.message,
          value: alert.value,
          threshold: alert.threshold,
          stats
        },
        timestamp: new Date()
      });
    }

    // Future: Send WebSocket notification to connected users
    // Future: Auto-scale or restart container if critical
  }

  /**
   * Store stats in database for historical analysis
   * @param {Object} stats - Resource stats
   */
  async storeStats(stats) {
    try {
      await this.resourceStats().insertOne({
        ...stats,
        createdAt: new Date()
      });
    } catch (error) {
      // Non-critical - don't throw
      log.error('Failed to store stats:', error);
    }
  }

  /**
   * Get latest stats for a container
   * @param {string} containerId - Container ID
   */
  getLatestStats(containerId) {
    return this.latestStats.get(containerId);
  }

  /**
   * Get aggregated stats for all running containers
   */
  async getAggregatedStats() {
    const stats = [];

    for (const [containerId, containerStats] of this.latestStats) {
      stats.push({
        containerId,
        projectId: containerStats.projectId,
        cpu: containerStats.cpu,
        memory: containerStats.memory,
        timestamp: containerStats.timestamp
      });
    }

    // Sort by CPU usage (highest first)
    stats.sort((a, b) => b.cpu.percent - a.cpu.percent);

    return stats;
  }

  /**
   * Get historical stats for a project
   * @param {string} projectId - Project ID
   * @param {Object} options - Query options
   */
  async getHistoricalStats(projectId, options = {}) {
    const { hours = 24, limit = 1000 } = options;

    const since = new Date(Date.now() - hours * 60 * 60 * 1000);

    try {
      const stats = await this.resourceStats()
        .find({
          projectId,
          timestamp: { $gte: since }
        })
        .sort({ timestamp: -1 })
        .limit(limit)
        .toArray();

      return stats;

    } catch (error) {
      log.error('Failed to get historical stats:', error);
      return [];
    }
  }

  /**
   * Get overall system stats
   */
  async getSystemStats() {
    const runningCount = await Models.projects().countDocuments({
      'container.status': 'running'
    });

    const pausedCount = await Models.projects().countDocuments({
      'container.status': 'paused'
    });

    const stoppedCount = await Models.projects().countDocuments({
      'container.status': 'stopped'
    });

    // Calculate average resource usage
    let totalCpu = 0;
    let totalMemory = 0;
    let containerCount = 0;

    for (const [, stats] of this.latestStats) {
      totalCpu += stats.cpu.percent;
      totalMemory += stats.memory.percent;
      containerCount++;
    }

    return {
      containers: {
        running: runningCount,
        paused: pausedCount,
        stopped: stoppedCount,
        total: runningCount + pausedCount + stoppedCount
      },
      resources: {
        avgCpuPercent: containerCount > 0 ? (totalCpu / containerCount).toFixed(2) : 0,
        avgMemoryPercent: containerCount > 0 ? (totalMemory / containerCount).toFixed(2) : 0,
        monitored: containerCount
      },
      thresholds: this.thresholds,
      isRunning: this.isRunning,
      checkInterval: this.checkInterval
    };
  }

  /**
   * Get resource stats collection
   */
  resourceStats() {
    return Models.getDB().collection('resourceStats');
  }

  /**
   * Initialize indexes for resource stats
   */
  async initializeIndexes() {
    try {
      const collection = this.resourceStats();

      await collection.createIndex({ projectId: 1, timestamp: -1 });
      await collection.createIndex({ containerId: 1, timestamp: -1 });
      
      // TTL index - auto-delete stats older than 7 days
      await collection.createIndex(
        { createdAt: 1 },
        { expireAfterSeconds: 7 * 24 * 60 * 60 }
      );

      log.info('Indexes initialized');
    } catch (error) {
      log.error('Failed to initialize indexes:', error);
    }
  }

  /**
   * Cleanup old stats
   */
  async cleanup() {
    try {
      const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
      
      const result = await this.resourceStats().deleteMany({
        createdAt: { $lt: cutoff }
      });

      log.info(`Cleaned up ${result.deletedCount} old stats`);
      return result.deletedCount;

    } catch (error) {
      log.error('Cleanup failed:', error);
      return 0;
    }
  }
}

module.exports = new ResourceMonitor();
