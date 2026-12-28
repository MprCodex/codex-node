/**
 * Resource Monitor
 * Background job to monitor container resource usage
 */

import type { Collection, WithId } from 'mongodb';
import { v4 as uuidv4 } from 'uuid';
import { Models } from '../models';
import DockerUtils from '../utils/docker';
import { resourceLogger as log } from '../utils/logger';
import type { ProjectDoc } from '../types/models';

export interface ResourceThresholds {
  cpuPercent: number;
  memoryPercent: number;
  diskPercent: number;
}

/**
 * Raw `docker stats` fields as this monitor reads them.
 * NOTE: DockerUtils.getContainerStats() resolves { cpu, memory, netIO, blockIO },
 * so `network` / `disk` are never present and those figures are always 0.
 * Kept as in the original JS (faithful port).
 */
export interface RawContainerStats {
  cpu?: string;
  memory?: string;
  network?: string;
  disk?: string;
}

export interface ParsedResourceStats {
  cpu: { percent: number };
  memory: { used: number; limit: number; percent: number };
  network: { in: number; out: number };
  disk: { read: number; write: number };
}

export interface ResourceStats extends ParsedResourceStats {
  projectId: string;
  containerId: string;
  timestamp: Date;
}

/** Document shape of the `resourceStats` collection. */
export interface ResourceStatsDoc extends ResourceStats {
  createdAt: Date;
}

export interface ResourceAlert {
  type: 'cpu' | 'memory';
  message: string;
  value: number;
  threshold: number;
}

export interface AggregatedContainerStats {
  containerId: string;
  projectId: string;
  cpu: ResourceStats['cpu'];
  memory: ResourceStats['memory'];
  timestamp: Date;
}

export interface HistoricalStatsOptions {
  hours?: number;
  limit?: number;
}

export interface SystemStats {
  containers: { running: number; paused: number; stopped: number; total: number };
  resources: {
    /** `toFixed(2)` string when containers are monitored, otherwise the number 0. */
    avgCpuPercent: string | number;
    avgMemoryPercent: string | number;
    monitored: number;
  };
  thresholds: ResourceThresholds;
  isRunning: boolean;
  checkInterval: number;
}

const MEMORY_MULTIPLIERS: Record<string, number> = {
  B: 1,
  KB: 1024,
  KIB: 1024,
  MB: 1024 * 1024,
  MIB: 1024 * 1024,
  GB: 1024 * 1024 * 1024,
  GIB: 1024 * 1024 * 1024,
};

export class ResourceMonitor {
  checkInterval: number;
  isRunning: boolean;
  interval: NodeJS.Timeout | null;
  thresholds: ResourceThresholds;
  /** Latest stats cache: containerId -> stats */
  latestStats: Map<string, ResourceStats>;

  constructor() {
    this.checkInterval = parseInt(process.env.RESOURCE_CHECK_INTERVAL_MS ?? '') || 30000; // 30 seconds
    this.isRunning = false;
    this.interval = null;

    // Alert thresholds
    this.thresholds = {
      cpuPercent: parseFloat(process.env.RESOURCE_CPU_THRESHOLD ?? '') || 80,
      memoryPercent: parseFloat(process.env.RESOURCE_MEMORY_THRESHOLD ?? '') || 85,
      diskPercent: parseFloat(process.env.RESOURCE_DISK_THRESHOLD ?? '') || 90,
    };

    this.latestStats = new Map();
  }

  /** Start the resource monitor */
  start(): void {
    if (this.isRunning) {
      log.warn('Already running');
      return;
    }

    log.info(`Starting (interval: ${this.checkInterval}ms)`);
    this.isRunning = true;
    this.interval = setInterval(() => this.check(), this.checkInterval);

    // Run initial check
    this.check().catch((err: unknown) => {
      log.error('Initial check failed:', err);
    });
  }

  /** Stop the resource monitor */
  stop(): void {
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

  /** Run resource check on all running containers */
  async check(): Promise<void> {
    try {
      const projects = await Models.projects()
        .find({
          'container.status': 'running',
          'container.containerId': { $exists: true, $ne: null },
        })
        .toArray();

      if (projects.length === 0) {
        return;
      }

      log.debug(`Checking ${projects.length} running containers`);

      const checkPromises = projects.map((project) =>
        this.checkContainerResources(project).catch((err: unknown) => {
          log.error(`Error checking ${project.projectId}:`, err);
          return null;
        }),
      );

      await Promise.all(checkPromises);
    } catch (error) {
      log.error('Check error:', error);
    }
  }

  /** Check resources for a single container */
  async checkContainerResources(project: ProjectDoc): Promise<ResourceStats | null> {
    const { projectId } = project;
    const containerId = project.container?.containerId;
    // check() only selects projects with a containerId; this narrows the type.
    if (!containerId) {
      return null;
    }

    try {
      const stats: RawContainerStats | null = await DockerUtils.getContainerStats(containerId);

      if (!stats) {
        return null;
      }

      // Parse and calculate percentages
      const resourceStats: ResourceStats = {
        ...this.parseStats(stats),
        projectId,
        containerId,
        timestamp: new Date(),
      };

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

  /** Parse Docker stats output */
  parseStats(stats: RawContainerStats): ParsedResourceStats {
    // Parse CPU percentage (format: "0.00%")
    const cpuPercent = parseFloat(stats.cpu?.replace('%', '') || '0');

    // Parse memory (format: "10.5MiB / 512MiB" or percentage)
    let memoryUsed = 0;
    let memoryLimit = 0;
    let memoryPercent = 0;

    if (stats.memory) {
      if (stats.memory.includes('/')) {
        const [used = '', limit = ''] = stats.memory.split('/').map((s) => s.trim());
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
      const [inBytes, outBytes] = stats.network.split('/').map((s) => s.trim());
      netIn = this.parseByteValue(inBytes);
      netOut = this.parseByteValue(outBytes);
    }

    // Parse disk I/O
    let diskRead = 0;
    let diskWrite = 0;
    if (stats.disk) {
      const [read, write] = stats.disk.split('/').map((s) => s.trim());
      diskRead = this.parseByteValue(read);
      diskWrite = this.parseByteValue(write);
    }

    return {
      cpu: {
        percent: cpuPercent,
      },
      memory: {
        used: memoryUsed,
        limit: memoryLimit,
        percent: memoryPercent,
      },
      network: {
        in: netIn,
        out: netOut,
      },
      disk: {
        read: diskRead,
        write: diskWrite,
      },
    };
  }

  /** Parse memory value to bytes (e.g. "10.5MiB") */
  parseMemoryValue(value: string): number {
    const match = value.match(/^([\d.]+)\s*(B|KB|KiB|MB|MiB|GB|GiB)?$/i);
    if (!match) return 0;

    const num = parseFloat(match[1] ?? '');
    const unit = (match[2] || 'B').toUpperCase();

    return num * (MEMORY_MULTIPLIERS[unit] || 1);
  }

  /** Parse byte value string */
  parseByteValue(value: string | undefined): number {
    if (!value) return 0;
    return this.parseMemoryValue(value);
  }

  /** Check if stats exceed thresholds */
  async checkThresholds(project: ProjectDoc, stats: ResourceStats): Promise<void> {
    const alerts: ResourceAlert[] = [];

    if (stats.cpu.percent > this.thresholds.cpuPercent) {
      alerts.push({
        type: 'cpu',
        message: `CPU usage ${stats.cpu.percent.toFixed(1)}% exceeds threshold ${this.thresholds.cpuPercent}%`,
        value: stats.cpu.percent,
        threshold: this.thresholds.cpuPercent,
      });
    }

    if (stats.memory.percent > this.thresholds.memoryPercent) {
      alerts.push({
        type: 'memory',
        message: `Memory usage ${stats.memory.percent.toFixed(1)}% exceeds threshold ${this.thresholds.memoryPercent}%`,
        value: stats.memory.percent,
        threshold: this.thresholds.memoryPercent,
      });
    }

    if (alerts.length > 0) {
      await this.handleAlerts(project, alerts, stats);
    }
  }

  /** Handle resource alerts */
  async handleAlerts(project: ProjectDoc, alerts: ResourceAlert[], stats: ResourceStats): Promise<void> {
    log.warn(`Alerts for project ${project.projectId}:`, alerts);

    // Log alert to container events
    for (const alert of alerts) {
      await Models.containerEvents().insertOne({
        eventId: uuidv4(),
        containerId: stats.containerId, // same value as project.container.containerId
        projectId: project.projectId,
        eventType: 'resource-alert',
        details: {
          alertType: alert.type,
          message: alert.message,
          value: alert.value,
          threshold: alert.threshold,
          stats,
        },
        timestamp: new Date(),
      });
    }

    // Future: Send WebSocket notification to connected users
    // Future: Auto-scale or restart container if critical
  }

  /** Store stats in database for historical analysis */
  async storeStats(stats: ResourceStats): Promise<void> {
    try {
      await this.resourceStats().insertOne({
        ...stats,
        createdAt: new Date(),
      });
    } catch (error) {
      // Non-critical - don't throw
      log.error('Failed to store stats:', error);
    }
  }

  /** Get latest stats for a container */
  getLatestStats(containerId: string): ResourceStats | undefined {
    return this.latestStats.get(containerId);
  }

  /** Get aggregated stats for all running containers */
  async getAggregatedStats(): Promise<AggregatedContainerStats[]> {
    const stats: AggregatedContainerStats[] = [];

    for (const [containerId, containerStats] of this.latestStats) {
      stats.push({
        containerId,
        projectId: containerStats.projectId,
        cpu: containerStats.cpu,
        memory: containerStats.memory,
        timestamp: containerStats.timestamp,
      });
    }

    // Sort by CPU usage (highest first)
    stats.sort((a, b) => b.cpu.percent - a.cpu.percent);

    return stats;
  }

  /** Get historical stats for a project */
  async getHistoricalStats(
    projectId: string,
    options: HistoricalStatsOptions = {},
  ): Promise<WithId<ResourceStatsDoc>[]> {
    const { hours = 24, limit = 1000 } = options;

    const since = new Date(Date.now() - hours * 60 * 60 * 1000);

    try {
      const stats = await this.resourceStats()
        .find({
          projectId,
          timestamp: { $gte: since },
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

  /** Get overall system stats */
  async getSystemStats(): Promise<SystemStats> {
    const runningCount = await Models.projects().countDocuments({
      'container.status': 'running',
    });

    const pausedCount = await Models.projects().countDocuments({
      'container.status': 'paused',
    });

    const stoppedCount = await Models.projects().countDocuments({
      'container.status': 'stopped',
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
        total: runningCount + pausedCount + stoppedCount,
      },
      resources: {
        avgCpuPercent: containerCount > 0 ? (totalCpu / containerCount).toFixed(2) : 0,
        avgMemoryPercent: containerCount > 0 ? (totalMemory / containerCount).toFixed(2) : 0,
        monitored: containerCount,
      },
      thresholds: this.thresholds,
      isRunning: this.isRunning,
      checkInterval: this.checkInterval,
    };
  }

  /** Get resource stats collection */
  resourceStats(): Collection<ResourceStatsDoc> {
    return Models.getDB().collection<ResourceStatsDoc>('resourceStats');
  }

  /** Initialize indexes for resource stats */
  async initializeIndexes(): Promise<void> {
    try {
      const collection = this.resourceStats();

      await collection.createIndex({ projectId: 1, timestamp: -1 });
      await collection.createIndex({ containerId: 1, timestamp: -1 });

      // TTL index - auto-delete stats older than 7 days
      await collection.createIndex({ createdAt: 1 }, { expireAfterSeconds: 7 * 24 * 60 * 60 });

      log.info('Indexes initialized');
    } catch (error) {
      log.error('Failed to initialize indexes:', error);
    }
  }

  /** Cleanup old stats */
  async cleanup(): Promise<number> {
    try {
      const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

      const result = await this.resourceStats().deleteMany({
        createdAt: { $lt: cutoff },
      });

      log.info(`Cleaned up ${result.deletedCount} old stats`);
      return result.deletedCount;
    } catch (error) {
      log.error('Cleanup failed:', error);
      return 0;
    }
  }
}

export default new ResourceMonitor();
