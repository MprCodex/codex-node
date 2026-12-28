import type { Collection, Db } from 'mongodb';
import { getDB } from '../config/database';
import { env } from '../config/env';
import { createLogger } from '../utils/logger';
import type {
  ChatMessageDoc,
  ContainerEventDoc,
  ContainerMappingDoc,
  FileLockDoc,
  ProjectDoc,
  ProjectFileDoc,
  SessionDoc,
  TeamDoc,
  UserDoc,
} from '../types/models';

const log = createLogger('Models');

/** Typed collection accessors. Document shapes live in types/models.ts. */
export const Models = {
  getDB: (): Db => getDB(),

  users: (): Collection<UserDoc> => getDB().collection<UserDoc>('users'),
  teams: (): Collection<TeamDoc> => getDB().collection<TeamDoc>('teams'),
  projects: (): Collection<ProjectDoc> => getDB().collection<ProjectDoc>('projects'),
  fileLocks: (): Collection<FileLockDoc> => getDB().collection<FileLockDoc>('fileLocks'),
  sessions: (): Collection<SessionDoc> => getDB().collection<SessionDoc>('sessions'),
  /** Container-to-project mappings and lifecycle. */
  containerMappings: (): Collection<ContainerMappingDoc> =>
    getDB().collection<ContainerMappingDoc>('containerMappings'),
  projectFiles: (): Collection<ProjectFileDoc> => getDB().collection<ProjectFileDoc>('projectFiles'),
  containerEvents: (): Collection<ContainerEventDoc> =>
    getDB().collection<ContainerEventDoc>('containerEvents'),
  chatMessages: (): Collection<ChatMessageDoc> => getDB().collection<ChatMessageDoc>('chatMessages'),

  /** Create every index the app relies on. Idempotent; call once at startup. */
  async initializeIndexes(): Promise<void> {
    const db = getDB();

    await db.collection('users').createIndexes([
      { key: { userId: 1 }, unique: true },
      { key: { email: 1 }, unique: true },
    ]);
    // Best effort: a deployment that already holds duplicate usernames must still boot.
    // ponytail: case-sensitive ('Alice' vs 'alice' coexist); add a collation if that matters.
    await db
      .collection('users')
      .createIndex({ username: 1 }, { unique: true, partialFilterExpression: { username: { $type: 'string' } } })
      .catch((error: unknown) => log.warn(`users.username unique index not created: ${String(error)}`));

    await db.collection('teams').createIndexes([
      { key: { teamId: 1 }, unique: true },
      { key: { 'members.userId': 1 } },
    ]);

    await db.collection('containerMappings').createIndexes([
      { key: { containerId: 1 }, unique: true },
      { key: { containerName: 1 }, unique: true },
      { key: { projectId: 1 }, sparse: true },
      { key: { status: 1 } },
      { key: { type: 1, status: 1 } },
      { key: { lastActivity: 1 }, expireAfterSeconds: 86400 * 7 }, // TTL: 7 days of inactivity
    ]);

    await db.collection('projectFiles').createIndexes([
      { key: { fileId: 1 }, unique: true },
      { key: { projectId: 1 } },
      { key: { projectId: 1, path: 1 }, unique: true },
      { key: { projectId: 1, type: 1 } },
      { key: { lockedBy: 1 }, sparse: true },
    ]);

    await db.collection('containerEvents').createIndexes([
      { key: { eventId: 1 }, unique: true },
      { key: { containerId: 1 } },
      { key: { projectId: 1 } },
      { key: { eventType: 1 } },
      { key: { timestamp: 1 }, expireAfterSeconds: 86400 * 30 }, // TTL: 30 days
    ]);

    await db.collection('projects').createIndexes([
      { key: { projectId: 1 }, unique: true },
      { key: { teamId: 1 } },
      { key: { 'container.containerId': 1 }, sparse: true },
      { key: { 'container.status': 1 }, sparse: true },
    ]);

    // The JS backend also created a unique { teamId, filename } index, which made
    // two projects of one team unable to lock a same-named file. Locks are keyed
    // per project now; drop the legacy index where an older deployment has it.
    await db
      .collection('fileLocks')
      .dropIndex('teamId_1_filename_1')
      .catch(() => undefined);

    await db.collection('fileLocks').createIndexes([
      { key: { projectId: 1, filename: 1 }, unique: true },
      { key: { lockedBy: 1 } },
      { key: { socketId: 1 } },
      { key: { timestamp: 1 }, expireAfterSeconds: env.FILE_LOCK_TTL_SECONDS }, // stale-lock TTL
    ]);

    await db.collection('sessions').createIndexes([
      { key: { socketId: 1 }, unique: true },
      { key: { userId: 1 } },
      { key: { projectId: 1 } },
      { key: { teamId: 1, projectId: 1 } },
      { key: { lastActivity: 1 }, expireAfterSeconds: 86400 }, // TTL: 24 hours
    ]);

    await db.collection('chatMessages').createIndexes([
      { key: { messageId: 1 }, unique: true },
      { key: { projectId: 1, createdAt: -1, _id: -1 } }, // history paging (covers its sort)
    ]);

    log.info('All database indexes initialized');
  },
};
