/**
 * Application factory — builds the Fastify instance with every plugin, route
 * and the Socket.io server attached, without listening. `server.ts` owns the
 * process lifecycle; tests call `buildApp()` and use `app.inject()`.
 */
import { execFile } from 'node:child_process';
import Fastify, { LogController, type FastifyBaseLogger } from 'fastify';
import cors from '@fastify/cors';
import formbody from '@fastify/formbody';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import sjson from 'secure-json-parse';
import { Server } from 'socket.io';

import { env } from './config/env';
import { Models } from './models';
import { authenticate, requireAdmin } from './plugins/auth';
import { errorHandler, notFoundHandler, registerRequestLogger } from './plugins/errorHandler';
import { RateLimitError } from './utils/errors';
import { rootLogger, serverLogger as log } from './utils/logger';
import type { AppServer } from './types/socket';

import authRoutes from './routes/auth.routes';
import projectRoutes from './routes/project.routes';
import teamRoutes from './routes/team.routes';
import fileRoutes from './routes/file.routes';
import containerRoutes from './routes/container.routes';
import rtcRoutes from './routes/rtc.routes';
import chatRoutes from './routes/chat.routes';
import { aiRoutes } from './ai-modules';
import { initializeSocketHandlers } from './sockets';
import portManager from './utils/portManager';
import resourceMonitor from './jobs/resourceMonitor';

const DEFAULT_DEV_ORIGINS = [
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
];

const DOCKER_CHECK_TTL_MS = 15_000;
let dockerCheck: { at: number; result: Promise<boolean> } | undefined;

/**
 * `docker info` without blocking the event loop (DockerUtils.isDockerAvailable is
 * spawnSync), bounded by a timeout and cached so a flood of public /ready
 * probes costs at most one child process per TTL.
 */
function isDockerReady(): Promise<boolean> {
  if (!dockerCheck || Date.now() - dockerCheck.at > DOCKER_CHECK_TTL_MS) {
    const result = new Promise<boolean>((resolve) => {
      execFile('docker', ['info'], { timeout: 2000 }, (error) => resolve(!error));
    });
    dockerCheck = { at: Date.now(), result };
  }
  return dockerCheck.result;
}

type OriginCallback = (err: Error | null, allow: boolean) => void;

/** One origin policy shared by HTTP (@fastify/cors) and Socket.io. */
function buildOriginPolicy() {
  const allowlist = env.CORS_ALLOWED_ORIGINS.length ? env.CORS_ALLOWED_ORIGINS : DEFAULT_DEV_ORIGINS;
  const allowAll = env.CORS_ALLOW_ALL || allowlist.includes('*');
  const origin = allowAll
    ? true
    : (reqOrigin: string | undefined, callback: OriginCallback) =>
        // No Origin header = same-origin / non-browser client.
        callback(null, !reqOrigin || allowlist.includes(reqOrigin));
  return { origin, description: allowAll ? '*' : allowlist.join(', ') };
}

export async function buildApp() {
  const app = Fastify({
    loggerInstance: rootLogger as FastifyBaseLogger,
    logController: new LogController({ disableRequestLogging: true }),
    // Trust one proxy hop so request.ip is right behind ngrok / a reverse proxy.
    trustProxy: (_address, hop) => hop < 1,
    bodyLimit: env.BODY_LIMIT_BYTES,
    routerOptions: { ignoreTrailingSlash: true },
  }).withTypeProvider<TypeBoxTypeProvider>();

  const { origin, description } = buildOriginPolicy();
  log.info(`Socket/HTTP allowed origins: ${description}`);

  // ── Socket.io shares Fastify's HTTP server ────────────────────────────────
  const io: AppServer = new Server(app.server, {
    cors: { origin, credentials: true },
  });
  app.decorate('io', io);
  // preClose, not onClose: Fastify waits for open connections before onClose,
  // and a connected WebSocket never ends on its own — shutdown would hang until
  // the forced-exit timer. Dropping the sockets first lets the server drain.
  app.addHook('preClose', async () => {
    await io.close();
  });

  // Slots populated by the auth hooks (see plugins/auth.ts).
  app.decorateRequest('user', null as never);
  app.decorateRequest('team', null as never);
  app.decorateRequest('project', null as never);

  // ── Body parsing ──────────────────────────────────────────────────────────
  // The web client always sends `Content-Type: application/json`, including on
  // body-less POST/DELETE calls. Express treated that as `{}`; Fastify's stock
  // parser rejects it, so parse JSON ourselves (still prototype-poisoning safe).
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (_request, body, done) => {
    const text = typeof body === 'string' ? body.trim() : '';
    if (!text) return done(null, {});
    try {
      done(null, sjson.parse(text));
    } catch (error) {
      (error as { statusCode?: number }).statusCode = 400;
      done(error as Error, undefined);
    }
  });
  await app.register(formbody);

  // ── Security / platform plugins ───────────────────────────────────────────
  await app.register(helmet, {
    // JSON API: the only HTML we serve is Swagger UI, which ships its own CSP.
    contentSecurityPolicy: false,
  });
  await app.register(cors, {
    origin,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    // Lets the cross-origin web client read the project download's filename.
    exposedHeaders: ['Content-Disposition'],
  });
  // Opt-in per route: `config: { rateLimit: { max, timeWindow } }` (AUDIT-018).
  await app.register(rateLimit, {
    global: false,
    errorResponseBuilder: (_request, context) => new RateLimitError(Math.ceil(context.ttl / 1000)),
  });

  if (env.ENABLE_API_DOCS) {
    await app.register(swagger, {
      openapi: {
        info: {
          title: 'CodeX API',
          description:
            'REST API of the CodeX collaborative cloud IDE. Real-time features (editing, terminal, voice/video signaling, chat) run over Socket.io on the same origin.',
          version: '2.0.0',
        },
        components: {
          securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
        },
        security: [{ bearerAuth: [] }],
      },
    });
    await app.register(swaggerUi, { routePrefix: '/docs' });
  }

  app.setErrorHandler(errorHandler);
  app.setNotFoundHandler(notFoundHandler);
  if (!env.isProduction || env.ENABLE_REQUEST_LOGGING) registerRequestLogger(app);

  // ── Health ────────────────────────────────────────────────────────────────
  // Public endpoint returns a minimal payload only (AUDIT-031).
  app.get('/health', { schema: { tags: ['health'], security: [] } }, async () => ({
    status: 'ok',
    timestamp: new Date().toISOString(),
  }));

  // Readiness: can this instance serve requests? Mongo is required; Docker is
  // reported but optional (auth, teams and chat work without it).
  app.get('/ready', { schema: { tags: ['health'], security: [] } }, async (_request, reply) => {
    let database = false;
    try {
      await Models.getDB().command({ ping: 1 }); // getDB() throws when not connected yet
      database = true;
    } catch {
      // reported as database: false
    }
    const checks = { database, docker: await isDockerReady() };
    return reply.code(database ? 200 : 503).send({ status: database ? 'ready' : 'not-ready', checks });
  });

  app.get(
    '/api/admin/health',
    { onRequest: [authenticate, requireAdmin], schema: { tags: ['health'] } },
    async () => {
      const base = { status: 'ok', timestamp: new Date().toISOString(), uptime: process.uptime() };
      try {
        return { ...base, ports: portManager.getStats(), system: await resourceMonitor.getSystemStats() };
      } catch (error) {
        return { ...base, error: (error as Error).message };
      }
    },
  );

  // ── API routes ────────────────────────────────────────────────────────────
  await app.register(authRoutes, { prefix: '/api/auth' });
  await app.register(projectRoutes, { prefix: '/api/projects' });
  await app.register(teamRoutes, { prefix: '/api/teams' });
  await app.register(fileRoutes, { prefix: '/api/files' });
  await app.register(containerRoutes, { prefix: '/api/containers' });
  await app.register(rtcRoutes, { prefix: '/api/rtc' });
  await app.register(chatRoutes, { prefix: '/api/chat' });
  await app.register(aiRoutes, { prefix: '/api/ai' });

  initializeSocketHandlers(io);

  return app;
}

export type App = Awaited<ReturnType<typeof buildApp>>;
