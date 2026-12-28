/**
 * Port Manager
 * Handles dynamic port allocation and release for containers
 */

import net from 'node:net';
import { Models } from '../models';
import { errorMessage } from './errors';
import { portLogger as log } from './logger';

export interface PortStats {
  rangeStart: number;
  rangeEnd: number;
  totalPorts: number;
  allocatedCount: number;
  pendingCount: number;
  availableCount: number;
  /** Percentage with two decimals, as a string (e.g. "1.25"). */
  utilizationPercent: string;
  allocatedPorts: number[];
}

export interface PortCleanupResult {
  cleaned: number;
  stalePorts: number[];
}

export class PortManager {
  portRangeStart: number;
  portRangeEnd: number;
  allocatedPorts: Set<number>;
  /** Ports being allocated (not yet confirmed) */
  pendingPorts: Set<number>;
  initialized: boolean;

  constructor() {
    this.portRangeStart = parseInt(process.env.PORT_RANGE_START ?? '') || 10000;
    this.portRangeEnd = parseInt(process.env.PORT_RANGE_END ?? '') || 20000;
    this.allocatedPorts = new Set();
    this.pendingPorts = new Set();
    this.initialized = false;
  }

  /**
   * Initialize port manager - load allocated ports from DB
   */
  async initialize(): Promise<void> {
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
      log.error(`Initialization failed: ${errorMessage(error)}`);
      // Continue anyway with empty set
      this.initialized = true;
    }
  }

  /**
   * Allocate a free port
   */
  async allocatePort(): Promise<number> {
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
        log.error(`Error checking port ${port}: ${errorMessage(error)}`);
      }
    }

    throw new Error(`No available ports in range ${this.portRangeStart}-${this.portRangeEnd}`);
  }

  /**
   * Release a port back to the pool.
   * Accepts null/undefined (DB fields are nullable) and ignores them with a warning.
   */
  releasePort(port: number | null | undefined): void {
    if (typeof port !== 'number' || isNaN(port)) {
      log.warn(`Invalid port to release: ${port}`);
      return;
    }

    this.allocatedPorts.delete(port);
    this.pendingPorts.delete(port);
    log.debug(`Released port ${port}`);
  }

  /**
   * Check if a port is available.
   *
   * Implemented with a Node `net` bind test instead of shelling out to
   * lsof/ss/netstat: those tools are not present in the slim container image
   * (they exit 127), and — more importantly — they would inspect THIS
   * container's network namespace, whereas the allocated port is actually
   * bound on the host by `docker run -p hostPort:...`. The in-memory
   * `allocatedPorts` set plus the host daemon's own "port already allocated"
   * error (handled by the caller, which releases the port) are the real
   * guards against collisions; this bind test is a cheap, dependency-free
   * sanity check that works identically on every platform.
   *
   * @returns True if the port can be bound
   */
  async isPortAvailable(port: number): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      const tester = net.createServer();
      let settled = false;
      const done = (val: boolean): void => { if (!settled) { settled = true; resolve(val); } };

      tester.once('error', (err: NodeJS.ErrnoException) => {
        // Only a real "in use"/"forbidden" bind means unavailable. For any
        // other (unexpected) error, fail OPEN → report available, because the
        // authoritative check is the host docker daemon: `docker run -p` will
        // reject a truly-taken host port and the caller releases it. Failing
        // closed here risks exhausting the whole range on a spurious error.
        if (err && (err.code === 'EADDRINUSE' || err.code === 'EACCES')) {
          done(false);
        } else {
          done(true);
        }
      });

      tester.once('listening', () => {
        tester.close(() => done(true));
      });

      // 0.0.0.0 so an IPv4 wildcard bind elsewhere is detected too.
      tester.listen(port, '0.0.0.0');
    });
  }

  /**
   * Reserve a specific port
   * @returns Whether reservation was successful
   */
  reservePort(port: number): boolean {
    if (this.allocatedPorts.has(port) || this.pendingPorts.has(port)) {
      return false;
    }
    this.allocatedPorts.add(port);
    return true;
  }

  /**
   * Check if a port is allocated
   */
  isAllocated(port: number): boolean {
    return this.allocatedPorts.has(port) || this.pendingPorts.has(port);
  }

  /**
   * Get port statistics
   */
  getStats(): PortStats {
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
  async cleanup(): Promise<PortCleanupResult> {
    const activeContainers = await Models.containerMappings().find({
      status: { $in: ['active', 'idle', 'paused'] }
    }).toArray();

    const activePorts = new Set(
      activeContainers.map(c => c.hostPort).filter((p): p is number => Boolean(p))
    );

    // Find ports that are allocated but not in use
    const stalePorts: number[] = [];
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
  reset(): void {
    this.allocatedPorts.clear();
    this.pendingPorts.clear();
    this.initialized = false;
  }
}

// Singleton instance
const portManager = new PortManager();

export default portManager;
