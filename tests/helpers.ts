import { randomUUID } from 'node:crypto';
import { inject } from 'vitest';
import { buildApp, type App } from '../src/app';
import { closeDB, connectDB } from '../src/config/database';
import { env } from '../src/config/env';
import { Models } from '../src/models';
import { generateToken } from '../src/utils/jwt';
import type { ProjectDoc, TeamDoc, TeamRole } from '../src/types/models';

/** False when the throwaway MongoDB (127.0.0.1:27018) is down → `describe.skipIf(!mongoUp)`. */
export const mongoUp: boolean = inject('mongoUp');
export const dockerTests = process.env.RUN_DOCKER_TESTS === '1';

export const JSON_HEADERS = { 'content-type': 'application/json' } as const;

export async function connectTestDb(): Promise<void> {
  // Belt and braces: refuse to run against anything but the throwaway instance.
  if (env.MONGODB_URI !== 'mongodb://127.0.0.1:27018' || env.MONGODB_DB_NAME !== 'codex_test') {
    throw new Error(`Refusing to run tests against ${env.MONGODB_DB_NAME}`);
  }
  await connectDB(1);
  await Models.initializeIndexes();
}

export async function startApp(): Promise<App> {
  await connectTestDb();
  const app = await buildApp();
  await app.ready();
  return app;
}

export async function stopApp(app: App | undefined): Promise<void> {
  await app?.close();
  await closeDB();
}

export interface SeededUser {
  userId: string;
  email: string;
  username: string;
  token: string;
  /** Authorization header for app.inject(). */
  auth: { authorization: string };
}

/** Inserts a user directly (register is rate-limited to 5/min and bcrypt is slow). */
export async function seedUser(label = 'user'): Promise<SeededUser> {
  const userId = randomUUID();
  const username = `${label}_${userId.slice(0, 8)}`;
  const email = `${username}@test.local`;
  await Models.users().insertOne({
    userId,
    email,
    username,
    passwordHash: 'not-a-real-hash',
    createdAt: new Date(),
    lastLogin: new Date(),
  });
  const token = generateToken(userId);
  return { userId, email, username, token, auth: { authorization: `Bearer ${token}` } };
}

export async function seedTeam(owner: SeededUser, members: Array<[SeededUser, TeamRole]> = []): Promise<TeamDoc> {
  const team: TeamDoc = {
    teamId: randomUUID(),
    name: `team-${randomUUID().slice(0, 8)}`,
    members: [[owner, 'owner'] as [SeededUser, TeamRole], ...members].map(([user, role]) => ({
      userId: user.userId,
      role,
      joinedAt: new Date(),
    })),
    projects: [],
    createdAt: new Date(),
    lastActive: new Date(),
  };
  await Models.teams().insertOne({ ...team });
  return team;
}

/** A project document with no container assigned — nothing in it makes the app call Docker. */
export async function seedProject(team: TeamDoc, createdBy: SeededUser, extra: Partial<ProjectDoc> = {}): Promise<ProjectDoc> {
  const project: ProjectDoc = {
    projectId: randomUUID(),
    name: `project-${randomUUID().slice(0, 8)}`,
    type: 'nodejs',
    teamId: team.teamId,
    createdBy: createdBy.userId,
    createdAt: new Date(),
    lastAccessed: new Date(),
    container: { containerId: null, status: 'not-assigned' },
    ...extra,
  };
  await Models.projects().insertOne({ ...project });
  await Models.teams().updateOne({ teamId: team.teamId }, { $push: { projects: project.projectId } });
  return project;
}
