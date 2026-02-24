# Voice Chat (WebRTC) Overview

## What is WebRTC?
- WebRTC is a browser-native technology that lets users send audio/video directly to each other (peer-to-peer).
- It handles microphone/camera access, network traversal (STUN/TURN), and secure media transport (SRTP) without extra plugins.
- Signaling (who talks to whom) is done by your server; the media itself flows peer-to-peer when possible.

## Our Voice-Only Design
- Audio-only (no video) to keep bandwidth low and reduce CPU usage.
- Mesh topology: every participant opens a direct connection to every other participant (good for small groups, simplest to maintain).
- Automatic join: entering a project auto-joins voice; users can mute, toggle speaker, or leave.

## Key Terms (plain language)
- **Offer / Answer**: A and B exchange session descriptions (SDP) to agree on codecs and transport.
- **ICE candidates**: Network hints (IP/port options) so peers can find a working path through NATs.
- **STUN server**: Tells you your public-facing IP/port so peers can reach you.
- **Signaling server**: Our Socket.io backend that relays offers/answers/ICE between peers.

## Backend (Socket.io) Flow
File: `backend/src/sockets/voiceChatHandlers.js`
- Events:
  - `voice-join`: user joins the voice room for the current project; server returns current participants.
  - `voice-leave`: user exits voice room; cleanup and notify others.
  - `voice-offer` / `voice-answer`: relayed SDP between peers.
  - `voice-ice-candidate`: relayed ICE candidates between peers.
  - `voice-mute-toggle`: broadcast mute state changes.
- State:
  - In-memory map of participants per voice room (socketId, userId, username, isMuted).
  - Voice room name is derived from the project room (per team/project).
- Cleanup:
  - On `voice-leave` or socket `disconnect`, participant is removed and others are notified.

## Frontend Flow (React + WebRTC)
Files: `frontend/src/hooks/use-voice-chat.ts`, `frontend/src/components/voice-chat/index.tsx`
- Auto-join on project entry (can be toggled via `autoJoin`).
- UI controls: mute/unmute mic, speaker on/off (local playback), leave call, participant list with mute indicators.
- WebRTC setup:
  1) Get microphone via `getUserMedia` (audio only, echo cancellation/noise suppression on).
  2) Join voice room via Socket.io; receive current participant list.
  3) For each participant, decide who sends the offer:
     - Lower `socket.id` initiates (prevents offer glare).
  4) Exchange SDP (offer/answer) through Socket.io.
  5) Exchange ICE candidates through Socket.io. Candidates are queued until a remote description exists, then drained.
- Collision handling (glare):
  - Uses a polite/impolite pattern. If both sides create offers, the higher `socket.id` peer rolls back its local offer and accepts the incoming one.
- Speaker toggle: mutes local playback elements only (does not affect others).
- Mute toggle: disables local audio track and notifies peers.

## Networking Notes
- STUN servers: using public Google STUN (`stun:stun.l.google.com:19302`, etc.).
- No TURN server configured. In restrictive NATs, peers might fail to connect. If you need reliability across all networks, add TURN.

## Operational Limits
- Mesh scales well for small groups (e.g., <= 6). For larger rooms, consider an SFU/MCU.
- No recording/mixing on the server; all audio is peer-to-peer.

## Common Issues & Remedies
- **Microphone blocked**: Browser permission needed; user must allow mic.
- **Cannot connect through some networks**: Add TURN for relay fallback.
- **Echo**: Echo cancellation is enabled; recommend headphones for best results.
- **One-way audio**: Often ICE failure; TURN usually fixes.

## How to Extend
- Add TURN: configure TURN credentials and include in `iceServers` on the frontend.
- Add push-to-talk: wrap mute toggle with a keybind that enables mic only while pressed.
- Add participant volume control: per-audio-element gain/volume slider.
- Add join/leave sounds: play short cues when `voice-user-joined`/`voice-user-left` fire.
