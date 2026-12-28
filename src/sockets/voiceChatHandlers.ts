/**
 * Voice Chat WebRTC Signaling Handlers
 *
 * Implements WebRTC signaling for peer-to-peer audio / video communication.
 * This module handles:
 * - Voice room join/leave (capped at VOICE_MAX_PARTICIPANTS)
 * - WebRTC offer/answer negotiation (also reused for renegotiation)
 * - ICE candidate exchange
 * - Mute and camera / screen-share state synchronization
 *
 * Architecture:
 * - Each project room has an associated voice chat room
 * - Users automatically join voice chat when entering a project
 * - Peer connections are established in a mesh topology for small groups
 * - All signaling is relayed through the server; media is peer-to-peer
 */

import type { Ack, AppServer, AppSocket } from '../types/socket';
import { errorMessage } from '../utils/errors';
import { socketLogger as log } from '../utils/logger';

export interface VoiceParticipant {
  socketId: string;
  userId: string;
  username: string;
  isMuted: boolean;
  /** Sending the camera. */
  isVideoOn: boolean;
  /** Sending the screen. A peer sends at most one video track, so never true together with isVideoOn. */
  isScreenSharing: boolean;
}

/** Mesh topology: every peer uploads to every other peer, so the room is capped. */
const VOICE_MAX_PARTICIPANTS = Math.max(1, Number.parseInt(process.env.VOICE_MAX_PARTICIPANTS || '', 10) || 8);

/** Client payloads are untrusted: every field is optional and guarded at runtime. */
interface VoiceOfferPayload {
  targetSocketId?: string;
  /** Opaque SDP relay — never inspected by the server. */
  offer?: unknown;
}

interface VoiceAnswerPayload {
  targetSocketId?: string;
  /** Opaque SDP relay — never inspected by the server. */
  answer?: unknown;
}

interface VoiceIceCandidatePayload {
  targetSocketId?: string;
  /** Opaque ICE candidate relay — never inspected by the server. */
  candidate?: unknown;
}

interface VoiceMuteTogglePayload {
  isMuted: boolean;
}

interface VoiceMediaStateResponse {
  success: boolean;
  error?: string;
  isVideoOn?: boolean;
  isScreenSharing?: boolean;
}

interface VoiceJoinResponse {
  success: boolean;
  error?: string;
  code?: 'ROOM_FULL';
  participants?: VoiceParticipant[];
}

interface VoiceLeaveResponse {
  success: boolean;
  error?: string;
}

interface VoiceMuteToggleResponse {
  success: boolean;
  error?: string;
  isMuted?: boolean;
}

interface VoiceParticipantsResponse {
  success: boolean;
  error?: string;
  participants: VoiceParticipant[];
}

const errorStack = (error: unknown): string | undefined => (error instanceof Error ? error.stack : undefined);

/** In-memory store for voice chat participants per room */
const voiceParticipants = new Map<string, VoiceParticipant[]>();

/**
 * Verify that this socket and the target socket are both in the same voice
 * room before relaying any WebRTC signaling. Without this check, any
 * authenticated user can spam unsolicited offers to any other connected user
 * (audit AUDIT-008).
 */
function canSignal(io: AppServer, fromSocket: AppSocket, targetSocketId: string): boolean {
  const room = fromSocket.data.voiceRoom;
  if (!room) return false;
  const target = io.sockets.sockets.get(targetSocketId);
  if (!target) return false;
  return target.rooms.has(room);
}

/**
 * Get voice room name from project room
 * @param projectRoom - The project room identifier (teamId-projectId)
 */
export function getVoiceRoomName(projectRoom: string): string {
  return `voice:${projectRoom}`;
}

/** Get all participants in a voice room */
export function getParticipants(voiceRoom: string): VoiceParticipant[] {
  return voiceParticipants.get(voiceRoom) || [];
}

/** Add participant to voice room */
function addParticipant(voiceRoom: string, participant: VoiceParticipant): void {
  const participants = getParticipants(voiceRoom);
  const existingIndex = participants.findIndex((p) => p.socketId === participant.socketId);

  if (existingIndex >= 0) {
    participants[existingIndex] = participant;
  } else {
    participants.push(participant);
  }

  voiceParticipants.set(voiceRoom, participants);
}

/** Remove participant from voice room; returns the removed participant or null */
function removeParticipant(voiceRoom: string, socketId: string): VoiceParticipant | null {
  const participants = getParticipants(voiceRoom);
  const index = participants.findIndex((p) => p.socketId === socketId);

  if (index >= 0) {
    const [removed] = participants.splice(index, 1);

    if (participants.length === 0) {
      voiceParticipants.delete(voiceRoom);
    } else {
      voiceParticipants.set(voiceRoom, participants);
    }

    return removed ?? null;
  }

  return null;
}

/** Update participant mute state; returns whether the update was successful */
function updateParticipantMuteState(voiceRoom: string, socketId: string, isMuted: boolean): boolean {
  const participants = getParticipants(voiceRoom);
  const participant = participants.find((p) => p.socketId === socketId);

  if (participant) {
    participant.isMuted = isMuted;
    voiceParticipants.set(voiceRoom, participants);
    return true;
  }

  return false;
}

/**
 * Take the socket out of its voice room (if any) and tell the remaining peers.
 * Shared by voice-leave, room switches, leaving the project and disconnect.
 */
export function leaveVoiceRoom(io: AppServer, socket: AppSocket): void {
  const voiceRoom = socket.data.voiceRoom;
  if (!voiceRoom) return;

  const removed = removeParticipant(voiceRoom, socket.id);
  socket.leave(voiceRoom);
  socket.data.voiceRoom = null;

  if (removed) {
    log.info(`[Voice] ${socket.data.username} left voice chat`);
    io.to(voiceRoom).emit('voice-user-left', {
      socketId: socket.id,
      userId: socket.data.userId,
      username: socket.data.username,
    });
  }
}

/** Register voice chat related socket handlers */
export function registerVoiceChatHandlers(io: AppServer, socket: AppSocket): void {
  /**
   * Join voice chat for current project
   * Emits current participants list and notifies others
   */
  socket.on('voice-join', async (_data: unknown, callback: Ack<VoiceJoinResponse>) => {
    try {
      const { currentRoom } = socket.data;

      if (!currentRoom) {
        const errorMsg = 'Must join a project before joining voice chat';
        log.warn(`voice-join: ${socket.data.username} ${errorMsg}`);

        if (typeof callback === 'function') {
          callback({ success: false, error: errorMsg });
        }
        return;
      }

      const voiceRoom = getVoiceRoomName(currentRoom);

      // A socket re-joining the room it is already in is never rejected and keeps
      // its participant entry (mute / camera / screen flags) — nothing to announce.
      const current = getParticipants(voiceRoom);
      if (current.some((p) => p.socketId === socket.id)) {
        if (typeof callback === 'function') {
          callback({ success: true, participants: current });
        }
        return;
      }

      if (current.length >= VOICE_MAX_PARTICIPANTS) {
        if (typeof callback === 'function') {
          callback({
            success: false,
            error: `Voice room is full (max ${VOICE_MAX_PARTICIPANTS} participants)`,
            code: 'ROOM_FULL',
          });
        }
        return;
      }

      // Still in another voice room: leave it first so no ghost participant remains.
      if (socket.data.voiceRoom !== voiceRoom) {
        leaveVoiceRoom(io, socket);
      }

      // Add this user to voice participants
      const participant: VoiceParticipant = {
        socketId: socket.id,
        userId: socket.data.userId,
        username: socket.data.username,
        isMuted: false,
        isVideoOn: false,
        isScreenSharing: false,
      };

      addParticipant(voiceRoom, participant);

      // Join the voice socket room
      socket.join(voiceRoom);
      socket.data.voiceRoom = voiceRoom;

      log.info(`[Voice] ${socket.data.username} joined voice chat in ${socket.data.currentRoom}`);

      // Send current participants to the joining user
      if (typeof callback === 'function') {
        callback({
          success: true,
          participants: getParticipants(voiceRoom),
        });
      }

      // Notify other participants about new user
      socket.to(voiceRoom).emit('voice-user-joined', participant);
    } catch (error) {
      log.error(`voice-join error: ${errorMessage(error)}`, { stack: errorStack(error) });

      if (typeof callback === 'function') {
        callback({ success: false, error: 'Failed to join voice chat' });
      }
    }
  });

  /**
   * Leave voice chat
   * Cleans up participant data and notifies others
   */
  socket.on('voice-leave', async (_data: unknown, callback: Ack<VoiceLeaveResponse>) => {
    try {
      leaveVoiceRoom(io, socket);

      if (typeof callback === 'function') {
        callback({ success: true });
      }
    } catch (error) {
      log.error(`voice-leave error: ${errorMessage(error)}`, { stack: errorStack(error) });

      if (typeof callback === 'function') {
        callback({ success: false, error: 'Failed to leave voice chat' });
      }
    }
  });

  /**
   * WebRTC Offer - sent to initiate connection with a peer
   * Relay to the target peer
   */
  socket.on('voice-offer', async (data: VoiceOfferPayload | null | undefined) => {
    try {
      const { targetSocketId, offer } = data ?? {};

      if (!targetSocketId || !offer) {
        log.warn(`voice-offer: Invalid data from ${socket.data.username}`);
        return;
      }

      if (!canSignal(io, socket, targetSocketId)) {
        log.warn(`voice-offer: ${socket.data.username} tried to signal ${targetSocketId} outside their voice room`);
        return;
      }

      log.debug(`[Voice] ${socket.data.username} sending offer to ${targetSocketId}`);

      // Relay offer to target peer
      io.to(targetSocketId).emit('voice-offer', {
        fromSocketId: socket.id,
        fromUserId: socket.data.userId,
        fromUsername: socket.data.username,
        offer,
      });
    } catch (error) {
      log.error(`voice-offer error: ${errorMessage(error)}`, { stack: errorStack(error) });
    }
  });

  /**
   * WebRTC Answer - response to an offer
   * Relay to the initiating peer
   */
  socket.on('voice-answer', async (data: VoiceAnswerPayload | null | undefined) => {
    try {
      const { targetSocketId, answer } = data ?? {};

      if (!targetSocketId || !answer) {
        log.warn(`voice-answer: Invalid data from ${socket.data.username}`);
        return;
      }

      if (!canSignal(io, socket, targetSocketId)) {
        log.warn(`voice-answer: ${socket.data.username} tried to signal ${targetSocketId} outside their voice room`);
        return;
      }

      log.debug(`[Voice] ${socket.data.username} sending answer to ${targetSocketId}`);

      // Relay answer to target peer
      io.to(targetSocketId).emit('voice-answer', {
        fromSocketId: socket.id,
        fromUserId: socket.data.userId,
        fromUsername: socket.data.username,
        answer,
      });
    } catch (error) {
      log.error(`voice-answer error: ${errorMessage(error)}`, { stack: errorStack(error) });
    }
  });

  /**
   * ICE Candidate - exchange network information for NAT traversal
   * Relay to the target peer
   */
  socket.on('voice-ice-candidate', async (data: VoiceIceCandidatePayload | null | undefined) => {
    try {
      const { targetSocketId, candidate } = data ?? {};

      if (!targetSocketId) {
        log.warn(`voice-ice-candidate: No target specified from ${socket.data.username}`);
        return;
      }

      if (!canSignal(io, socket, targetSocketId)) {
        // Silently drop — ICE chatter is high-volume; don't log on every spam attempt.
        return;
      }

      // Relay ICE candidate to target peer
      io.to(targetSocketId).emit('voice-ice-candidate', {
        fromSocketId: socket.id,
        candidate,
      });
    } catch (error) {
      log.error(`voice-ice-candidate error: ${errorMessage(error)}`, { stack: errorStack(error) });
    }
  });

  /**
   * Toggle mute state
   * Updates local state and broadcasts to all participants
   */
  socket.on('voice-mute-toggle', async (data: VoiceMuteTogglePayload, callback: Ack<VoiceMuteToggleResponse>) => {
    try {
      // A null/undefined payload throws here and is answered by the catch below, as in the JS original.
      const { isMuted }: { isMuted: unknown } = data;
      const voiceRoom = socket.data.voiceRoom;

      // Untrusted payload: the value is stored and re-broadcast, so it must be a real boolean.
      if (typeof isMuted !== 'boolean') {
        if (typeof callback === 'function') {
          callback({ success: false, error: 'isMuted must be a boolean' });
        }
        return;
      }

      if (!voiceRoom) {
        if (typeof callback === 'function') {
          callback({ success: false, error: 'Not in voice chat' });
        }
        return;
      }

      // Update mute state
      const updated = updateParticipantMuteState(voiceRoom, socket.id, isMuted);

      if (updated) {
        log.debug(`[Voice] ${socket.data.username} ${isMuted ? 'muted' : 'unmuted'}`);

        // Broadcast to all participants including sender
        io.to(voiceRoom).emit('voice-mute-changed', {
          socketId: socket.id,
          userId: socket.data.userId,
          username: socket.data.username,
          isMuted,
        });
      }

      if (typeof callback === 'function') {
        callback({ success: true, isMuted });
      }
    } catch (error) {
      log.error(`voice-mute-toggle error: ${errorMessage(error)}`, { stack: errorStack(error) });

      if (typeof callback === 'function') {
        callback({ success: false, error: 'Failed to toggle mute' });
      }
    }
  });

  /**
   * Camera / screen-share state
   * Stores the provided flags and broadcasts to all participants including sender
   */
  socket.on('voice-media-state', async (data: unknown, callback: Ack<VoiceMediaStateResponse>) => {
    try {
      const voiceRoom = socket.data.voiceRoom;
      const participant = voiceRoom
        ? getParticipants(voiceRoom).find((p) => p.socketId === socket.id)
        : undefined;

      if (!voiceRoom || !participant) {
        if (typeof callback === 'function') {
          callback({ success: false, error: 'Not in voice chat' });
        }
        return;
      }

      // Untrusted payload: only the provided keys change; anything but `true` is false.
      const { isVideoOn, isScreenSharing }: { isVideoOn?: unknown; isScreenSharing?: unknown } =
        typeof data === 'object' && data !== null ? data : {};
      if (isVideoOn !== undefined) participant.isVideoOn = isVideoOn === true;
      if (isScreenSharing !== undefined) participant.isScreenSharing = isScreenSharing === true;
      // One video track per peer: the screen replaces the camera.
      if (participant.isScreenSharing) participant.isVideoOn = false;

      const state = { isVideoOn: participant.isVideoOn, isScreenSharing: participant.isScreenSharing };

      io.to(voiceRoom).emit('voice-media-changed', {
        socketId: socket.id,
        userId: socket.data.userId,
        username: socket.data.username,
        ...state,
      });

      if (typeof callback === 'function') {
        callback({ success: true, ...state });
      }
    } catch (error) {
      log.error(`voice-media-state error: ${errorMessage(error)}`, { stack: errorStack(error) });

      if (typeof callback === 'function') {
        callback({ success: false, error: 'Failed to update media state' });
      }
    }
  });

  /**
   * Get current voice chat participants
   * Returns list of all users in the voice room
   */
  socket.on('voice-get-participants', async (_data: unknown, callback: Ack<VoiceParticipantsResponse>) => {
    try {
      const voiceRoom = socket.data.voiceRoom;

      if (!voiceRoom) {
        if (typeof callback === 'function') {
          callback({ success: false, error: 'Not in voice chat', participants: [] });
        }
        return;
      }

      const participants = getParticipants(voiceRoom);

      if (typeof callback === 'function') {
        callback({ success: true, participants });
      }
    } catch (error) {
      log.error(`voice-get-participants error: ${errorMessage(error)}`, { stack: errorStack(error) });

      if (typeof callback === 'function') {
        callback({ success: false, error: 'Failed to get participants', participants: [] });
      }
    }
  });

  /**
   * Handle disconnect - clean up voice chat state
   */
  socket.on('disconnect', () => {
    try {
      leaveVoiceRoom(io, socket);
    } catch (error) {
      log.error(`voice disconnect cleanup error: ${errorMessage(error)}`);
    }
  });
}
