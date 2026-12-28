/**
 * Team chat — socket events (chat-send / chat-history / chat-typing) and the
 * REST history + delete routes, against a real server on an ephemeral port.
 */
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { io as connect, type Socket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { App } from '../../src/app';
import { Models } from '../../src/models';
import type { ChatMessage } from '../../src/services/chatService';
import type { ProjectDoc } from '../../src/types/models';
import { mongoUp, seedProject, seedTeam, seedUser, startApp, stopApp, type SeededUser } from '../helpers';

interface SendAck {
  success: boolean;
  message?: ChatMessage;
  error?: string;
  code?: string;
}
interface HistoryAck {
  success: boolean;
  messages?: ChatMessage[];
  hasMore?: boolean;
  error?: string;
  code?: string;
}

describe.skipIf(!mongoUp)('Team chat', () => {
  let app: App;
  let url = '';
  const clients: Socket[] = [];

  let owner: SeededUser;
  let admin: SeededUser;
  let member: SeededUser;
  let other: SeededUser; // second plain member
  let outsider: SeededUser; // not in the team
  let project: ProjectDoc;

  /** Connects and (unless told otherwise) joins `target`. */
  const open = async (user: SeededUser, target: ProjectDoc | null = project): Promise<Socket> => {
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
    if (target) {
      const joined = new Promise<void>((resolve, reject) => {
        socket.once('joined-project', () => resolve());
        socket.once('error', (payload: { message: string }) => reject(new Error(payload.message)));
      });
      socket.emit('join-project', { teamId: target.teamId, projectId: target.projectId });
      await joined;
    }
    return socket;
  };

  const once = <T>(socket: Socket, event: string): Promise<T> =>
    new Promise((resolve) => socket.once(event, (payload: T) => resolve(payload)));

  const send = (socket: Socket, payload: unknown): Promise<SendAck> => socket.emitWithAck('chat-send', payload);
  const history = (socket: Socket, payload: unknown = {}): Promise<HistoryAck> =>
    socket.emitWithAck('chat-history', payload);

  /** Inserts messages 1 ms apart (send order = array order) and returns their ids. */
  const seedMessages = async (target: ProjectDoc, author: SeededUser, texts: string[]): Promise<string[]> => {
    const base = Date.now() - 60_000;
    const docs = texts.map((text, index) => ({
      messageId: randomUUID(),
      projectId: target.projectId,
      teamId: target.teamId,
      userId: author.userId,
      username: author.username,
      text,
      createdAt: new Date(base + index),
    }));
    await Models.chatMessages().insertMany(docs);
    return docs.map((doc) => doc.messageId);
  };

  beforeAll(async () => {
    app = await startApp();
    await app.listen({ port: 0, host: '127.0.0.1' });
    url = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;

    [owner, admin, member, other, outsider] = await Promise.all(
      ['owner', 'admin', 'member', 'other', 'outsider'].map((label) => seedUser(label)),
    );
    const team = await seedTeam(owner, [
      [admin, 'admin'],
      [member, 'member'],
      [other, 'member'],
    ]);
    project = await seedProject(team, owner);
  });

  afterAll(async () => {
    const ids = clients.map((socket) => socket.id).filter((id): id is string => Boolean(id));
    for (const socket of clients) socket.disconnect();
    await vi.waitFor(
      async () => expect(await Models.sessions().countDocuments({ socketId: { $in: ids } })).toBe(0),
      { timeout: 5000 },
    );
    await stopApp(app);
  });

  it('chat-send persists the message and delivers it to every member in the project, sender included', async () => {
    const a = await open(owner);
    const b = await open(member);
    const receivedByA = once<ChatMessage>(a, 'chat-message');
    const receivedByB = once<ChatMessage>(b, 'chat-message');

    const ack = await send(a, {
      text: '  hello team  ',
      clientId: 'c-1',
      // Spoofed identity fields must be ignored.
      userId: member.userId,
      username: 'spoof',
      projectId: 'elsewhere',
    });

    expect(ack.success).toBe(true);
    expect(ack.message).toEqual({
      messageId: expect.any(String),
      projectId: project.projectId,
      userId: owner.userId,
      username: owner.username,
      text: 'hello team',
      createdAt: expect.any(String),
      clientId: 'c-1',
    });
    const message = ack.message as ChatMessage;
    expect(new Date(message.createdAt).toISOString()).toBe(message.createdAt);
    expect(await receivedByA).toEqual(message);
    expect(await receivedByB).toEqual(message);

    expect(await Models.chatMessages().findOne({ messageId: message.messageId })).toMatchObject({
      projectId: project.projectId,
      teamId: project.teamId,
      userId: owner.userId,
      text: 'hello team',
    });

    // clientId is only echoed when it is a string of at most 64 chars.
    expect((await send(a, { text: 'x', clientId: 'c'.repeat(65) })).message).not.toHaveProperty('clientId');
    expect((await send(a, { text: 'x', clientId: 42 })).message).not.toHaveProperty('clientId');
  });

  it('rejects chat events from a socket that has not joined a project', async () => {
    const socket = await open(owner, null);
    expect(await send(socket, { text: 'hi' })).toEqual({ success: false, error: 'Join a project first' });
    expect(await history(socket)).toEqual({ success: false, error: 'Join a project first' });
  });

  it('rejects empty, oversized and non-string text', async () => {
    const socket = await open(owner);
    for (const text of ['', '   ', 'x'.repeat(2001), 42, undefined]) {
      const ack = await send(socket, { text });
      expect(ack).toMatchObject({ success: false, code: 'VALIDATION_ERROR' });
    }
    expect(await send(socket, undefined)).toMatchObject({ success: false });
    expect((await send(socket, { text: 'x'.repeat(2000) })).success).toBe(true);
  });

  it('rate limits a socket to 10 messages per 10 s', async () => {
    const socket = await open(owner);
    const acks = [];
    for (let i = 0; i < 11; i += 1) acks.push(await send(socket, { text: `m${i}` }));
    expect(acks.slice(0, 10).every((ack) => ack.success)).toBe(true);
    expect(acks[10]).toEqual({
      success: false,
      error: 'You are sending messages too quickly',
      code: 'RATE_LIMITED',
    });
  });

  it('chat-typing reaches the other members only', async () => {
    const a = await open(owner);
    const b = await open(member);
    const echoes: unknown[] = [];
    a.on('chat-user-typing', (payload) => echoes.push(payload));

    const seen = once<unknown>(b, 'chat-user-typing');
    a.emit('chat-typing', { isTyping: 'yes' }); // ignored: not a boolean
    a.emit('chat-typing', { isTyping: true });
    expect(await seen).toEqual({ userId: owner.userId, username: owner.username, isTyping: true });
    expect(echoes).toEqual([]);
  });

  describe('history', () => {
    let paged: ProjectDoc;
    const texts = ['one', 'two', 'three', 'four', 'five'];

    beforeAll(async () => {
      paged = await seedProject(await seedTeam(owner, [[member, 'member']]), owner);
      await seedMessages(paged, owner, texts);
    });

    it('chat-history pages backwards with a before cursor, oldest -> newest, with hasMore', async () => {
      const socket = await open(member, paged);

      const latest = await history(socket, { limit: 2 });
      expect(latest.success).toBe(true);
      expect(latest.messages?.map((m) => m.text)).toEqual(['four', 'five']);
      expect(latest.hasMore).toBe(true);

      const middle = await history(socket, { limit: 2, before: latest.messages?.[0]?.createdAt });
      expect(middle.messages?.map((m) => m.text)).toEqual(['two', 'three']);
      expect(middle.hasMore).toBe(true);

      const oldest = await history(socket, { limit: 2, before: middle.messages?.[0]?.createdAt });
      expect(oldest.messages?.map((m) => m.text)).toEqual(['one']);
      expect(oldest.hasMore).toBe(false);

      // Defaults, clamping and junk input.
      expect((await history(socket)).messages?.map((m) => m.text)).toEqual(texts);
      expect((await history(socket, { limit: 0 })).messages).toHaveLength(1);
      expect((await history(socket, { limit: 9999 })).messages).toHaveLength(5);
      // Date-parseable is not enough: the cursor must be an ISO 8601 date-time.
      for (const before of ['not-a-date', '1', '2020', 'March 7', '12/25/2020', 42]) {
        expect(await history(socket, { before })).toEqual({ success: false, error: 'Invalid before cursor' });
      }
    });

    it('GET /api/chat/:projectId/messages returns the same pages to members only', async () => {
      const base = `/api/chat/${paged.projectId}/messages`;

      const latest = await app.inject({ method: 'GET', url: `${base}?limit=2`, headers: member.auth });
      expect(latest.statusCode).toBe(200);
      const page = latest.json<{ messages: ChatMessage[]; hasMore: boolean }>();
      expect(page.messages.map((m) => m.text)).toEqual(['four', 'five']);
      expect(page.hasMore).toBe(true);
      expect(page.messages[0]).toEqual({
        messageId: expect.any(String),
        projectId: paged.projectId,
        userId: owner.userId,
        username: owner.username,
        text: 'four',
        createdAt: expect.any(String),
      });

      const older = await app.inject({
        method: 'GET',
        url: `${base}?limit=10&before=${encodeURIComponent(page.messages[0]?.createdAt ?? '')}`,
        headers: member.auth,
      });
      expect(older.json()).toMatchObject({ hasMore: false });
      expect(older.json<{ messages: ChatMessage[] }>().messages.map((m) => m.text)).toEqual(['one', 'two', 'three']);

      expect((await app.inject({ method: 'GET', url: `${base}?before=nope`, headers: member.auth })).statusCode).toBe(400);
      expect((await app.inject({ method: 'GET', url: `${base}?before=2020`, headers: member.auth })).statusCode).toBe(400);
      expect((await app.inject({ method: 'GET', url: base })).statusCode).toBe(401);

      const denied = await app.inject({ method: 'GET', url: base, headers: outsider.auth });
      expect(denied.statusCode).toBe(403);
      expect(denied.json()).toEqual({ error: 'No access to this project' });
    });
  });

  it('never splits messages created in the same millisecond across pages', async () => {
    const target = await seedProject(await seedTeam(owner), owner);
    const at = (ms: number, text: string) => ({
      messageId: randomUUID(),
      projectId: target.projectId,
      teamId: target.teamId,
      userId: owner.userId,
      username: owner.username,
      text,
      createdAt: new Date(1_700_000_000_000 + ms),
    });
    // x and y share a millisecond; limit 2 would put the page boundary between them.
    await Models.chatMessages().insertMany([at(0, 'old'), at(1, 'x'), at(1, 'y'), at(2, 'new')]);
    const socket = await open(owner, target);

    const latest = await history(socket, { limit: 2 });
    expect(latest.messages?.map((m) => m.text)).toEqual(['x', 'y', 'new']);
    expect(latest.hasMore).toBe(true);

    const rest = await history(socket, { limit: 2, before: latest.messages?.[0]?.createdAt });
    expect(rest.messages?.map((m) => m.text)).toEqual(['old']);
    expect(rest.hasMore).toBe(false);
  });

  it('rate limits chat-history and chat-typing per socket', async () => {
    const a = await open(owner);
    const b = await open(member);

    const acks = await Promise.all(Array.from({ length: 21 }, () => history(a, { limit: 1 })));
    expect(acks.filter((ack) => ack.success)).toHaveLength(20);
    expect(acks[20]).toEqual({ success: false, error: 'You are loading messages too quickly', code: 'RATE_LIMITED' });

    let typing = 0;
    b.on('chat-user-typing', () => (typing += 1));
    for (let i = 0; i < 25; i += 1) a.emit('chat-typing', { isTyping: i % 2 === 0 });
    // The message is sent after the typing burst, so every forwarded typing event has arrived by then.
    const delivered = once<ChatMessage>(b, 'chat-message');
    expect((await send(a, { text: 'done typing' })).success).toBe(true);
    await delivered;
    expect(typing).toBe(20);
  });

  it('cuts off a socket whose user was removed from the team after joining', async () => {
    const leaver = await seedUser('leaver');
    const team = await seedTeam(owner, [[leaver, 'member']]);
    const target = await seedProject(team, owner);
    await seedMessages(target, owner, ['secret']);

    const sender = await open(leaver, target);
    const reader = await open(leaver, target);
    expect((await send(sender, { text: 'still here' })).success).toBe(true);

    await Models.teams().updateOne({ teamId: team.teamId }, { $pull: { members: { userId: leaver.userId } } });

    const senderGone = once<string>(sender, 'disconnect');
    expect(await send(sender, { text: 'ghost' })).toEqual({ success: false, error: 'No access to this project' });
    await senderGone; // out of the room: no more chat-message / typing / deleted broadcasts

    const readerGone = once<string>(reader, 'disconnect');
    expect(await history(reader)).toEqual({ success: false, error: 'No access to this project' });
    await readerGone;

    expect(await Models.chatMessages().countDocuments({ projectId: target.projectId, text: 'ghost' })).toBe(0);
  });

  it('disconnects a listening socket as soon as its user is removed or leaves the team', async () => {
    const kicked = await seedUser('kicked');
    const quitter = await seedUser('quitter');
    const team = await seedTeam(owner, [[kicked, 'member'], [quitter, 'member']]);
    const target = await seedProject(team, owner);

    const kickedSocket = await open(kicked, target);
    const kickedGone = once<string>(kickedSocket, 'disconnect');
    const removal = await app.inject({
      method: 'DELETE',
      url: `/api/teams/${team.teamId}/members/${kicked.userId}`,
      headers: owner.auth,
    });
    expect(removal.statusCode).toBe(200);
    await kickedGone;

    const quitterSocket = await open(quitter, target);
    const quitterGone = once<string>(quitterSocket, 'disconnect');
    const leave = await app.inject({ method: 'POST', url: `/api/teams/${team.teamId}/leave`, headers: quitter.auth });
    expect(leave.statusCode).toBe(200);
    await quitterGone;
  });

  it('stamps messages with the current username after a rename', async () => {
    const renamer = await seedUser('renamer');
    const target = await seedProject(await seedTeam(renamer), renamer);
    const socket = await open(renamer, target);

    const username = `renamed_${renamer.userId.slice(0, 8)}`;
    const res = await app.inject({ method: 'PATCH', url: '/api/auth/me', headers: renamer.auth, payload: { username } });
    expect(res.statusCode).toBe(200);

    const ack = await send(socket, { text: 'new name' });
    expect(ack.message?.username).toBe(username);
    expect(await Models.chatMessages().findOne({ messageId: ack.message?.messageId })).toMatchObject({ username });
  });

  describe('DELETE /api/chat/:projectId/messages/:messageId', () => {
    const remove = (messageId: string, who: SeededUser, target: ProjectDoc = project) =>
      app.inject({ method: 'DELETE', url: `/api/chat/${target.projectId}/messages/${messageId}`, headers: who.auth });

    it('allows the author and team admins, refuses other members and outsiders', async () => {
      const [byAuthor, byAdmin, byOwner] = await seedMessages(project, member, ['a', 'b', 'c']) as [string, string, string];
      const listener = await open(other);

      const forbidden = await remove(byAuthor, other);
      expect(forbidden.statusCode).toBe(403);
      expect((await remove(byAuthor, outsider)).statusCode).toBe(403);
      expect(await Models.chatMessages().countDocuments({ messageId: byAuthor })).toBe(1);

      const announced = once<{ messageId: string }>(listener, 'chat-message-deleted');
      const ok = await remove(byAuthor, member);
      expect(ok.statusCode).toBe(200);
      expect(ok.json()).toEqual({ message: 'Message deleted' });
      expect(await announced).toEqual({ messageId: byAuthor });
      expect(await Models.chatMessages().countDocuments({ messageId: byAuthor })).toBe(0);

      expect((await remove(byAdmin, admin)).statusCode).toBe(200);
      expect((await remove(byOwner, owner)).statusCode).toBe(200);
      expect(await Models.chatMessages().countDocuments({ messageId: { $in: [byAdmin, byOwner] } })).toBe(0);

      expect((await remove(byAuthor, member)).statusCode).toBe(404);
    });

    it('cannot delete a message through another project', async () => {
      const elsewhere = await seedProject(await seedTeam(outsider), outsider);
      const [messageId] = await seedMessages(project, member, ['keep me']) as [string];
      // outsider owns `elsewhere`, so passes the project check — but the message is not in it.
      expect((await remove(messageId, outsider, elsewhere)).statusCode).toBe(404);
      expect(await Models.chatMessages().countDocuments({ messageId })).toBe(1);
    });
  });

  it('deleting a project deletes its chat messages', async () => {
    const doomed = await seedProject(await seedTeam(owner), owner);
    await seedMessages(doomed, owner, ['bye', 'bye']);

    const res = await app.inject({ method: 'DELETE', url: `/api/projects/${doomed.projectId}`, headers: owner.auth });
    expect(res.statusCode).toBe(200);
    expect(await Models.chatMessages().countDocuments({ projectId: doomed.projectId })).toBe(0);
  });
});
