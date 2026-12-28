# Voice, Video and Screen Share (WebRTC)

Every project has one call. Media flows peer-to-peer between browsers (WebRTC mesh); the backend only
relays signaling over Socket.io and hands out STUN/TURN configuration. Nothing is recorded or mixed on the server.

- Signaling: `backend/src/sockets/voiceChatHandlers.ts`
- ICE configuration: `backend/src/routes/rtc.routes.ts`
- Client: `frontend/src/hooks/use-voice-chat.ts`, `frontend/src/components/voice-chat/`

## Model

- **Room**: `voice:<teamId>-<projectId>`. A socket must have joined the project (`join-project`) before `voice-join`,
  and is in at most one voice room. Leaving or switching the project, joining another voice room, or
  disconnecting removes it from the call and emits `voice-user-left`.
- **Mesh**: each participant holds one `RTCPeerConnection` per other participant.
- **Tracks per peer**: one audio track (microphone) and **at most one video track** — the camera *or* the screen.
  - Starting a screen share replaces the camera track (`RTCRtpSender.replaceTrack`); stopping it restores the
    camera if it was on.
  - `isVideoOn` = "is sending the camera", `isScreenSharing` = "is sending the screen". They are never both true;
    the server forces `isVideoOn = false` whenever `isScreenSharing` is true.
- **Participant** (same shape in the `voice-join` ack, `voice-user-joined` and `voice-get-participants`):

  ```ts
  { socketId: string, userId: string, username: string, isMuted: boolean, isVideoOn: boolean, isScreenSharing: boolean }
  ```

  State lives in memory on the backend instance and starts as `false` for all three flags on every `voice-join`.

## Socket.io events

All client payloads are validated on the server; acks are optional.

| Client -> server | Payload | Ack |
| --- | --- | --- |
| `voice-join` | `{}` | `{ success: true, participants }` \| `{ success: false, error, code? }` |
| `voice-leave` | `{}` | `{ success: true }` |
| `voice-offer` | `{ targetSocketId, offer }` | - |
| `voice-answer` | `{ targetSocketId, answer }` | - |
| `voice-ice-candidate` | `{ targetSocketId, candidate }` | - |
| `voice-mute-toggle` | `{ isMuted }` | `{ success: true, isMuted }` \| `{ success: false, error }` |
| `voice-media-state` | `{ isVideoOn?, isScreenSharing? }` | `{ success: true, isVideoOn, isScreenSharing }` \| `{ success: false, error }` |
| `voice-get-participants` | `{}` | `{ success, participants, error? }` |

| Server -> client | Sent to | Payload |
| --- | --- | --- |
| `voice-user-joined` | others in the room | participant |
| `voice-user-left` | room | `{ socketId, userId, username }` |
| `voice-offer` | target peer | `{ fromSocketId, fromUserId, fromUsername, offer }` |
| `voice-answer` | target peer | `{ fromSocketId, fromUserId, fromUsername, answer }` |
| `voice-ice-candidate` | target peer | `{ fromSocketId, candidate }` |
| `voice-mute-changed` | room, including sender | `{ socketId, userId, username, isMuted }` |
| `voice-media-changed` | room, including sender | `{ socketId, userId, username, isVideoOn, isScreenSharing }` |

Notes:

- `voice-join` on a full room answers `{ success: false, error: 'Voice room is full (max N participants)', code: 'ROOM_FULL' }`.
  Re-joining the room the socket is already in is always allowed (and resets its flags).
- `voice-media-state` requires being in a voice room (`'Not in voice chat'` otherwise). Only the keys present in
  the payload change; any value other than `true` counts as `false`.
- Offers, answers and ICE candidates are relayed only when sender and target are in the same voice room
  (AUDIT-008); anything else is dropped. SDP and candidates are opaque to the server.

## Negotiation and renegotiation

There are no video-specific signaling events. Adding or removing the video track fires `negotiationneeded` on the
peer connection, and the new offer/answer travels over the same `voice-offer` / `voice-answer` events used for the
initial connection. Swapping camera <-> screen uses `replaceTrack` and needs no renegotiation at all.

Because either side can now start an offer at any time, the client uses the **perfect negotiation** pattern:

- Each pair has one *polite* and one *impolite* peer, decided deterministically from the two socket ids.
- On an offer collision (an offer arrives while a local offer is pending) the impolite peer ignores the incoming
  offer; the polite peer rolls back its own offer and accepts the incoming one.
- ICE candidates that arrive before a remote description is set are queued, then applied.

`voice-media-state` is purely informational for the UI (camera / screen badges, which tile to enlarge); the media
itself follows the tracks.

## ICE: STUN and TURN

Clients fetch their ICE configuration instead of hard-coding it, so TURN credentials never ship in the web bundle:

```
GET /api/rtc/ice-servers            (Authorization: Bearer <token>)
-> { "iceServers": [{ "urls": string[], "username"?: string, "credential"?: string }], "ttl": number }
```

`ttl` is the credential lifetime in seconds; refetch before starting a call once it has elapsed.

| Env var | Meaning |
| --- | --- |
| `STUN_URLS` | Comma-separated STUN URLs. Unset = public Google STUN servers. |
| `TURN_URLS` | Comma-separated TURN URLs. Only advertised together with credentials (below). |
| `TURN_SECRET` | coturn `use-auth-secret` shared secret; the endpoint issues time-limited per-user credentials. |
| `TURN_USERNAME` / `TURN_CREDENTIAL` | Static long-term credentials, used when `TURN_SECRET` is not set. |
| `TURN_CREDENTIAL_TTL_SECONDS` | Lifetime of generated credentials and the returned `ttl` (default 3600). |
| `VOICE_MAX_PARTICIPANTS` | Room cap enforced by `voice-join` (default 8). |

Without TURN, peers behind symmetric NATs or strict firewalls cannot connect (typical symptom: one-way or no
media). Run a TURN server (e.g. coturn) for anything beyond a LAN demo.

## Mesh limits

In a mesh every participant uploads its audio and video to every other participant, so upstream bandwidth and
encoding cost grow with `N - 1` and the room has `N * (N - 1) / 2` connections. Audio alone is comfortable at the
default cap of 8; with several cameras or a screen share on, expect roughly 4-6 to be the practical limit on
ordinary connections. Raise `VOICE_MAX_PARTICIPANTS` with care; larger rooms need an SFU, which this design does
not include.

Participant state is in memory per backend instance, so the call (like the rest of the Socket.io layer) assumes
all sockets of a project reach the same instance — see `HORIZONTAL_SCALING.md`.

## Common issues

- **Microphone / camera blocked**: the browser permission was denied; the user must allow it for the site.
- **Screen share ends from the browser's own "Stop sharing" bar**: the client listens for the track's `ended`
  event, restores the camera if it was on and sends `voice-media-state`.
- **No or one-way media on some networks**: ICE failure; configure TURN.
- **Echo**: echo cancellation is on; headphones still help.
- **`ROOM_FULL`**: the call reached `VOICE_MAX_PARTICIPANTS`.
