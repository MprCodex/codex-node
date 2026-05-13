/**
 * Voice Chat WebRTC Signaling Handlers
 * 
 * Implements WebRTC signaling for peer-to-peer audio communication.
 * This module handles:
 * - Voice room join/leave
 * - WebRTC offer/answer negotiation
 * - ICE candidate exchange
 * - Mute state synchronization
 * 
 * Architecture:
 * - Each project room has an associated voice chat room
 * - Users automatically join voice chat when entering a project
 * - Peer connections are established in a mesh topology for small groups
 * - All signaling is relayed through the server; audio is peer-to-peer
 */

const { socketLogger: log } = require('../utils/logger');

/** In-memory store for voice chat participants per room */
const voiceParticipants = new Map();

/**
 * Verify that this socket and the target socket are both in the same voice
 * room before relaying any WebRTC signaling. Without this check, any
 * authenticated user can spam unsolicited offers to any other connected user
 * (audit AUDIT-008).
 */
function canSignal(io, fromSocket, targetSocketId) {
  const room = fromSocket.voiceRoom;
  if (!room) return false;
  const target = io.sockets.sockets.get(targetSocketId);
  if (!target) return false;
  return target.rooms.has(room);
}

/**
 * Get voice room name from project room
 * @param {string} projectRoom - The project room identifier (teamId-projectId)
 * @returns {string} Voice room identifier
 */
function getVoiceRoomName(projectRoom) {
  return `voice:${projectRoom}`;
}

/**
 * Get all participants in a voice room
 * @param {string} voiceRoom - Voice room identifier
 * @returns {Array<{socketId: string, userId: string, username: string, isMuted: boolean}>}
 */
function getParticipants(voiceRoom) {
  return voiceParticipants.get(voiceRoom) || [];
}

/**
 * Add participant to voice room
 * @param {string} voiceRoom - Voice room identifier
 * @param {Object} participant - Participant data
 */
function addParticipant(voiceRoom, participant) {
  const participants = getParticipants(voiceRoom);
  const existingIndex = participants.findIndex(p => p.socketId === participant.socketId);
  
  if (existingIndex >= 0) {
    participants[existingIndex] = participant;
  } else {
    participants.push(participant);
  }
  
  voiceParticipants.set(voiceRoom, participants);
}

/**
 * Remove participant from voice room
 * @param {string} voiceRoom - Voice room identifier
 * @param {string} socketId - Socket ID of participant to remove
 * @returns {Object|null} Removed participant or null
 */
function removeParticipant(voiceRoom, socketId) {
  const participants = getParticipants(voiceRoom);
  const index = participants.findIndex(p => p.socketId === socketId);
  
  if (index >= 0) {
    const [removed] = participants.splice(index, 1);
    
    if (participants.length === 0) {
      voiceParticipants.delete(voiceRoom);
    } else {
      voiceParticipants.set(voiceRoom, participants);
    }
    
    return removed;
  }
  
  return null;
}

/**
 * Update participant mute state
 * @param {string} voiceRoom - Voice room identifier
 * @param {string} socketId - Socket ID of participant
 * @param {boolean} isMuted - New mute state
 * @returns {boolean} Whether update was successful
 */
function updateParticipantMuteState(voiceRoom, socketId, isMuted) {
  const participants = getParticipants(voiceRoom);
  const participant = participants.find(p => p.socketId === socketId);
  
  if (participant) {
    participant.isMuted = isMuted;
    voiceParticipants.set(voiceRoom, participants);
    return true;
  }
  
  return false;
}

/**
 * Register voice chat related socket handlers
 * @param {Object} io - Socket.io server instance
 * @param {Object} socket - Socket connection instance
 */
function registerVoiceChatHandlers(io, socket) {
  /**
   * Join voice chat for current project
   * Emits current participants list and notifies others
   */
  socket.on('voice-join', async (data, callback) => {
    try {
      const { currentRoom } = socket;
      
      if (!currentRoom) {
        const errorMsg = 'Must join a project before joining voice chat';
        log.warn(`voice-join: ${socket.username} ${errorMsg}`);
        
        if (typeof callback === 'function') {
          callback({ success: false, error: errorMsg });
        }
        return;
      }
      
      const voiceRoom = getVoiceRoomName(currentRoom);
      
      // Get existing participants before adding new one
      const existingParticipants = getParticipants(voiceRoom);
      
      // Add this user to voice participants
      const participant = {
        socketId: socket.id,
        userId: socket.userId,
        username: socket.username,
        isMuted: false
      };
      
      addParticipant(voiceRoom, participant);
      
      // Join the voice socket room
      socket.join(voiceRoom);
      socket.voiceRoom = voiceRoom;
      
      log.info(`[Voice] ${socket.username} joined voice chat in ${socket.currentRoom}`);
      
      // Send current participants to the joining user
      if (typeof callback === 'function') {
        callback({
          success: true,
          participants: getParticipants(voiceRoom)
        });
      }
      
      // Notify other participants about new user
      socket.to(voiceRoom).emit('voice-user-joined', {
        socketId: socket.id,
        userId: socket.userId,
        username: socket.username,
        isMuted: false
      });
      
    } catch (error) {
      log.error(`voice-join error: ${error.message}`, { stack: error.stack });
      
      if (typeof callback === 'function') {
        callback({ success: false, error: 'Failed to join voice chat' });
      }
    }
  });

  /**
   * Leave voice chat
   * Cleans up participant data and notifies others
   */
  socket.on('voice-leave', async (data, callback) => {
    try {
      const voiceRoom = socket.voiceRoom;
      
      if (!voiceRoom) {
        if (typeof callback === 'function') {
          callback({ success: true });
        }
        return;
      }
      
      // Remove from participants
      const removed = removeParticipant(voiceRoom, socket.id);
      
      // Leave socket room
      socket.leave(voiceRoom);
      socket.voiceRoom = null;
      
      if (removed) {
        log.info(`[Voice] ${socket.username} left voice chat`);
        
        // Notify other participants
        io.to(voiceRoom).emit('voice-user-left', {
          socketId: socket.id,
          userId: socket.userId,
          username: socket.username
        });
      }
      
      if (typeof callback === 'function') {
        callback({ success: true });
      }
      
    } catch (error) {
      log.error(`voice-leave error: ${error.message}`, { stack: error.stack });
      
      if (typeof callback === 'function') {
        callback({ success: false, error: 'Failed to leave voice chat' });
      }
    }
  });

  /**
   * WebRTC Offer - sent to initiate connection with a peer
   * Relay to the target peer
   */
  socket.on('voice-offer', async (data) => {
    try {
      const { targetSocketId, offer } = data;

      if (!targetSocketId || !offer) {
        log.warn(`voice-offer: Invalid data from ${socket.username}`);
        return;
      }

      if (!canSignal(io, socket, targetSocketId)) {
        log.warn(`voice-offer: ${socket.username} tried to signal ${targetSocketId} outside their voice room`);
        return;
      }

      log.debug(`[Voice] ${socket.username} sending offer to ${targetSocketId}`);

      // Relay offer to target peer
      io.to(targetSocketId).emit('voice-offer', {
        fromSocketId: socket.id,
        fromUserId: socket.userId,
        fromUsername: socket.username,
        offer
      });
      
    } catch (error) {
      log.error(`voice-offer error: ${error.message}`, { stack: error.stack });
    }
  });

  /**
   * WebRTC Answer - response to an offer
   * Relay to the initiating peer
   */
  socket.on('voice-answer', async (data) => {
    try {
      const { targetSocketId, answer } = data;

      if (!targetSocketId || !answer) {
        log.warn(`voice-answer: Invalid data from ${socket.username}`);
        return;
      }

      if (!canSignal(io, socket, targetSocketId)) {
        log.warn(`voice-answer: ${socket.username} tried to signal ${targetSocketId} outside their voice room`);
        return;
      }

      log.debug(`[Voice] ${socket.username} sending answer to ${targetSocketId}`);

      // Relay answer to target peer
      io.to(targetSocketId).emit('voice-answer', {
        fromSocketId: socket.id,
        fromUserId: socket.userId,
        fromUsername: socket.username,
        answer
      });
      
    } catch (error) {
      log.error(`voice-answer error: ${error.message}`, { stack: error.stack });
    }
  });

  /**
   * ICE Candidate - exchange network information for NAT traversal
   * Relay to the target peer
   */
  socket.on('voice-ice-candidate', async (data) => {
    try {
      const { targetSocketId, candidate } = data;

      if (!targetSocketId) {
        log.warn(`voice-ice-candidate: No target specified from ${socket.username}`);
        return;
      }

      if (!canSignal(io, socket, targetSocketId)) {
        // Silently drop — ICE chatter is high-volume; don't log on every spam attempt.
        return;
      }

      // Relay ICE candidate to target peer
      io.to(targetSocketId).emit('voice-ice-candidate', {
        fromSocketId: socket.id,
        candidate
      });
      
    } catch (error) {
      log.error(`voice-ice-candidate error: ${error.message}`, { stack: error.stack });
    }
  });

  /**
   * Toggle mute state
   * Updates local state and broadcasts to all participants
   */
  socket.on('voice-mute-toggle', async (data, callback) => {
    try {
      const { isMuted } = data;
      const voiceRoom = socket.voiceRoom;
      
      if (!voiceRoom) {
        if (typeof callback === 'function') {
          callback({ success: false, error: 'Not in voice chat' });
        }
        return;
      }
      
      // Update mute state
      const updated = updateParticipantMuteState(voiceRoom, socket.id, isMuted);
      
      if (updated) {
        log.debug(`[Voice] ${socket.username} ${isMuted ? 'muted' : 'unmuted'}`);
        
        // Broadcast to all participants including sender
        io.to(voiceRoom).emit('voice-mute-changed', {
          socketId: socket.id,
          userId: socket.userId,
          username: socket.username,
          isMuted
        });
      }
      
      if (typeof callback === 'function') {
        callback({ success: true, isMuted });
      }
      
    } catch (error) {
      log.error(`voice-mute-toggle error: ${error.message}`, { stack: error.stack });
      
      if (typeof callback === 'function') {
        callback({ success: false, error: 'Failed to toggle mute' });
      }
    }
  });

  /**
   * Get current voice chat participants
   * Returns list of all users in the voice room
   */
  socket.on('voice-get-participants', async (data, callback) => {
    try {
      const voiceRoom = socket.voiceRoom;
      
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
      log.error(`voice-get-participants error: ${error.message}`, { stack: error.stack });
      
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
      const voiceRoom = socket.voiceRoom;
      
      if (voiceRoom) {
        const removed = removeParticipant(voiceRoom, socket.id);
        
        if (removed) {
          log.info(`[Voice] ${socket.username} disconnected from voice chat`);
          
          // Notify remaining participants
          io.to(voiceRoom).emit('voice-user-left', {
            socketId: socket.id,
            userId: socket.userId,
            username: socket.username
          });
        }
      }
    } catch (error) {
      log.error(`voice disconnect cleanup error: ${error.message}`);
    }
  });
}

module.exports = {
  registerVoiceChatHandlers,
  getParticipants,
  getVoiceRoomName
};
