import type { DefaultEventsMap, Server, Socket } from 'socket.io';

/**
 * Per-connection state, stored on `socket.data` (the typed replacement for the
 * ad-hoc `socket.userId` / `socket.currentRoom` properties of the JS codebase).
 */
export interface SocketData {
  userId: string;
  username: string;
  /** `${teamId}-${projectId}` room the socket is currently collaborating in. */
  currentRoom?: string | null;
  projectId?: string | null;
  teamId?: string | null;
  /** `voice:${currentRoom}` when the socket is in the project's call. */
  voiceRoom?: string | null;
  terminalCwd?: string;
}

export type AppServer = Server<DefaultEventsMap, DefaultEventsMap, DefaultEventsMap, SocketData>;
export type AppSocket = Socket<DefaultEventsMap, DefaultEventsMap, DefaultEventsMap, SocketData>;

/** Socket.io acknowledgement callback — clients may omit it, so always guard. */
export type Ack<T = Record<string, unknown>> = ((response: T) => void) | undefined;

/** Signature every `register*Handlers` module implements. */
export type SocketHandlerRegistrar = (io: AppServer, socket: AppSocket) => void;
