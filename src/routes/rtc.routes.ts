/**
 * WebRTC configuration for the in-project voice / video call.
 *
 * The call is a peer-to-peer mesh, so peers behind symmetric NATs need a TURN
 * relay. Credentials must not be baked into the web bundle; the client fetches
 * them here instead. Supports static credentials or coturn's time-limited
 * `use-auth-secret` scheme (TURN REST API).
 */
import { createHmac } from 'node:crypto';
import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { authenticate } from '../plugins/auth';

export interface IceServer {
  urls: string[];
  username?: string;
  credential?: string;
}

const DEFAULT_STUN = ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'];
const list = (value: string | undefined): string[] =>
  (value || '').split(',').map((v) => v.trim()).filter(Boolean);

export function buildIceServers(userId: string, now = Date.now()): { iceServers: IceServer[]; ttl: number } {
  const ttl = Number.parseInt(process.env.TURN_CREDENTIAL_TTL_SECONDS || '', 10) || 3600;
  const stun = list(process.env.STUN_URLS);
  const iceServers: IceServer[] = [{ urls: stun.length ? stun : DEFAULT_STUN }];

  const turn = list(process.env.TURN_URLS);
  if (turn.length) {
    if (process.env.TURN_SECRET) {
      // coturn `use-auth-secret`: username = "<expiry>:<id>", credential = HMAC-SHA1.
      const username = `${Math.floor(now / 1000) + ttl}:${userId}`;
      const credential = createHmac('sha1', process.env.TURN_SECRET).update(username).digest('base64');
      iceServers.push({ urls: turn, username, credential });
    } else if (process.env.TURN_USERNAME && process.env.TURN_CREDENTIAL) {
      iceServers.push({
        urls: turn,
        username: process.env.TURN_USERNAME,
        credential: process.env.TURN_CREDENTIAL,
      });
    }
  }

  return { iceServers, ttl };
}

const rtcRoutes: FastifyPluginAsyncTypebox = async (app) => {
  app.addHook('onRequest', authenticate);

  /** GET /api/rtc/ice-servers — STUN/TURN servers for RTCPeerConnection. */
  app.get('/ice-servers', { schema: { tags: ['rtc'] } }, async (request) =>
    buildIceServers(request.user.userId),
  );
};

export default rtcRoutes;
