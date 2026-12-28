/**
 * Video + screen share signaling (voice room media state, room cap, room
 * switching) — real server on an ephemeral port, real socket.io-client sockets.
 */
import type { AddressInfo } from 'node:net';
import { io as connect, type Socket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { App } from '../../src/app';
import { Models } from '../../src/models';
import type { ProjectDoc } from '../../src/types/models';
import { mongoUp, seedProject, seedTeam, seedUser, startApp, stopApp, type SeededUser } from '../helpers';

// Read once when voiceChatHandlers is imported, so it has to be set before the imports run.
vi.hoisted(() => {
  process.env.VOICE_MAX_PARTICIPANTS = '2';
});

interface Participant {
  socketId: string;
  userId: string;
  username: string;
  isMuted: boolean;
  isVideoOn: boolean;
  isScreenSharing: boolean;
}

interface JoinAck {
  success: boolean;
  error?: string;
  code?: string;
  participants?: Participant[];
}

interface MediaAck {
  success: boolean;
  error?: string;
  isVideoOn?: boolean;
  isScreenSharing?: boolean;
}

type MediaChanged = Omit<Participant, 'isMuted'>;

describe.skipIf(!mongoUp)('Video / screen share signaling', () => {
  let app: App;
  let url = '';
  const clients: Socket[] = [];

  let alice: SeededUser;
  let bob: SeededUser;
  let projectA: ProjectDoc;
  let projectB: ProjectDoc;

  /** A connected socket that has joined `project`. */
  const openIn = async (user: SeededUser, project: ProjectDoc): Promise<Socket> => {
    const socket = connect(url, {
      auth: { token: user.token },
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
    });
    clients.push(socket);
    await new Promise<void>((resolve, reject) => {
      socket.once('connect', () => resolve());
      socket.once('connect_error', reject);
    });
    await joinProject(socket, project);
    return socket;
  };

  const joinProject = (socket: Socket, project: ProjectDoc): Promise<void> =>
    new Promise((resolve, reject) => {
      socket.once('joined-project', () => resolve());
      socket.once('error', (payload: { message: string }) => reject(new Error(payload.message)));
      socket.emit('join-project', { teamId: project.teamId, projectId: project.projectId });
    });

  const once = <T>(socket: Socket, event: string): Promise<T> =>
    new Promise((resolve) => socket.once(event, (payload: T) => resolve(payload)));

  const voiceJoin = (socket: Socket): Promise<JoinAck> => socket.emitWithAck('voice-join', {});
  const voiceLeave = (socket: Socket): Promise<unknown> => socket.emitWithAck('voice-leave', {});
  const mediaState = (socket: Socket, payload: unknown): Promise<MediaAck> =>
    socket.emitWithAck('voice-media-state', payload);
  const participants = async (socket: Socket): Promise<Participant[]> =>
    ((await socket.emitWithAck('voice-get-participants', {})) as { participants: Participant[] }).participants;

  beforeAll(async () => {
    app = await startApp();
    await app.listen({ port: 0, host: '127.0.0.1' });
    url = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;

    [alice, bob] = await Promise.all([seedUser('alice'), seedUser('bob')]);
    const team = await seedTeam(alice, [[bob, 'member']]);
    projectA = await seedProject(team, alice);
    projectB = await seedProject(team, alice);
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

  it('participants carry the media flags (join ack, voice-user-joined, voice-get-participants)', async () => {
    const a = await openIn(alice, projectA);
    const b = await openIn(bob, projectA);
    const flags = { isMuted: false, isVideoOn: false, isScreenSharing: false };
    const me = { socketId: a.id, userId: alice.userId, username: alice.username, ...flags };
    const peer = { socketId: b.id, userId: bob.userId, username: bob.username, ...flags };

    expect(await voiceJoin(a)).toEqual({ success: true, participants: [me] });
    const announced = once<Participant>(a, 'voice-user-joined');
    expect(await voiceJoin(b)).toEqual({ success: true, participants: [me, peer] });
    expect(await announced).toEqual(peer);
    expect(await participants(a)).toEqual([me, peer]);

    await Promise.all([voiceLeave(a), voiceLeave(b)]);
  });

  it('voice-media-state: stores the provided flags, never both true, broadcasts to the room incl. sender', async () => {
    const a = await openIn(alice, projectA);
    const b = await openIn(bob, projectA);
    await voiceJoin(a);
    await voiceJoin(b);

    const seenByA: MediaChanged[] = [];
    const seenByB: MediaChanged[] = [];
    a.on('voice-media-changed', (payload: MediaChanged) => seenByA.push(payload));
    b.on('voice-media-changed', (payload: MediaChanged) => seenByB.push(payload));
    const who = { socketId: a.id, userId: alice.userId, username: alice.username };

    expect(await mediaState(a, { isVideoOn: true })).toEqual({ success: true, isVideoOn: true, isScreenSharing: false });
    // Starting a screen share replaces the camera, whether or not the client says so.
    expect(await mediaState(a, { isScreenSharing: true })).toEqual({ success: true, isVideoOn: false, isScreenSharing: true });
    expect(await mediaState(a, { isVideoOn: true, isScreenSharing: true })).toEqual({
      success: true,
      isVideoOn: false,
      isScreenSharing: true,
    });
    // Untrusted values: anything but `true` is false; junk payloads change nothing.
    expect(await mediaState(a, { isVideoOn: 'yes', isScreenSharing: 0 })).toEqual({
      success: true,
      isVideoOn: false,
      isScreenSharing: false,
    });
    expect(await mediaState(a, null)).toEqual({ success: true, isVideoOn: false, isScreenSharing: false });

    const expected = [
      { ...who, isVideoOn: true, isScreenSharing: false },
      { ...who, isVideoOn: false, isScreenSharing: true },
      { ...who, isVideoOn: false, isScreenSharing: true },
      { ...who, isVideoOn: false, isScreenSharing: false },
      { ...who, isVideoOn: false, isScreenSharing: false },
    ];
    await vi.waitFor(() => expect(seenByB).toEqual(expected));
    expect(seenByA).toEqual(expected);

    await mediaState(b, { isVideoOn: true });
    expect(await participants(a)).toContainEqual({
      socketId: b.id,
      userId: bob.userId,
      username: bob.username,
      isMuted: false,
      isVideoOn: true,
      isScreenSharing: false,
    });

    await Promise.all([voiceLeave(a), voiceLeave(b)]);
  });

  it('voice-media-state is rejected outside a voice room', async () => {
    const a = await openIn(alice, projectA);
    expect(await mediaState(a, { isVideoOn: true })).toEqual({ success: false, error: 'Not in voice chat' });
  });

  it('voice-join is refused with ROOM_FULL at VOICE_MAX_PARTICIPANTS, but a re-join is not', async () => {
    const a = await openIn(alice, projectA);
    const b = await openIn(bob, projectA);
    const c = await openIn(alice, projectA);
    await voiceJoin(a);
    await voiceJoin(b);

    expect(await voiceJoin(c)).toEqual({
      success: false,
      error: 'Voice room is full (max 2 participants)',
      code: 'ROOM_FULL',
    });
    expect(await mediaState(c, { isVideoOn: true })).toMatchObject({ success: false });

    const rejoin = await voiceJoin(a);
    expect(rejoin.success).toBe(true);
    expect(rejoin.participants).toHaveLength(2);

    await voiceLeave(b);
    expect((await voiceJoin(c)).success).toBe(true);

    await Promise.all([voiceLeave(a), voiceLeave(c)]);
  });

  it('switching or leaving the project leaves no ghost participant in the old voice room', async () => {
    const a = await openIn(alice, projectA);
    const b = await openIn(bob, projectA);
    await voiceJoin(a);
    await voiceJoin(b);

    // Switch project without voice-leave.
    let left = once<{ socketId: string; userId: string; username: string }>(a, 'voice-user-left');
    await joinProject(b, projectB);
    expect(await left).toEqual({ socketId: b.id, userId: bob.userId, username: bob.username });
    expect((await participants(a)).map((p) => p.socketId)).toEqual([a.id]);

    // The new project's room starts clean, and the old one still has a free slot (cap is 2).
    expect((await voiceJoin(b)).participants?.map((p) => p.socketId)).toEqual([b.id]);
    const c = await openIn(bob, projectA);
    expect((await voiceJoin(c)).success).toBe(true);

    // leave-project without voice-leave.
    left = once(a, 'voice-user-left');
    const leftProject = once(c, 'left-project');
    c.emit('leave-project');
    expect(await left).toMatchObject({ socketId: c.id });
    await leftProject;
    expect((await participants(a)).map((p) => p.socketId)).toEqual([a.id]);
    expect(await mediaState(c, { isVideoOn: true })).toEqual({ success: false, error: 'Not in voice chat' });

    await Promise.all([voiceLeave(a), voiceLeave(b)]);
  });

  it('a voice-join racing a project switch / leave does not re-create the ghost', async () => {
    const a = await openIn(alice, projectA);
    const b = await openIn(bob, projectA);
    await voiceJoin(a);
    await voiceJoin(b);

    // Both packets are on the wire before the server has finished releasing project A.
    const switched = joinProject(b, projectB);
    const racedSwitch = voiceJoin(b);
    await Promise.all([switched, racedSwitch]);
    expect((await participants(a)).map((p) => p.socketId)).toEqual([a.id]);

    await joinProject(b, projectA);
    await voiceJoin(b);
    const leftProject = once(b, 'left-project');
    b.emit('leave-project');
    const racedLeave = await voiceJoin(b);
    await leftProject;
    expect(racedLeave).toEqual({ success: false, error: 'Must join a project before joining voice chat' });
    expect((await participants(a)).map((p) => p.socketId)).toEqual([a.id]);

    await voiceLeave(a);
  });

  it('re-joining the same voice room keeps the mute / media flags and is not re-announced', async () => {
    const a = await openIn(alice, projectA);
    const b = await openIn(bob, projectA);
    await voiceJoin(a);
    await voiceJoin(b);
    await mediaState(a, { isScreenSharing: true });
    await a.emitWithAck('voice-mute-toggle', { isMuted: true });

    let announced = 0;
    b.on('voice-user-joined', () => announced++);
    const sharing = { socketId: a.id, isMuted: true, isVideoOn: false, isScreenSharing: true };
    expect((await voiceJoin(a)).participants?.[0]).toMatchObject(sharing);
    // The ack round trip below is ordered after any broadcast the re-join would have caused.
    expect((await participants(b))[0]).toMatchObject(sharing);
    expect(announced).toBe(0);

    await Promise.all([voiceLeave(a), voiceLeave(b)]);
  });

  it('voice-mute-toggle rejects a non-boolean isMuted', async () => {
    const a = await openIn(alice, projectA);
    await voiceJoin(a);

    for (const payload of [{}, { isMuted: 'yes' }, { isMuted: { junk: [1, 2, 3] } }]) {
      expect(await a.emitWithAck('voice-mute-toggle', payload)).toEqual({
        success: false,
        error: 'isMuted must be a boolean',
      });
    }
    expect((await participants(a))[0]?.isMuted).toBe(false);
    expect(await a.emitWithAck('voice-mute-toggle', { isMuted: true })).toEqual({ success: true, isMuted: true });
    expect((await participants(a))[0]?.isMuted).toBe(true);

    await voiceLeave(a);
  });
});
