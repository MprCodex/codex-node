/**
 * Socket.io integration tests — real server on an ephemeral port, real
 * socket.io-client connections. Projects have no container, so join-project
 * never reaches Docker.
 */
import type { AddressInfo } from 'node:net';
import { io as connect, type Socket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { App } from '../../src/app';
import { Models } from '../../src/models';
import type { ProjectDoc } from '../../src/types/models';
import { mongoUp, seedProject, seedTeam, seedUser, startApp, stopApp, type SeededUser } from '../helpers';

interface VoiceJoinAck {
  success: boolean;
  error?: string;
  participants?: Array<{ socketId: string; userId: string; username: string; isMuted: boolean }>;
}

interface RelayedOffer {
  fromSocketId: string;
  fromUserId: string;
  fromUsername: string;
  offer: { sdp: string };
}

describe.skipIf(!mongoUp)('Socket.io', () => {
  let app: App;
  let url = '';
  const clients: Socket[] = [];

  let alice: SeededUser;
  let bob: SeededUser;
  let carol: SeededUser; // member of a different team only
  let projectA: ProjectDoc;
  let projectC: ProjectDoc;

  const open = (token?: string): Socket => {
    const socket = connect(url, {
      auth: token === undefined ? {} : { token },
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
    });
    clients.push(socket);
    return socket;
  };

  const connected = (socket: Socket): Promise<Socket> =>
    new Promise((resolve, reject) => {
      socket.once('connect', () => resolve(socket));
      socket.once('connect_error', reject);
    });

  const connectError = (socket: Socket): Promise<Error> =>
    new Promise((resolve, reject) => {
      socket.once('connect_error', resolve);
      socket.once('connect', () => reject(new Error('connection was accepted')));
    });

  const once = <T>(socket: Socket, event: string): Promise<T> =>
    new Promise((resolve) => socket.once(event, (payload: T) => resolve(payload)));

  /** Resolves with the first of `joined-project` / `error` the server answers with. */
  const join = (socket: Socket, project: Pick<ProjectDoc, 'teamId' | 'projectId'>) =>
    new Promise<{ event: 'joined-project' | 'error'; payload: Record<string, unknown> }>((resolve) => {
      socket.once('joined-project', (payload) => resolve({ event: 'joined-project', payload }));
      socket.once('error', (payload) => resolve({ event: 'error', payload }));
      socket.emit('join-project', { teamId: project.teamId, projectId: project.projectId });
    });

  const voiceJoin = (socket: Socket): Promise<VoiceJoinAck> => socket.emitWithAck('voice-join', {});

  beforeAll(async () => {
    app = await startApp();
    await app.listen({ port: 0, host: '127.0.0.1' });
    url = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;

    [alice, bob, carol] = await Promise.all([seedUser('alice'), seedUser('bob'), seedUser('carol')]);
    projectA = await seedProject(await seedTeam(alice, [[bob, 'member']]), alice, { notes: 'team A notes' });
    projectC = await seedProject(await seedTeam(carol), carol);
  });

  afterAll(async () => {
    const ids = clients.map((socket) => socket.id).filter((id): id is string => Boolean(id));
    for (const socket of clients) socket.disconnect();
    // Let the server finish its disconnect cleanup before the DB goes away.
    await vi.waitFor(
      async () => expect(await Models.sessions().countDocuments({ socketId: { $in: ids } })).toBe(0),
      { timeout: 5000 },
    );
    await stopApp(app);
  });

  it('rejects a connection without a token, with a bad token, and for a deleted user', async () => {
    expect((await connectError(open())).message).toBe('Authentication error: No token provided');
    expect((await connectError(open('not.a.jwt'))).message).toBe('Authentication error: Invalid token');

    const ghost = await seedUser('ghost');
    await Models.users().deleteOne({ userId: ghost.userId });
    expect((await connectError(open(ghost.token))).message).toBe('Authentication error: User not found');
  });

  it('accepts a connection with a valid token', async () => {
    const socket = await connected(open(alice.token));
    expect(socket.connected).toBe(true);
  });

  it('join-project: a member joins and is recorded; a non-member is refused', async () => {
    const member = await connected(open(alice.token));
    const joined = await join(member, projectA);
    expect(joined).toEqual({
      event: 'joined-project',
      payload: {
        message: 'Successfully joined project',
        projectId: projectA.projectId,
        teamId: projectA.teamId,
        notes: 'team A notes',
      },
    });
    expect(await Models.sessions().findOne({ socketId: member.id })).toMatchObject({
      userId: alice.userId,
      projectId: projectA.projectId,
      teamId: projectA.teamId,
    });

    const outsider = await connected(open(carol.token));
    expect(await join(outsider, projectA)).toEqual({ event: 'error', payload: { message: 'Not a team member' } });
    expect(await Models.sessions().countDocuments({ socketId: outsider.id })).toBe(0);

    // A real project addressed through someone else's team, and junk ids, are refused too.
    expect(await join(outsider, { teamId: projectC.teamId, projectId: projectA.projectId })).toEqual({
      event: 'error',
      payload: { message: 'Invalid team or project' },
    });
    expect(await join(outsider, { teamId: 'nope', projectId: 'nope' })).toMatchObject({ event: 'error' });
  });

  it('announces a joining teammate to the room only', async () => {
    const first = await connected(open(alice.token));
    await join(first, projectA);
    const elsewhere = await connected(open(carol.token));
    await join(elsewhere, projectC);

    const strays: unknown[] = [];
    elsewhere.on('user-joined', (payload) => strays.push(payload));

    const announced = once<{ userId: string; username: string }>(first, 'user-joined');
    const second = await connected(open(bob.token));
    await join(second, projectA);

    expect(await announced).toEqual({ userId: bob.userId, username: bob.username });
    expect(strays).toEqual([]);
  });

  it('voice-join needs a project first, then lists the room’s participants', async () => {
    const socket = await connected(open(alice.token));
    expect(await voiceJoin(socket)).toEqual({ success: false, error: 'Must join a project before joining voice chat' });

    await join(socket, projectA);
    const ack = await voiceJoin(socket);
    expect(ack.success).toBe(true);
    expect(ack.participants).toContainEqual({
      socketId: socket.id,
      userId: alice.userId,
      username: alice.username,
      isMuted: false,
      isVideoOn: false,
      isScreenSharing: false,
    });
    await socket.emitWithAck('voice-leave', {});
  });

  it('relays voice-offer only between sockets in the same voice room (AUDIT-008)', async () => {
    const [a, b, c, lurker] = await Promise.all([
      connected(open(alice.token)),
      connected(open(bob.token)),
      connected(open(carol.token)),
      connected(open(carol.token)), // authenticated, but in no project / voice room at all
    ]);
    await Promise.all([join(a, projectA), join(b, projectA), join(c, projectC)]);

    const received: RelayedOffer[] = [];
    b.on('voice-offer', (payload: RelayedOffer) => received.push(payload));

    await voiceJoin(b);
    const bSawAJoin = once<{ socketId: string }>(b, 'voice-user-joined');
    await voiceJoin(a);
    expect((await bSawAJoin).socketId).toBe(a.id);
    await voiceJoin(c); // carol is in ANOTHER project's voice room

    // Cross-room and room-less senders target bob directly by socket id.
    c.emit('voice-offer', { targetSocketId: b.id, offer: { sdp: 'from-carol' } });
    lurker.emit('voice-offer', { targetSocketId: b.id, offer: { sdp: 'from-lurker' } });
    // Each socket's events are handled in order, so once these acks are back
    // the server has already processed (and dropped) the offers above.
    await Promise.all([c.emitWithAck('voice-get-participants', {}), lurker.emitWithAck('voice-leave', {})]);

    // Same room: relayed, stamped with the sender's server-side identity.
    a.emit('voice-offer', { targetSocketId: b.id, offer: { sdp: 'from-alice' } });
    await expect.poll(() => received.length).toBeGreaterThan(0);

    expect(received).toEqual([
      { fromSocketId: a.id, fromUserId: alice.userId, fromUsername: alice.username, offer: { sdp: 'from-alice' } },
    ]);

    // After leaving the call, alice can no longer signal bob either.
    await a.emitWithAck('voice-leave', {});
    a.emit('voice-offer', { targetSocketId: b.id, offer: { sdp: 'after-leave' } });
    await a.emitWithAck('voice-leave', {});
    b.emit('voice-offer', { targetSocketId: b.id, offer: { sdp: 'marker' } }); // self-signal: same room → delivered
    await expect.poll(() => received.map((r) => r.offer.sdp)).toContain('marker');
    expect(received.map((r) => r.offer.sdp)).toEqual(['from-alice', 'marker']);
  });
});

describe.skipIf(!mongoUp)('shutdown', () => {
  it('app.close() completes while a socket client is still connected', async () => {
    const app = await startApp();
    await app.listen({ port: 0, host: '127.0.0.1' });
    const { port } = app.server.address() as AddressInfo;
    const user = await seedUser('closer');
    const client = connect(`http://127.0.0.1:${port}`, { auth: { token: user.token }, transports: ['websocket'] });
    await new Promise<void>((resolve, reject) => {
      client.once('connect', () => resolve());
      client.once('connect_error', reject);
    });
    const dropped = new Promise<void>((resolve) => client.once('disconnect', () => resolve()));
    await stopApp(app); // hung until the forced-exit timer when sockets were closed in onClose
    await dropped;
    client.close();
  }, 5000);
});
