/**
 * In-process load smoke test (replaces the axios script in
 * tests/load/containerLoad.test.js, which needed a running server and a
 * container pool). Simulates many users working at once and checks that the
 * API stays correct under concurrency — no cross-tenant leaks, no lost writes.
 *
 * Tunables: CONCURRENT_USERS (default 25), PROJECTS_PER_USER (default 2).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { App } from '../../src/app';
import containerService from '../../src/services/containerService';
import { mongoUp, seedUser, startApp, stopApp } from '../helpers';

const USERS = Number.parseInt(process.env.CONCURRENT_USERS || '', 10) || 25;
const PROJECTS_PER_USER = Number.parseInt(process.env.PROJECTS_PER_USER || '', 10) || 2;

describe.skipIf(!mongoUp)('API under concurrent load', () => {
  let app: App;

  beforeAll(async () => {
    app = await startApp();
    // Container creation is exercised in container.test.ts; here it would only measure Docker.
    vi.spyOn(containerService, 'assignContainer').mockRejectedValue(new Error('containers disabled in load test'));
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    await stopApp(app);
  });

  it(`${USERS} users each create a team and ${PROJECTS_PER_USER} projects concurrently and see only their own`, async () => {
    const users = await Promise.all(Array.from({ length: USERS }, (_, i) => seedUser(`load${i}`)));
    const started = performance.now();

    const results = await Promise.all(
      users.map(async (user) => {
        const team = await app.inject({ method: 'POST', url: '/api/teams', headers: user.auth, payload: { name: `Team ${user.username}` } });
        expect(team.statusCode).toBe(201);
        const { teamId } = team.json().team;

        const created = await Promise.all(
          Array.from({ length: PROJECTS_PER_USER }, (_, n) =>
            app.inject({ method: 'POST', url: '/api/projects', headers: user.auth, payload: { name: `p${n}`, teamId } }),
          ),
        );
        for (const res of created) expect(res.statusCode).toBe(201);

        const list = await app.inject({ method: 'GET', url: '/api/projects', headers: user.auth });
        expect(list.statusCode).toBe(200);
        return { teamId, projects: list.json().projects as Array<{ projectId: string; teamId: string }> };
      }),
    );

    const elapsed = performance.now() - started;
    const allProjectIds = results.flatMap((r) => r.projects.map((p) => p.projectId));
    for (const { teamId, projects } of results) {
      expect(projects).toHaveLength(PROJECTS_PER_USER);
      expect(projects.every((p) => p.teamId === teamId)).toBe(true); // tenant isolation
    }
    expect(new Set(allProjectIds).size).toBe(USERS * PROJECTS_PER_USER);

    // Concurrent $push of project ids must not lose updates.
    const team = await app.inject({ method: 'GET', url: `/api/teams/${results[0]?.teamId}`, headers: users[0]?.auth });
    expect(team.json().team.projects).toHaveLength(PROJECTS_PER_USER);

    const requests = USERS * (2 + PROJECTS_PER_USER);
    console.info(`[load] ${requests} requests in ${elapsed.toFixed(0)}ms (${((requests / elapsed) * 1000).toFixed(0)} req/s)`);
  });
});
