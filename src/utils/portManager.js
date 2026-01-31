/**
 * Port Manager
 * Handles dynamic port allocation and release for containers
 */

const { exec } = require('child_process');
const { Models } = require('../models');
const { portLogger: log } = require('./logger');

class PortManager {
  constructor() {
    this.portRangeStart = parseInt(process.env.PORT_RANGE_START) || 10000;
    this.portRangeEnd = parseInt(process.env.PORT_RANGE_END) || 20000;
    this.allocatedPorts = new Set();
    this.pendingPorts = new Set(); // Ports being allocated (not yet confirmed)
    this.initialized = false;
  }

  /**
   * Initialize port manager - load allocated ports from DB
   */
  async initialize() {
    if (this.initialized) return;

    try {
      // Load ports from active container mappings
      const mappings = await Models.containerMappings().find({
        status: { $in: ['active', 'idle', 'paused'] }
      }).toArray();

      mappings.forEach(mapping => {
        if (mapping.hostPort) {
          this.allocatedPorts.add(mapping.hostPort);
        }
      });

      // Load ports from container pool
      const poolContainers = await Models.containerPool().find({
        status: { $in: ['ready', 'starting'] }
      }).toArray();

      poolContainers.forEach(container => {
        if (container.hostPort) {
          this.allocatedPorts.add(container.hostPort);
        }
      });

      // Load ports from projects with assigned containers
      const projects = await Models.projects().find({
        'container.status': { $in: ['running', 'paused', 'creating'] },
        'container.hostPort': { $exists: true, $ne: null }
      }).toArray();

      projects.forEach(project => {
        if (project.container?.hostPort) {
          this.allocatedPorts.add(project.container.hostPort);
        }
      });

      this.initialized = true;
      log.info(`Initialized with ${this.allocatedPorts.size} allocated ports`);
      log.info(`Port range: ${this.portRangeStart} - ${this.portRangeEnd}`);
    } catch (error) {
      log.error(`Initialization failed: ${error.message}`);
      // Continue anyway with empty set
      this.initialized = true;
    }
  }

  /**
   * Allocate a free port
   * @returns {Promise<number>} Allocated port number
   */
  async allocatePort() {
    await this.initialize();

    for (let port = this.portRangeStart; port <= this.portRangeEnd; port++) {
      // Skip if already allocated or pending
      if (this.allocatedPorts.has(port) || this.pendingPorts.has(port)) {
        continue;
      }

      // Mark as pending to prevent race conditions
      this.pendingPorts.add(port);

      try {
        // Verify port is actually available on the system
        const isAvailable = await this.isPortAvailable(port);
        
        if (isAvailable) {
          // Move from pending to allocated
          this.pendingPorts.delete(port);
          this.allocatedPorts.add(port);
          log.debug(`Allocated port ${port}`);
          return port;
        } else {
          // Port in use by system, mark as allocated to skip in future
          this.pendingPorts.delete(port);
          this.allocatedPorts.add(port);
        }
      } catch (error) {
        this.pendingPorts.delete(port);
        log.error(`Error checking port ${port}: ${error.message}`);
      }
    }

    throw new Error(`No available ports in range ${this.portRangeStart}-${this.portRangeEnd}`);
  }

  /**
   * Release a port back to the pool
   * @param {number} port - Port to release
   */
  releasePort(port) {
    if (typeof port !== 'number' || isNaN(port)) {
      log.warn(`Invalid port to release: ${port}`);
      return;
    }

    this.allocatedPorts.delete(port);
    this.pendingPorts.delete(port);
    log.debug(`Released port ${port}`);
  }

  /**
   * Check if a port is available on the system
   * @param {number} port - Port to check
   * @returns {Promise<boolean>}
   */
  async isPortAvailable(port) {
    return new Promise((resolve) => {
      const command = process.platform === 'win32'
        ? `netstat -ano | findstr :${port}`
        : `lsof -i :${port} 2>/dev/null || ss -tuln 2>/dev/null | grep :${port}`;

      exec(command, { timeout: 2000 }, (error, stdout) => {
        // If command finds something, port is in use
        // If error or empty output, port is available
        const inUse = stdout && stdout.trim().length > 0;
        resolve(!inUse);
      });
    });
  }

  /**
   * Reserve a specific port
   * @param {number} port - Port to reserve
   * @returns {boolean} Whether reservation was successful
   */
  reservePort(port) {
    if (this.allocatedPorts.has(port) || this.pendingPorts.has(port)) {
      return false;
    }
    this.allocatedPorts.add(port);
    return true;
  }

  /**
   * Check if a port is allocated
   * @param {number} port - Port to check
   * @returns {boolean}
   */
  isAllocated(port) {
    return this.allocatedPorts.has(port) || this.pendingPorts.has(port);
  }

  /**
   * Get port statistics
   * @returns {Object}
   */
  getStats() {
    const totalPorts = this.portRangeEnd - this.portRangeStart + 1;
    const allocatedCount = this.allocatedPorts.size;
    const pendingCount = this.pendingPorts.size;
    const availableCount = totalPorts - allocatedCount - pendingCount;

    return {
      rangeStart: this.portRangeStart,
      rangeEnd: this.portRangeEnd,
      totalPorts,
      allocatedCount,
      pendingCount,
      availableCount,
      utilizationPercent: ((allocatedCount / totalPorts) * 100).toFixed(2),
      allocatedPorts: Array.from(this.allocatedPorts).sort((a, b) => a - b)
    };
  }

  /**
   * Clean up stale port allocations
   * Should be called periodically
   */
  async cleanup() {
    const activeContainers = await Models.containerMappings().find({
      status: { $in: ['active', 'idle', 'paused'] }
    }).toArray();

    const activePorts = new Set(activeContainers.map(c => c.hostPort).filter(Boolean));

    // Find ports that are allocated but not in use
    const stalePorts = [];
    for (const port of this.allocatedPorts) {
      if (!activePorts.has(port)) {
        // Verify it's actually not in use by system
        const inUse = !(await this.isPortAvailable(port));
        if (!inUse) {
          stalePorts.push(port);
        }
      }
    }

    // Release stale ports
    stalePorts.forEach(port => this.releasePort(port));

    if (stalePorts.length > 0) {
      log.info(`Cleaned up ${stalePorts.length} stale ports`);
    }

    return { cleaned: stalePorts.length, stalePorts };
  }

  /**
   * Reset the port manager (for testing)
   */
  reset() {
    this.allocatedPorts.clear();
    this.pendingPorts.clear();
    this.initialized = false;
  }
}

// Singleton instance
const portManager = new PortManager();

module.exports = portManager;
