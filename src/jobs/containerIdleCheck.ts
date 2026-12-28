/**
 * Container Idle Check
 * Background job to auto-pause idle containers
 */

import containerConfig from '../config/containerConfig';
import containerService from '../services/containerService';
import DockerUtils from '../utils/docker';
import { Models } from '../models';
import { createLogger } from '../utils/logger';
import { errorMessage } from '../utils/errors';
import type { ContainerMappingDoc } from '../types/models';

const log = createLogger('IdleCheck');

/**
 * A mapping's projectId is null while the container is unassigned. The JS code
 * sent `{ projectId: null }` to Mongo in that case (matches null-or-missing, so
 * in practice nothing); the driver's Filter type rejects null on a string
 * field, so the query is kept identical and only the type is widened here.
 */
const byProjectId = (projectId: string | null): { projectId: string } =>
  ({ projectId }) as { projectId: string };

export interface IdleContainers {
  activeIdle: ContainerMappingDoc[];
  pausedIdle: ContainerMappingDoc[];
}

export interface ContainersToProcess {
  toPause: ContainerMappingDoc[];
  toStop: ContainerMappingDoc[];
}

export interface IdleCheckStatus {
  isRunning: boolean;
  checkInterval: number;
  idleTimeout: number;
  pauseTimeout: number;
}

export class ContainerIdleCheck {
  isRunning = false;
  interval: NodeJS.Timeout | null = null;
  checkInterval: number = containerConfig.lifecycle.idleCheckInterval || 300000; // Default: 5 minutes
  idleTimeout: number = containerConfig.lifecycle.idleTimeout || 300000; // Default: 5 minutes
  pauseTimeout: number = containerConfig.lifecycle.pauseTimeout || 1800000; // Default: 30 minutes

  /** Start the idle checker */
  start(): void {
    if (this.isRunning) {
      log.warn('Container idle checker already running');
      return;
    }

    this.isRunning = true;
    this.interval = setInterval(() => void this.run(), this.checkInterval);

    log.info(`Container idle checker started (interval: ${this.checkInterval}ms, timeout: ${this.idleTimeout}ms)`);
  }

  /** Stop the idle checker */
  stop(): void {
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

  /** Main check loop */
  async run(): Promise<void> {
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
      log.error(`Error: ${errorMessage(error)}`);
    }
  }

  /**
   * Find containers that have been idle beyond threshold
   * NOTE: Only processes pool containers, NOT project-assigned containers.
   * Project-assigned containers persist until project deletion.
   */
  async findIdleContainers(): Promise<IdleContainers> {
    const idleThreshold = new Date(Date.now() - this.idleTimeout);
    const pauseThreshold = new Date(Date.now() - this.pauseTimeout);

    // AUDIT-027: previously this filtered to projectId:null containers only,
    // which made the entire job a no-op in on-demand mode (where every
    // container has a projectId). We now process ALL containers; the
    // active-session check inside `filterByActiveSessions` is the gate that
    // prevents pausing a project someone is actively in.

    // Find active containers that are idle.
    const idleActive = await Models.containerMappings()
      .find({
        status: 'active',
        lastActivity: { $lt: idleThreshold },
      })
      .toArray();

    // Find paused containers that have been paused too long.
    const idlePaused = await Models.containerMappings()
      .find({
        status: 'paused',
        lastActivity: { $lt: pauseThreshold },
      })
      .toArray();

    return {
      activeIdle: idleActive,
      pausedIdle: idlePaused,
    };
  }

  /** Filter out containers with active WebSocket sessions */
  async filterByActiveSessions(idleContainers: IdleContainers): Promise<ContainersToProcess> {
    const toPause: ContainerMappingDoc[] = [];
    const toStop: ContainerMappingDoc[] = [];

    // Check active sessions for each idle active container
    for (const container of idleContainers.activeIdle) {
      const activeSessions = await Models.sessions().countDocuments(byProjectId(container.projectId));

      if (activeSessions === 0) {
        toPause.push(container);
      } else {
        // Has active sessions - update lastActivity
        await Models.containerMappings().updateOne(
          { containerId: container.containerId },
          { $set: { lastActivity: new Date() } },
        );
      }
    }

    // All long-paused containers can be stopped
    toStop.push(...idleContainers.pausedIdle);

    return { toPause, toStop };
  }

  /** Pause idle containers */
  async pauseIdleContainers(containers: ContainerMappingDoc[]): Promise<void> {
    for (const container of containers) {
      try {
        const dockerStatus = await DockerUtils.getContainerStatus(container.containerId);

        if (dockerStatus === 'running') {
          log.info(`Pausing idle container: ${container.containerId} (project: ${container.projectId})`);

          // Sync files before pausing
          try {
            // projectId may be null for an unassigned container; the JS passed it through
            // unconditionally and let the service reject (logged as a warning below).
            await containerService.syncProjectFiles(container.projectId as string);
          } catch (syncError) {
            log.warn(`File sync warning: ${errorMessage(syncError)}`);
          }

          await DockerUtils.pauseContainer(container.containerId);

          await Models.containerMappings().updateOne(
            { containerId: container.containerId },
            { $set: { status: 'paused' } },
          );

          await Models.projects().updateOne(
            byProjectId(container.projectId),
            { $set: { 'container.status': 'paused' } },
          );
        }
      } catch (error) {
        log.error(`Error pausing container ${container.containerId}: ${errorMessage(error)}`);
      }
    }
  }

  /** Stop containers that have been paused too long */
  async stopPausedContainers(containers: ContainerMappingDoc[]): Promise<void> {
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
            { $set: { status: 'idle' } },
          );

          await Models.projects().updateOne(
            byProjectId(container.projectId),
            { $set: { 'container.status': 'stopped' } },
          );
        }
      } catch (error) {
        log.error(`Error stopping container ${container.containerId}: ${errorMessage(error)}`);
      }
    }
  }

  /** Get current checker status */
  getStatus(): IdleCheckStatus {
    return {
      isRunning: this.isRunning,
      checkInterval: this.checkInterval,
      idleTimeout: this.idleTimeout,
      pauseTimeout: this.pauseTimeout,
    };
  }
}

// Export singleton instance
const idleCheck = new ContainerIdleCheck();
export default idleCheck;
