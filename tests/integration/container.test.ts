/**
 * Container lifecycle tests for the on-demand architecture (one container per
 * project, created on first use, paused/stopped when idle).
 *
 * Ported from the old Jest suite (tests/integration/container.test.js), minus
 * what no longer exists (pre-warmed pool, mongoose models, DockerUtils port
 * helpers). By default every Docker CLI call is stubbed; the last suite talks
 * to a real daemon and is opt-in: RUN_DOCKER_TESTS=1 (needs the codex-* images).
 */
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { closeDB } from '../../src/config/database';
import containerIdleCheck from '../../src/jobs/containerIdleCheck';
import { Models } from '../../src/models';
import containerService from '../../src/services/containerService';
import DockerUtils from '../../src/utils/docker';
import portManager from '../../src/utils/portManager';
import type { ProjectDoc } from '../../src/types/models';
import { connectTestDb, dockerTests, mongoUp, seedProject, seedTeam, seedUser } from '../helpers';

type DockerMethod = 'getContainerStatus' | 'pauseContainer' | 'stopContainer'; // any static method; used for typing spies

/** Replace EVERY static DockerUtils method so a forgotten stub fails loudly instead of running `docker`. */
function stubAllDocker(): (name: string) => MockInstance {
  const spies: Record<string, MockInstance> = {};
  for (const name of Object.getOwnPropertyNames(DockerUtils)) {
    if (typeof Reflect.get(DockerUtils, name) !== 'function') continue;
    spies[name] = vi
      .spyOn(DockerUtils, name as DockerMethod)
      .mockRejectedValue(new Error(`unexpected Docker call in test: ${name}`));
  }
  return (name) => {
    const spy = spies[name];
    if (!spy) throw new Error(`DockerUtils has no static method "${name}"`);
    return spy;
  };
}

async function newProject(): Promise<ProjectDoc> {
  const owner = await seedUser('cowner');
  return seedProject(await seedTeam(owner), owner, { name: 'My App!' });
}

describe.skipIf(!mongoUp)('containers (Docker stubbed)', () => {
  let docker: (name: string) => MockInstance;
  let nextId = 0;

  beforeAll(async () => {
    await connectTestDb();
  });
  afterAll(async () => {
    await closeDB();
  });

  beforeEach(() => {
    portManager.reset();
    docker = stubAllDocker();
    docker('getContainerIdByName').mockResolvedValue(null);
    docker('createPoolContainer').mockImplementation(async (type: string, containerName: string, hostPort: number) => ({
      containerId: `ctr-${++nextId}-${randomUUID().slice(0, 8)}`,
      containerName,
      type,
      hostPort,
      internalPorts: [3000],
      imageName: `codex-${type}:latest`,
    }));
    for (const ok of ['assignContainerToProject', 'warmupContainer', 'setRestartPolicy', 'pauseContainer', 'unpauseContainer', 'startContainer', 'stopContainer', 'syncContainerToHost']) {
      docker(ok).mockResolvedValue(undefined);
    }
    docker('removeContainer').mockResolvedValue(true);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('assignment', () => {
    it('creates a container on demand and records it on the mapping and the project', async () => {
      const project = await newProject();

      const details = await containerService.assignContainer(project.projectId, 'nodejs', project.teamId);

      expect(details).toMatchObject({ type: 'nodejs', status: 'running', internalPort: 3000 });
      expect(docker('createPoolContainer')).toHaveBeenCalledWith('nodejs', expect.stringMatching(/^codex-my-app-[a-z0-9]{6}-nodejs$/), details.hostPort);
      expect(portManager.isAllocated(details.hostPort as number)).toBe(true);

      expect(await Models.containerMappings().findOne({ projectId: project.projectId })).toMatchObject({
        containerId: details.containerId,
        teamId: project.teamId,
        status: 'active',
        hostPort: details.hostPort,
      });
      expect((await Models.projects().findOne({ projectId: project.projectId }))?.container).toMatchObject({
        containerId: details.containerId,
        status: 'running',
        hostPort: details.hostPort,
        internalPort: 3000,
        error: null,
      });
      docker('getContainerStatus').mockResolvedValue('running');
      expect(await containerService.getProjectContainer(project.projectId)).toMatchObject({ containerId: details.containerId });
    });

    it('reuses the project’s container instead of creating a second one', async () => {
      const project = await newProject();
      const first = await containerService.assignContainer(project.projectId, 'nodejs', project.teamId);

      docker('getContainerStatus').mockResolvedValue('running');
      const again = await containerService.assignContainer(project.projectId, 'nodejs', project.teamId);

      expect(again.containerId).toBe(first.containerId);
      expect(again.hostPort).toBe(first.hostPort);
      expect(docker('createPoolContainer')).toHaveBeenCalledTimes(1);
      expect(await Models.containerMappings().countDocuments({ projectId: project.projectId })).toBe(1);
    });

    it('gives every project its own container and host port', async () => {
      const projects = await Promise.all([newProject(), newProject(), newProject(), newProject(), newProject()]);
      const details = await Promise.all(
        projects.map((p) => containerService.assignContainer(p.projectId, 'nodejs', p.teamId)),
      );
      expect(new Set(details.map((d) => d.containerId)).size).toBe(5);
      expect(new Set(details.map((d) => d.hostPort)).size).toBe(5);
    });

    it('recreates the container when Docker no longer has it', async () => {
      const project = await newProject();
      const first = await containerService.assignContainer(project.projectId, 'nodejs', project.teamId);

      docker('getContainerStatus').mockResolvedValue(null);
      const second = await containerService.assignContainer(project.projectId, 'nodejs', project.teamId);

      expect(second.containerId).not.toBe(first.containerId);
      const mappings = await Models.containerMappings().find({ projectId: project.projectId }).toArray();
      expect(mappings.map((m) => m.containerId)).toEqual([second.containerId]);
    });

    it('cleans up after a failed start: port released, orphan removed, no mapping left', async () => {
      const project = await newProject();
      docker('warmupContainer').mockRejectedValue(new Error('warmup exploded'));

      await expect(containerService.assignContainer(project.projectId, 'nodejs', project.teamId)).rejects.toThrow();

      const created = await docker('createPoolContainer').mock.results[0]?.value;
      expect(docker('removeContainer')).toHaveBeenCalledWith(created.containerId, true);
      expect(portManager.isAllocated(created.hostPort)).toBe(false);
      expect(await Models.containerMappings().countDocuments({ projectId: project.projectId })).toBe(0);
    });
  });

  describe('lifecycle', () => {
    it('pauses a running container (after syncing files) and resumes it when the project reopens', async () => {
      const project = await newProject();
      const { containerId } = await containerService.assignContainer(project.projectId, 'nodejs', project.teamId);

      docker('getContainerStatus').mockResolvedValue('running');
      await containerService.stopContainer(project.projectId); // pause = true
      expect(docker('syncContainerToHost')).toHaveBeenCalledWith(containerId, containerService.getProjectPath(project.projectId, project.teamId));
      expect(docker('pauseContainer')).toHaveBeenCalledWith(containerId);
      expect(docker('stopContainer')).not.toHaveBeenCalled();
      expect((await Models.containerMappings().findOne({ containerId }))?.status).toBe('paused');
      expect((await Models.projects().findOne({ projectId: project.projectId }))?.container?.status).toBe('paused');

      docker('getContainerStatus').mockResolvedValue('paused');
      const resumed = await containerService.startContainer(project.projectId);
      expect(resumed).toMatchObject({ containerId, status: 'running' });
      expect(docker('unpauseContainer')).toHaveBeenCalledWith(containerId);
      expect((await Models.containerMappings().findOne({ containerId }))?.status).toBe('active');
      expect((await Models.projects().findOne({ projectId: project.projectId }))?.container?.status).toBe('running');
    });

    it('hard-stops without syncing and disables the restart policy', async () => {
      const project = await newProject();
      const { containerId } = await containerService.assignContainer(project.projectId, 'nodejs', project.teamId);

      docker('getContainerStatus').mockResolvedValue('running');
      await containerService.stopContainer(project.projectId, false);

      expect(docker('syncContainerToHost')).not.toHaveBeenCalled();
      expect(docker('setRestartPolicy')).toHaveBeenCalledWith(containerId, 'no');
      expect(docker('stopContainer')).toHaveBeenCalledWith(containerId);
      expect((await Models.containerMappings().findOne({ containerId }))?.status).toBe('stopped');

      // Reopening starts the stopped container again rather than creating a new one.
      docker('getContainerStatus').mockResolvedValue('exited');
      expect((await containerService.startContainer(project.projectId)).containerId).toBe(containerId);
      expect(docker('startContainer')).toHaveBeenCalledWith(containerId);
      expect(docker('createPoolContainer')).toHaveBeenCalledTimes(1);
    });

    it('removes the container, its mapping and its port when the project is deleted', async () => {
      const project = await newProject();
      const { containerId, hostPort } = await containerService.assignContainer(project.projectId, 'nodejs', project.teamId);

      await containerService.releaseContainer(project.projectId, false);

      expect(docker('removeContainer')).toHaveBeenCalledWith(containerId, true);
      expect(portManager.isAllocated(hostPort as number)).toBe(false);
      expect(await Models.containerMappings().countDocuments({ projectId: project.projectId })).toBe(0);
      expect((await Models.projects().findOne({ projectId: project.projectId }))?.container).toMatchObject({
        containerId: null,
        status: 'removed',
      });
    });
  });

  describe('idle check (AUDIT-027)', () => {
    const ago = (ms: number) => new Date(Date.now() - ms);

    it('pauses idle project containers, but never one with a live session', async () => {
      const [idle, busy, fresh] = await Promise.all([newProject(), newProject(), newProject()]);
      const ids = new Map<string, string>();
      for (const project of [idle, busy, fresh]) {
        ids.set(project.projectId, (await containerService.assignContainer(project.projectId, 'nodejs', project.teamId)).containerId);
      }
      const stale = ago(containerIdleCheck.idleTimeout + 60_000);
      await Models.containerMappings().updateMany(
        { projectId: { $in: [idle.projectId, busy.projectId] } },
        { $set: { lastActivity: stale } },
      );
      await Models.sessions().insertOne({
        socketId: `sock-${randomUUID()}`,
        userId: busy.createdBy,
        teamId: busy.teamId,
        projectId: busy.projectId,
        activeFiles: [],
        connectedAt: new Date(),
        lastActivity: new Date(),
      });
      docker('getContainerStatus').mockResolvedValue('running');

      await containerIdleCheck.run();

      const status = async (project: ProjectDoc) =>
        (await Models.containerMappings().findOne({ projectId: project.projectId }))?.status;
      expect(await status(idle)).toBe('paused');
      expect(await status(busy)).toBe('active');
      expect(await status(fresh)).toBe('active');
      expect(docker('pauseContainer')).toHaveBeenCalledWith(ids.get(idle.projectId));
      expect(docker('pauseContainer')).not.toHaveBeenCalledWith(ids.get(busy.projectId));
      // The busy container's idle clock is restarted.
      const busyMapping = await Models.containerMappings().findOne({ projectId: busy.projectId });
      expect(busyMapping?.lastActivity.getTime()).toBeGreaterThan(stale.getTime());
    });

    it('stops containers that stayed paused past the pause timeout', async () => {
      const project = await newProject();
      const { containerId } = await containerService.assignContainer(project.projectId, 'nodejs', project.teamId);
      await Models.containerMappings().updateOne(
        { containerId },
        { $set: { status: 'paused', lastActivity: ago(containerIdleCheck.pauseTimeout + 60_000) } },
      );
      docker('getContainerStatus').mockResolvedValue('paused');

      await containerIdleCheck.run();

      expect(docker('unpauseContainer')).toHaveBeenCalledWith(containerId); // a paused container cannot be stopped
      expect(docker('stopContainer')).toHaveBeenCalledWith(containerId);
      expect((await Models.projects().findOne({ projectId: project.projectId }))?.container?.status).toBe('stopped');
    });
  });

  describe('port allocation', () => {
    it('hands out unique ports, also under concurrency, and reuses a released one', async () => {
      const ports = await Promise.all(Array.from({ length: 8 }, () => portManager.allocatePort()));
      expect(new Set(ports).size).toBe(8);
      for (const port of ports) {
        expect(port).toBeGreaterThanOrEqual(portManager.portRangeStart);
        expect(port).toBeLessThanOrEqual(portManager.portRangeEnd);
      }

      const released = Math.min(...ports);
      portManager.releasePort(released);
      expect(portManager.isAllocated(released)).toBe(false);
      expect(await portManager.allocatePort()).toBe(released);

      portManager.releasePort(null); // nullable DB field — ignored, must not throw
    });

    it('reserves the ports of containers recorded in the database on startup', async () => {
      const project = await newProject();
      const { hostPort } = await containerService.assignContainer(project.projectId, 'nodejs', project.teamId);

      portManager.reset(); // simulated server restart
      await portManager.initialize();

      expect(portManager.isAllocated(hostPort as number)).toBe(true);
      expect(await portManager.allocatePort()).not.toBe(hostPort);
    });
  });
});

// Real daemon, real images. Opt-in: RUN_DOCKER_TESTS=1 npx vitest run tests/integration/container.test.ts
describe.skipIf(!mongoUp || !dockerTests)('containers (real Docker, RUN_DOCKER_TESTS=1)', () => {
  let project: ProjectDoc;

  beforeAll(async () => {
    await connectTestDb();
    portManager.reset();
    project = await newProject();
  });
  afterAll(async () => {
    await containerService.releaseContainer(project.projectId, false).catch(() => undefined);
    await closeDB();
  });

  it('creates, execs in, pauses, resumes and removes a project container', { timeout: 180_000 }, async () => {
    expect(await DockerUtils.isDockerAvailable()).toBe(true);

    const created = await containerService.assignContainer(project.projectId, 'nodejs', project.teamId);
    expect(await DockerUtils.getContainerStatus(created.containerId)).toBe('running');

    const exec = await containerService.execInContainer(project.projectId, 'echo codex-ok');
    expect(exec.stdout).toContain('codex-ok');

    await containerService.stopContainer(project.projectId, true);
    expect(await DockerUtils.getContainerStatus(created.containerId)).toBe('paused');

    const resumed = await containerService.startContainer(project.projectId);
    expect(resumed.containerId).toBe(created.containerId);
    expect(await DockerUtils.getContainerStatus(created.containerId)).toBe('running');

    await containerService.releaseContainer(project.projectId, false);
    expect(await DockerUtils.getContainerStatus(created.containerId)).toBeNull();
    expect(await Models.containerMappings().countDocuments({ projectId: project.projectId })).toBe(0);
  });
});
