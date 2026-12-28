/**
 * HTTP integration tests — the real Fastify app via app.inject(), against the
 * throwaway MongoDB. No Docker: projects are seeded without a container, and
 * the one route that would create a container has that call stubbed.
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { App } from '../../src/app';
import { Models } from '../../src/models';
import containerService from '../../src/services/containerService';
import { JSON_HEADERS, mongoUp, seedProject, seedTeam, seedUser, startApp, stopApp, type SeededUser } from '../helpers';

describe.skipIf(!mongoUp)('HTTP API', () => {
  let app: App;

  beforeAll(async () => {
    app = await startApp();
  });
  afterAll(async () => {
    await stopApp(app);
  });

  describe('platform', () => {
    it('GET /health returns the minimal public payload (AUDIT-031)', async () => {
      const res = await app.inject({ method: 'GET', url: '/health' });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(Object.keys(body).sort()).toEqual(['status', 'timestamp']);
      expect(body.status).toBe('ok');
    });

    it('GET /api/admin/health is admin-only', async () => {
      const user = await seedUser('plain');
      expect((await app.inject({ method: 'GET', url: '/api/admin/health' })).statusCode).toBe(401);
      const res = await app.inject({ method: 'GET', url: '/api/admin/health', headers: user.auth });
      expect(res.statusCode).toBe(403);
      expect(res.json()).toEqual({ error: 'Admin access required' });
    });

    it('unknown routes get the JSON 404 shape', async () => {
      const res = await app.inject({ method: 'GET', url: '/api/nope/nothing?x=1' });
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: 'Not found', code: 'ROUTE_NOT_FOUND', path: '/api/nope/nothing' });
    });

    it('GET /docs/json serves an OpenAPI document covering the API', async () => {
      const res = await app.inject({ method: 'GET', url: '/docs/json' });
      expect(res.statusCode).toBe(200);
      const doc = res.json();
      expect(doc.openapi).toMatch(/^3\./);
      expect(doc.info.title).toBe('CodeX API');
      expect(Object.keys(doc.paths)).toEqual(
        expect.arrayContaining(['/api/auth/login', '/api/teams/{teamId}', '/api/projects/{projectId}', '/api/rtc/ice-servers']),
      );
    });

    it('malformed JSON is a 400, not a 500', async () => {
      const res = await app.inject({ method: 'POST', url: '/api/auth/login', headers: JSON_HEADERS, payload: '{"email":' });
      expect(res.statusCode).toBe(400);
      expect(res.json().error).toBeTypeOf('string');
    });
  });

  describe('auth', () => {
    const creds = { email: 'Ada.Lovelace@Example.com', username: 'ada_lovelace', password: 'correct horse' };
    let token = '';

    it('registers, then logs in, then resolves /me', async () => {
      const reg = await app.inject({ method: 'POST', url: '/api/auth/register', payload: creds });
      expect(reg.statusCode).toBe(201);
      const registered = reg.json();
      expect(registered).toMatchObject({
        message: 'User registered successfully',
        user: { email: 'ada.lovelace@example.com', username: 'ada_lovelace' },
      });
      expect(registered.token).toBeTypeOf('string');
      expect(registered.user.userId).toBeTypeOf('string');

      // Stored hashed, never in clear.
      const stored = await Models.users().findOne({ userId: registered.user.userId });
      expect(stored?.passwordHash).toMatch(/^\$2[aby]\$/);

      const login = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { email: creds.email, password: creds.password },
      });
      expect(login.statusCode).toBe(200);
      expect(login.json()).toMatchObject({ message: 'Login successful', user: registered.user });
      token = login.json().token;

      const me = await app.inject({ method: 'GET', url: '/api/auth/me', headers: { authorization: `Bearer ${token}` } });
      expect(me.statusCode).toBe(200);
      expect(me.json().user).toMatchObject(registered.user);
      expect(me.json().user).not.toHaveProperty('passwordHash');
    });

    it('rejects a duplicate email / username with 409 and the offending field', async () => {
      const sameEmail = await app.inject({
        method: 'POST',
        url: '/api/auth/register',
        payload: { ...creds, username: 'someone_else' },
      });
      expect(sameEmail.statusCode).toBe(409);
      expect(sameEmail.json()).toEqual({ error: 'User already exists', field: 'email' });

      const sameName = await app.inject({
        method: 'POST',
        url: '/api/auth/register',
        payload: { ...creds, email: 'other@example.com' },
      });
      expect(sameName.statusCode).toBe(409);
      expect(sameName.json()).toEqual({ error: 'User already exists', field: 'username' });
    });

    it('answers bad credentials identically for a wrong password and an unknown email (AUDIT-016)', async () => {
      const wrongPassword = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { email: creds.email, password: 'wrong' },
      });
      const unknownEmail = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { email: 'nobody@example.com', password: 'wrong' },
      });
      for (const res of [wrongPassword, unknownEmail]) {
        expect(res.statusCode).toBe(401);
        expect(res.json()).toEqual({ error: 'Invalid credentials' });
      }
    });

    it('renders schema failures as { error, code, errors[] }', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/register',
        payload: { email: 'not-an-email', username: 'valid_name', password: 'long enough' },
      });
      expect(res.statusCode).toBe(400);
      const body = res.json();
      expect(body.code).toBe('VALIDATION_ERROR');
      expect(body.error).toMatch(/^Validation failed: email /);
      expect(body.errors[0]).toMatchObject({ type: 'field', path: 'email', location: 'body' });
      expect(body.errors[0].msg).toBeTypeOf('string');

      // Missing property → path is the missing field's name.
      const missing = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'a@b.co' } });
      expect(missing.statusCode).toBe(400);
      expect(missing.json().errors[0]).toMatchObject({ path: 'password', location: 'body' });
    });

    it('401s without / with a bad token', async () => {
      const none = await app.inject({ method: 'GET', url: '/api/auth/me' });
      expect(none.statusCode).toBe(401);
      expect(none.json()).toEqual({ error: 'No token provided' });

      const garbage = await app.inject({ method: 'GET', url: '/api/auth/me', headers: { authorization: 'Bearer not.a.jwt' } });
      expect(garbage.statusCode).toBe(401);
      expect(garbage.json()).toEqual({ error: 'Invalid token' });
    });

    it('authenticates before validating: an unauthenticated invalid body is 401, not 400', async () => {
      const cases = [
        { method: 'POST', url: '/api/teams', payload: { name: 42 } },
        { method: 'POST', url: '/api/projects', payload: {} },
        { method: 'PATCH', url: '/api/projects/whatever', payload: { status: 'bogus' } },
        { method: 'POST', url: '/api/teams/whatever/members', payload: { userEmail: 'nope' } },
      ] as const;
      for (const request of cases) {
        const res = await app.inject(request);
        expect(res.statusCode, `${request.method} ${request.url}`).toBe(401);
      }
      // …even when the body is not parseable at all.
      const broken = await app.inject({ method: 'POST', url: '/api/teams', headers: JSON_HEADERS, payload: '{oops' });
      expect(broken.statusCode).toBe(401);
    });

    it('rate-limits login per IP: the 11th attempt in a minute is 429 with Retry-After (AUDIT-018)', async () => {
      const attempt = () =>
        app.inject({
          method: 'POST',
          url: '/api/auth/login',
          remoteAddress: '203.0.113.7', // own bucket — does not starve the other tests
          payload: { email: 'nobody@example.com', password: 'x' },
        });
      for (let i = 0; i < 10; i++) expect((await attempt()).statusCode).toBe(401);

      const limited = await attempt();
      expect(limited.statusCode).toBe(429);
      expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
      expect(limited.json()).toMatchObject({ error: 'Too many requests', code: 'RATE_LIMIT_EXCEEDED' });
      expect(limited.json().retryAfter).toBeGreaterThan(0);

      // A different client is unaffected.
      const other = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        remoteAddress: '203.0.113.8',
        payload: { email: 'nobody@example.com', password: 'x' },
      });
      expect(other.statusCode).toBe(401);
    });
  });

  describe('teams', () => {
    let owner: SeededUser;
    let member: SeededUser;
    let outsider: SeededUser;
    let teamId = '';

    beforeAll(async () => {
      [owner, member, outsider] = await Promise.all([seedUser('owner'), seedUser('member'), seedUser('outsider')]);
    });

    it('creates a team with the caller as hydrated owner', async () => {
      const res = await app.inject({ method: 'POST', url: '/api/teams', headers: owner.auth, payload: { name: '  Rocket Team  ' } });
      expect(res.statusCode).toBe(201);
      const { team, message } = res.json();
      expect(message).toBe('Team created successfully');
      expect(team).toMatchObject({ name: 'Rocket Team', projects: [] });
      expect(team.members).toHaveLength(1);
      expect(team.members[0]).toMatchObject({
        userId: owner.userId,
        role: 'owner',
        username: owner.username,
        email: owner.email,
      });
      teamId = team.teamId;

      const tooShort = await app.inject({ method: 'POST', url: '/api/teams', headers: owner.auth, payload: { name: ' ab ' } });
      expect(tooShort.statusCode).toBe(400);
      expect(tooShort.json()).toMatchObject({ error: 'Team name must be 3-50 characters', code: 'VALIDATION_ERROR' });
    });

    it('lists only the teams the caller belongs to', async () => {
      const mine = await app.inject({ method: 'GET', url: '/api/teams', headers: owner.auth });
      expect(mine.json().teams.map((t: { teamId: string }) => t.teamId)).toEqual([teamId]);

      const theirs = await app.inject({ method: 'GET', url: '/api/teams', headers: outsider.auth });
      expect(theirs.json()).toEqual({ teams: [] });
    });

    it('hides a team from non-members (403) and 404s an unknown team', async () => {
      const ok = await app.inject({ method: 'GET', url: `/api/teams/${teamId}`, headers: owner.auth });
      expect(ok.statusCode).toBe(200);
      expect(ok.json().team.teamId).toBe(teamId);

      const forbidden = await app.inject({ method: 'GET', url: `/api/teams/${teamId}`, headers: outsider.auth });
      expect(forbidden.statusCode).toBe(403);
      expect(forbidden.json()).toEqual({ error: 'Not a team member' });

      const missing = await app.inject({ method: 'GET', url: '/api/teams/does-not-exist', headers: owner.auth });
      expect(missing.statusCode).toBe(404);
    });

    it('lets an admin add members; unknown emails are a silent no-op (AUDIT-017)', async () => {
      const added = await app.inject({
        method: 'POST',
        url: `/api/teams/${teamId}/members`,
        headers: owner.auth,
        payload: { userEmail: member.email },
      });
      expect(added.statusCode).toBe(200);
      expect(added.json()).toEqual({
        message: 'Member added successfully',
        member: { userId: member.userId, username: member.username, email: member.email, role: 'member' },
      });

      const again = await app.inject({
        method: 'POST',
        url: `/api/teams/${teamId}/members`,
        headers: owner.auth,
        payload: { userEmail: member.email },
      });
      expect(again.statusCode).toBe(409);

      const ghost = await app.inject({
        method: 'POST',
        url: `/api/teams/${teamId}/members`,
        headers: owner.auth,
        payload: { userEmail: 'ghost@nowhere.example' },
      });
      expect(ghost.statusCode).toBe(200);
      expect(ghost.json()).toEqual({ message: 'Invitation processed', member: null });

      // The new member can now read the team…
      const view = await app.inject({ method: 'GET', url: `/api/teams/${teamId}`, headers: member.auth });
      expect(view.statusCode).toBe(200);
      expect(view.json().team.members).toHaveLength(2);
    });

    it('keeps admin operations away from plain members and outsiders', async () => {
      for (const who of [member, outsider]) {
        const rename = await app.inject({ method: 'PATCH', url: `/api/teams/${teamId}`, headers: who.auth, payload: { name: 'Hijacked' } });
        const invite = await app.inject({
          method: 'POST',
          url: `/api/teams/${teamId}/members`,
          headers: who.auth,
          payload: { userEmail: outsider.email },
        });
        const kick = await app.inject({ method: 'DELETE', url: `/api/teams/${teamId}/members/${owner.userId}`, headers: who.auth });
        for (const res of [rename, invite, kick]) {
          expect(res.statusCode).toBe(403);
          expect(res.json()).toEqual({ error: 'Admin access required' });
        }
      }
      expect((await Models.teams().findOne({ teamId }))?.name).toBe('Rocket Team');
    });

    it('renames the team, protects the owner, and removes a member', async () => {
      const renamed = await app.inject({ method: 'PATCH', url: `/api/teams/${teamId}`, headers: owner.auth, payload: { name: 'Renamed Team' } });
      expect(renamed.statusCode).toBe(200);
      expect(renamed.json().team.name).toBe('Renamed Team');

      const kickOwner = await app.inject({ method: 'DELETE', url: `/api/teams/${teamId}/members/${owner.userId}`, headers: owner.auth });
      expect(kickOwner.statusCode).toBe(403);
      expect(kickOwner.json()).toEqual({ error: 'Cannot remove team owner' });

      // The web client sends Content-Type: application/json on body-less DELETEs too.
      const kick = await app.inject({
        method: 'DELETE',
        url: `/api/teams/${teamId}/members/${member.userId}`,
        headers: { ...owner.auth, ...JSON_HEADERS },
      });
      expect(kick.statusCode).toBe(200);
      expect(kick.json()).toEqual({ message: 'Member removed successfully' });

      const view = await app.inject({ method: 'GET', url: `/api/teams/${teamId}`, headers: member.auth });
      expect(view.statusCode).toBe(403);
    });
  });

  describe('projects', () => {
    let owner: SeededUser;
    let member: SeededUser;
    let outsider: SeededUser;
    let teamId = '';
    let projectId = '';

    beforeAll(async () => {
      [owner, member, outsider] = await Promise.all([seedUser('powner'), seedUser('pmember'), seedUser('poutsider')]);
      const team = await seedTeam(owner, [[member, 'member']]);
      teamId = team.teamId;
      projectId = (await seedProject(team, owner, { name: 'Seeded', notes: '# hello' })).projectId;
    });

    it('creates a project for a team member; a container failure is reported, not fatal', async () => {
      // The seam: container assignment is the only Docker-touching step and the
      // route already tolerates its failure.
      const assign = vi
        .spyOn(containerService, 'assignContainer')
        .mockRejectedValue(new Error('Docker is not available (test)'));
      try {
        const res = await app.inject({
          method: 'POST',
          url: '/api/projects',
          headers: member.auth,
          payload: { name: '  API server ', teamId, type: 'nodejs' },
        });
        expect(res.statusCode).toBe(201);
        const { project, container, message } = res.json();
        expect(message).toBe('Project created');
        expect(container).toBeNull();
        expect(project).toMatchObject({
          name: 'API server',
          type: 'nodejs',
          teamId,
          createdBy: member.userId,
          container: { containerId: null, status: 'error', error: 'Docker is not available (test)' },
        });
        expect(assign).toHaveBeenCalledWith(project.projectId, 'nodejs', teamId);

        const stored = await Models.projects().findOne({ projectId: project.projectId });
        expect(stored?.container).toMatchObject({ status: 'error', error: 'Docker is not available (test)' });
        expect((await Models.teams().findOne({ teamId }))?.projects).toContain(project.projectId);
      } finally {
        assign.mockRestore();
      }
    });

    it('refuses creation for non-members, unknown teams and unsupported types — before any container work', async () => {
      const assign = vi.spyOn(containerService, 'assignContainer');
      try {
        const forbidden = await app.inject({ method: 'POST', url: '/api/projects', headers: outsider.auth, payload: { name: 'x', teamId } });
        expect(forbidden.statusCode).toBe(403);
        expect(forbidden.json()).toEqual({ error: 'Not a team member' });

        const noTeam = await app.inject({ method: 'POST', url: '/api/projects', headers: owner.auth, payload: { name: 'x', teamId: 'nope' } });
        expect(noTeam.statusCode).toBe(404);

        const badType = await app.inject({
          method: 'POST',
          url: '/api/projects',
          headers: owner.auth,
          payload: { name: 'x', teamId, type: 'cobol-on-rails' },
        });
        expect(badType.statusCode).toBe(400);
        expect(badType.json().code).toBe('VALIDATION_ERROR');

        const blank = await app.inject({ method: 'POST', url: '/api/projects', headers: owner.auth, payload: { name: '   ', teamId } });
        expect(blank.statusCode).toBe(400);

        expect(assign).not.toHaveBeenCalled();
      } finally {
        assign.mockRestore();
      }
    });

    it('lists projects of the caller’s teams only, with activity fields', async () => {
      const mine = await app.inject({ method: 'GET', url: '/api/projects', headers: member.auth });
      expect(mine.statusCode).toBe(200);
      const seeded = mine.json().projects.find((p: { projectId: string }) => p.projectId === projectId);
      expect(seeded).toMatchObject({
        name: 'Seeded',
        teamId,
        container: { status: 'not-assigned' },
        activeSessionCount: 0,
        activeTeammateCount: 0,
        canForceStop: false,
      });

      const theirs = await app.inject({ method: 'GET', url: '/api/projects', headers: outsider.auth });
      expect(theirs.json()).toEqual({ projects: [] });
    });

    it('GET /:projectId — member 200, non-member 403, unknown 404', async () => {
      const ok = await app.inject({ method: 'GET', url: `/api/projects/${projectId}`, headers: member.auth });
      expect(ok.statusCode).toBe(200);
      expect(ok.json().project).toMatchObject({ projectId, name: 'Seeded', notes: '# hello' });

      const forbidden = await app.inject({ method: 'GET', url: `/api/projects/${projectId}`, headers: outsider.auth });
      expect(forbidden.statusCode).toBe(403);
      expect(forbidden.json()).toEqual({ error: 'No access to this project' });

      const missing = await app.inject({ method: 'GET', url: '/api/projects/nope', headers: member.auth });
      expect(missing.statusCode).toBe(404);
      expect(missing.json()).toEqual({ error: 'Project not found' });
    });

    it('PATCH validates status (AUDIT-024) and is closed to non-members', async () => {
      const ok = await app.inject({
        method: 'PATCH',
        url: `/api/projects/${projectId}`,
        headers: member.auth,
        payload: { name: ' Renamed ', notes: 'new notes' },
      });
      expect(ok.statusCode).toBe(200);
      expect(ok.json().project).toMatchObject({ name: 'Renamed', notes: 'new notes' });

      const bogus = await app.inject({ method: 'PATCH', url: `/api/projects/${projectId}`, headers: member.auth, payload: { status: 'on-fire' } });
      expect(bogus.statusCode).toBe(400);
      expect(bogus.json().code).toBe('VALIDATION_ERROR');

      const empty = await app.inject({ method: 'PATCH', url: `/api/projects/${projectId}`, headers: member.auth, payload: {} });
      expect(empty.statusCode).toBe(400);
      expect(empty.json()).toEqual({ error: 'No updatable fields provided' });

      const forbidden = await app.inject({ method: 'PATCH', url: `/api/projects/${projectId}`, headers: outsider.auth, payload: { name: 'pwned' } });
      expect(forbidden.statusCode).toBe(403);
      expect((await Models.projects().findOne({ projectId }))?.name).toBe('Renamed');
    });

    it('an empty-body POST with Content-Type: application/json is parsed as {} (no 400)', async () => {
      // No container mapping exists, so the service returns without touching Docker.
      const res = await app.inject({
        method: 'POST',
        url: `/api/projects/${projectId}/container/stop`,
        headers: { ...member.auth, ...JSON_HEADERS },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ message: 'Container paused', status: 'paused' });
    });

    it('file routes refuse paths outside the project and non-members', async () => {
      const escape = await app.inject({
        method: 'GET',
        url: `/api/files/${projectId}/read`,
        query: { filepath: '/etc/passwd' },
        headers: member.auth,
      });
      expect(escape.statusCode).toBe(403);
      expect(escape.json()).toEqual({ error: 'Invalid file path: access denied' });

      const forbidden = await app.inject({
        method: 'GET',
        url: `/api/files/${projectId}/read`,
        query: { filepath: 'index.js' },
        headers: outsider.auth,
      });
      expect(forbidden.statusCode).toBe(403);
      expect(forbidden.json()).toEqual({ error: 'No access to this project' });
    });

    it('file routes read the directory containers sync to (<base>/<teamId>/<projectId>)', async () => {
      const dir = path.join(process.env.PROJECTS_DIR ?? '', teamId, projectId);
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(path.join(dir, 'index.js'), 'hi');

      const tree = await app.inject({ method: 'GET', url: `/api/files/${projectId}/tree`, headers: member.auth });
      expect(tree.statusCode).toBe(200);
      expect(tree.json().tree).toEqual([expect.objectContaining({ name: 'index.js', type: 'file' })]);

      const read = await app.inject({
        method: 'GET',
        url: `/api/files/${projectId}/read`,
        query: { filepath: 'index.js' },
        headers: member.auth,
      });
      expect(read.statusCode).toBe(200);
      expect(read.json()).toMatchObject({ content: 'hi' });
    });

    it('only a team admin/owner may delete a project', async () => {
      const victim = await seedProject({ teamId, name: '', members: [], projects: [], createdAt: new Date(), lastActive: new Date() }, owner);

      const byMember = await app.inject({ method: 'DELETE', url: `/api/projects/${victim.projectId}`, headers: member.auth });
      expect(byMember.statusCode).toBe(403);
      expect(byMember.json()).toEqual({ error: 'Admin access required to delete project' });
      expect(await Models.projects().countDocuments({ projectId: victim.projectId })).toBe(1);

      const byOwner = await app.inject({ method: 'DELETE', url: `/api/projects/${victim.projectId}`, headers: owner.auth });
      expect(byOwner.statusCode).toBe(200);
      expect(await Models.projects().countDocuments({ projectId: victim.projectId })).toBe(0);
      expect((await Models.teams().findOne({ teamId }))?.projects).not.toContain(victim.projectId);
    });

    it('GET /api/rtc/ice-servers requires auth and returns STUN config', async () => {
      expect((await app.inject({ method: 'GET', url: '/api/rtc/ice-servers' })).statusCode).toBe(401);
      const res = await app.inject({ method: 'GET', url: '/api/rtc/ice-servers', headers: member.auth });
      expect(res.statusCode).toBe(200);
      expect(res.json().iceServers[0].urls.length).toBeGreaterThan(0);
    });
  });
});
