/**
 * Account / team / project additions: profile + password, leaving a team,
 * member roles, project download and the readiness probe.
 */
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { ObjectId } from 'mongodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { App } from '../../src/app';
import { Models } from '../../src/models';
import { generateToken } from '../../src/utils/jwt';
import { JSON_HEADERS, mongoUp, seedProject, seedTeam, seedUser, startApp, stopApp } from '../helpers';

describe.skipIf(!mongoUp)('Account, team and project additions', () => {
  let app: App;

  beforeAll(async () => {
    app = await startApp();
  });
  afterAll(async () => {
    await stopApp(app);
  });

  it('GET /ready reports the database and docker checks', async () => {
    const res = await app.inject({ method: 'GET', url: '/ready' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ready', checks: { database: true, docker: expect.any(Boolean) } });
  });

  it('exposes Content-Disposition to cross-origin clients', async () => {
    const res = await app.inject({ method: 'GET', url: '/health', headers: { origin: 'http://localhost:3000' } });
    expect(res.headers['access-control-expose-headers']).toBe('Content-Disposition');
  });

  describe('PATCH /api/auth/me', () => {
    const patch = (headers: Record<string, string>, username: string) =>
      app.inject({ method: 'PATCH', url: '/api/auth/me', headers: { ...JSON_HEADERS, ...headers }, payload: { username } });

    it('updates the (trimmed) username', async () => {
      const user = await seedUser('profile');
      const username = `renamed_${user.userId.slice(0, 8)}`;

      const res = await patch(user.auth, `  ${username} `);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({
        message: 'Profile updated',
        user: { userId: user.userId, email: user.email, username },
      });
      expect((await Models.users().findOne({ userId: user.userId }))?.username).toBe(username);
    });

    it('rejects a taken username, an out-of-range one and anonymous callers; keeping your own is fine', async () => {
      const user = await seedUser('profile');
      const other = await seedUser('taken');

      const conflict = await patch(user.auth, other.username);
      expect(conflict.statusCode).toBe(409);
      expect(conflict.json()).toEqual({ error: 'Username already taken' });

      expect((await patch(user.auth, user.username)).statusCode).toBe(200);
      expect((await patch(user.auth, ' ab ')).statusCode).toBe(400);
      expect((await patch({}, 'whoever')).statusCode).toBe(401);
    });

    it('lets only one of two concurrent claims on the same username win', async () => {
      const [a, b] = await Promise.all([seedUser('race'), seedUser('race')]);
      const username = `claimed_${a.userId.slice(0, 8)}`;

      const codes = (await Promise.all([patch(a.auth, username), patch(b.auth, username)])).map((r) => r.statusCode);
      expect(codes.sort()).toEqual([200, 409]);
      expect(await Models.users().countDocuments({ username })).toBe(1);
    });
  });

  describe('POST /api/auth/change-password', () => {
    it('swaps the password: the old one stops working, the new one logs in', async () => {
      const user = await seedUser('pw');
      await Models.users().updateOne(
        { userId: user.userId },
        { $set: { passwordHash: await bcrypt.hash('old-password', 4) } },
      );
      const change = (currentPassword: string, newPassword: string) =>
        app.inject({
          method: 'POST',
          url: '/api/auth/change-password',
          headers: { ...JSON_HEADERS, ...user.auth },
          payload: { currentPassword, newPassword },
        });
      const login = (password: string) =>
        app.inject({ method: 'POST', url: '/api/auth/login', headers: JSON_HEADERS, payload: { email: user.email, password } });

      const wrong = await change('not-the-password', 'new-password');
      expect(wrong.statusCode).toBe(401);
      expect(wrong.json()).toEqual({ error: 'Current password is incorrect' });

      expect((await change('old-password', 'short')).statusCode).toBe(400);

      const ok = await change('old-password', 'new-password');
      expect(ok.statusCode).toBe(200);
      expect(ok.json()).toEqual({ message: 'Password updated' });

      expect((await login('old-password')).statusCode).toBe(401);
      expect((await login('new-password')).statusCode).toBe(200);
    });
  });

  describe('POST /api/teams/:teamId/leave', () => {
    it('removes a member; the owner cannot leave; non-members are refused', async () => {
      const owner = await seedUser('owner');
      const member = await seedUser('member');
      const outsider = await seedUser('outsider');
      const team = await seedTeam(owner, [[member, 'member']]);
      const leave = (headers: Record<string, string>) =>
        app.inject({ method: 'POST', url: `/api/teams/${team.teamId}/leave`, headers });

      expect((await leave(outsider.auth)).statusCode).toBe(403);

      const ownerRes = await leave(owner.auth);
      expect(ownerRes.statusCode).toBe(400);
      expect(ownerRes.json()).toEqual({ error: 'Team owner cannot leave the team' });

      const res = await leave(member.auth);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ message: 'Left team' });

      const stored = await Models.teams().findOne({ teamId: team.teamId });
      expect(stored?.members.map((m) => m.userId)).toEqual([owner.userId]);
      expect((await leave(member.auth)).statusCode).toBe(403);
    });

    it('treats legacy ObjectId userIds like any other member (owner rule, removal, role change)', async () => {
      const legacyUser = async (label: string) => {
        const user = await seedUser(label);
        const oid = new ObjectId();
        await Models.users().updateOne({ userId: user.userId }, { $set: { userId: oid.toHexString() } });
        return { oid, auth: { authorization: `Bearer ${generateToken(oid.toHexString())}` } };
      };
      const owner = await legacyUser('owner');
      const member = await legacyUser('member');
      const teamId = randomUUID();
      await Models.teams().insertOne({
        teamId,
        name: 'legacy team',
        // Pre-migration documents stored the ObjectId itself.
        members: [
          { userId: owner.oid as unknown as string, role: 'owner', joinedAt: new Date() },
          { userId: member.oid as unknown as string, role: 'member', joinedAt: new Date() },
        ],
        projects: [],
        createdAt: new Date(),
        lastActive: new Date(),
      });
      const leave = (headers: Record<string, string>) =>
        app.inject({ method: 'POST', url: `/api/teams/${teamId}/leave`, headers });
      const roles = async () => (await Models.teams().findOne({ teamId }))?.members.map((m) => m.role);

      expect((await leave(owner.auth)).statusCode).toBe(400);

      const promote = await app.inject({
        method: 'PATCH',
        url: `/api/teams/${teamId}/members/${member.oid.toHexString()}`,
        headers: { ...JSON_HEADERS, ...owner.auth },
        payload: { role: 'admin' },
      });
      expect(promote.statusCode).toBe(200);
      expect(await roles()).toEqual(['owner', 'admin']);

      expect((await leave(member.auth)).statusCode).toBe(200);
      expect(await roles()).toEqual(['owner']);
    });
  });

  describe('PATCH /api/teams/:teamId/members/:userId', () => {
    it('lets an admin change roles, never the owner\'s, and refuses plain members', async () => {
      const owner = await seedUser('owner');
      const admin = await seedUser('admin');
      const member = await seedUser('member');
      const outsider = await seedUser('outsider');
      const team = await seedTeam(owner, [
        [admin, 'admin'],
        [member, 'member'],
      ]);
      const setRole = (headers: Record<string, string>, userId: string, role: string) =>
        app.inject({
          method: 'PATCH',
          url: `/api/teams/${team.teamId}/members/${userId}`,
          headers: { ...JSON_HEADERS, ...headers },
          payload: { role },
        });

      expect((await setRole(member.auth, admin.userId, 'member')).statusCode).toBe(403);

      const res = await setRole(admin.auth, member.userId, 'admin');
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({
        message: 'Member role updated',
        team: {
          teamId: team.teamId,
          members: expect.arrayContaining([
            expect.objectContaining({ userId: member.userId, role: 'admin', username: member.username }),
          ]),
        },
      });

      const ownerRes = await setRole(admin.auth, owner.userId, 'member');
      expect(ownerRes.statusCode).toBe(400);
      expect((await setRole(admin.auth, member.userId, 'owner')).statusCode).toBe(400);
      expect((await setRole(admin.auth, outsider.userId, 'admin')).statusCode).toBe(404);

      const stored = await Models.teams().findOne({ teamId: team.teamId });
      expect(stored?.members.map((m) => m.role)).toEqual(['owner', 'admin', 'admin']);
    });
  });

  describe('GET /api/projects/:projectId/download', () => {
    it('streams a gzip tarball of the project without dependency directories', async () => {
      const owner = await seedUser('owner');
      const outsider = await seedUser('outsider');
      const team = await seedTeam(owner);
      const project = await seedProject(team, owner, { name: 'My App (v2)' });
      const url = `/api/projects/${project.projectId}/download`;

      const missing = await app.inject({ method: 'GET', url, headers: owner.auth });
      expect(missing.statusCode).toBe(404);
      expect(missing.json()).toEqual({ error: 'Project files not found' });

      const dir = path.join(process.env.PROJECTS_DIR ?? '', team.teamId, project.projectId);
      await fs.mkdir(path.join(dir, 'src'), { recursive: true });
      await fs.mkdir(path.join(dir, 'node_modules', 'left-pad'), { recursive: true });
      await fs.writeFile(path.join(dir, 'src', 'index.js'), 'console.log("hi")');
      await fs.writeFile(path.join(dir, 'node_modules', 'left-pad', 'index.js'), '');

      expect((await app.inject({ method: 'GET', url, headers: outsider.auth })).statusCode).toBe(403);

      const res = await app.inject({ method: 'GET', url, headers: owner.auth });
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toBe('application/gzip');
      expect(res.headers['content-disposition']).toBe('attachment; filename="My_App__v2_.tar.gz"');
      expect([...res.rawPayload.subarray(0, 2)]).toEqual([0x1f, 0x8b]);

      const entries = execFileSync('tar', ['-tzf', '-'], { input: res.rawPayload }).toString();
      expect(entries).toContain('./src/index.js');
      expect(entries).not.toContain('node_modules');
    });
  });
});
