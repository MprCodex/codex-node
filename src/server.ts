import { assertRequiredEnv, env } from './config/env';
import { buildApp, type App } from './app';
import { CONTAINER_TYPES } from './config/containerConfig';
import { closeDB, connectDB } from './config/database';
import { initRedis } from './config/redis';
import { Models } from './models';
import containerIdleCheck from './jobs/containerIdleCheck';
import resourceMonitor from './jobs/resourceMonitor';
import onDemandContainerService from './services/onDemandContainerService';
import terminalService from './services/terminalService';
import DockerUtils from './utils/docker';
import { errorMessage } from './utils/errors';
import { serverLogger as log } from './utils/logger';
import portManager from './utils/portManager';
import { ensureProjectsDir, resolveProjectsBasePath } from './utils/projectPath';

let app: App | undefined;

async function startServer(): Promise<void> {
  try {
    assertRequiredEnv();

    await connectDB();
    log.success('Database connected');

    await Models.initializeIndexes();
    log.success('Database indexes initialized');

    // Optional: caching / distributed locks. The app runs fine without it.
    initRedis();

    await portManager.initialize();
    log.success('Port manager initialized');

    // Prepare the projects directory while the container system initializes.
    const projectsDirReady = ensureProjectsDir();
    try {
      await Promise.all([projectsDirReady, onDemandContainerService.initialize()]);
      log.success('On-demand container service initialized');
    } catch (containerError) {
      log.warn('On-demand container service failed:', containerError);
      log.warn('Container features will be limited. Ensure Docker is running and images are built.');
      await projectsDirReady;
    }

    resourceMonitor.start();
    log.success('Resource monitor started');

    // AUDIT-027: without the idle checker, on-demand containers run forever.
    containerIdleCheck.start();
    log.success('Container idle checker started');

    await terminalService.initializeIndexes();
    await resourceMonitor.initializeIndexes();
    log.success('Service indexes initialized');

    app = await buildApp();
    await app.listen({ port: env.PORT, host: env.HOST });
    log.success(`Server running on port ${env.PORT}`);
    log.info(`Environment: ${env.NODE_ENV}`);
    log.info(`Projects base path: ${resolveProjectsBasePath()}`);
    if (env.ENABLE_API_DOCS) log.info(`API docs: http://localhost:${env.PORT}/docs`);
  } catch (error) {
    log.error('Failed to start server:', error);
    process.exit(1);
  }
}

/** Stop (never remove) every project container so nothing keeps running after exit. */
async function stopProjectContainers(): Promise<void> {
  try {
    const mappings = await Models.containerMappings().find({}).toArray();
    log.info(`Found ${mappings.length} container mappings to stop`);

    await Promise.all(
      mappings.map(async (mapping) => {
        if (!mapping.projectId) return;
        try {
          // pause=false → hard stop without a final sync (faster shutdown)
          await onDemandContainerService.stopContainer(mapping.projectId, false);
          log.info(`Stopped container ${mapping.containerId}`);
        } catch (err) {
          log.warn(`Failed to stop container ${mapping.containerId}: ${errorMessage(err)}`);
        }
      }),
    );
    log.success('All project containers stopped');
  } catch (err) {
    log.error('Error stopping containers during shutdown:', err);
  }

  // Fallback: force-stop anything with the codex- prefix that is still up.
  try {
    // Project containers are named `codex-<name>-<id>-<type>`. Match that shape
    // exactly: a bare `codex-` prefix also hits the compose stack's own
    // codex-mongodb / codex-redis / codex-backend and would take them down too.
    const projectContainerName = new RegExp(`^codex-.+-(${CONTAINER_TYPES.join('|')})$`);
    const projectContainers = (await DockerUtils.listContainers('codex-')).filter((c) =>
      projectContainerName.test(c.Names || ''),
    );
    const running = projectContainers.filter((c) => {
      const state = (c.State || '').toLowerCase();
      const status = (c.Status || '').toLowerCase();
      return state === 'running' || status.startsWith('up');
    });
    if (running.length) log.info(`Force stopping ${running.length} running codex containers...`);
    for (const c of running) {
      const id = c.ID || c.Id || c.Names;
      if (!id) continue;
      try {
        await DockerUtils.stopContainer(id);
        log.info(`Stopped container ${c.Names || id}`);
      } catch (err) {
        log.error(`Failed to stop container ${c.Names || id}: ${errorMessage(err)}`);
      }
    }
  } catch (err) {
    log.error('Error force stopping project containers:', err);
  }
}

let shuttingDown = false;
async function gracefulShutdown(signal: string): Promise<void> {
  if (shuttingDown) {
    log.info(`Shutdown already in progress (${signal})`);
    return;
  }
  shuttingDown = true;
  log.info(`${signal} received. Shutting down gracefully...`);

  // Force exit if anything below hangs.
  setTimeout(() => {
    log.error('Forced shutdown after timeout');
    process.exit(1);
  }, 30_000).unref();

  resourceMonitor.stop();
  containerIdleCheck.stop();
  terminalService.cleanup();
  log.success('Background jobs and terminal sessions stopped');

  await stopProjectContainers();

  try {
    // Closes Socket.io (onClose hook) and the HTTP server.
    await app?.close();
    log.success('HTTP server closed');
  } catch (error) {
    log.error('Error closing HTTP server:', error);
  }

  try {
    await portManager.cleanup();
    log.success('Port manager cleaned up');
  } catch (error) {
    log.error('Error cleaning up port manager:', error);
  }

  try {
    await closeDB();
    log.success('Database connection closed');
  } catch (error) {
    log.error('Error closing database:', error);
  }

  log.success('Server shutdown complete');
  process.exit(0);
}

process.on('SIGTERM', () => void gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => void gracefulShutdown('SIGINT'));

void startServer();
