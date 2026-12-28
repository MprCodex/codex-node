<div align="center">

# CodeX — Backend

### Real-time collaborative coding platform with per-project Docker sandboxes

A distributed backend that lets teams write, run, and preview real code **together** —
each project isolated in its own on-demand Docker container, synchronized live over WebSockets.

`Node.js` · `TypeScript` · `Fastify` · `Socket.io` · `MongoDB` · `Redis` · `Docker Engine API` · `JWT` · `Groq LLM`

</div>

---

## The Problem

A browser-based IDE where multiple people edit and execute code together runs headfirst into
four hard problems that don't exist in a normal web app:

1. **Isolation & security** — every project needs a real runtime (Python, Node, Next.js, Go, Java, …)
   with arbitrary user code executing inside it. One tenant's `while(true)` or `rm -rf` must never
   touch another's, or the host.
2. **Concurrency** — several developers editing the same files at the same time will corrupt each
   other's work unless writes are coordinated.
3. **Resource economics** — a fresh container per request takes 10–30s to boot; keeping every
   container running forever burns memory. Neither extreme is viable.
4. **State across a network boundary** — the editor lives in the browser, the code runs in a
   container on the server, and the two must stay byte-for-byte in sync in real time.

## The Solution

CodeX gives **every project its own sandboxed Docker container**, provisioned **on demand** the
first time the project is opened and reused across sessions. A WebSocket layer keeps every
connected teammate's editor, terminal, and file tree in sync, while **pessimistic file locking**
prevents two people from writing the same file at once. Idle containers are **paused** (frozen in
memory, instant resume) and eventually **stopped** to reclaim resources — a lifecycle state machine
that trades a few hundred milliseconds for a large drop in idle cost.

The backend talks to the **host Docker daemon directly** (via the mounted socket), building and
launching sibling containers itself — no orchestration platform required — which makes the whole
system a self-contained demonstration of container orchestration from first principles.

---

## Architecture

```
        Browser (Next.js + Monaco)
        │  REST (auth, CRUD)        │  WebSocket (edits, terminal, presence)
        ▼                           ▼
┌─────────────────────────────────────────────────────────────┐
│  Fastify API  +  Socket.io server        (JWT-authenticated) │
│  auth · teams · projects · files · containers · AI           │
├─────────────────────────────────────────────────────────────┤
│  Service layer                                               │
│  ContainerService ─┬─ OnDemandContainerService (default)     │
│                    └─ Pool manager (opt-in, pre-warmed)      │
│  FileService · TerminalService · AI modules (Groq)           │
├───────────────┬───────────────────────────┬─────────────────┤
│  MongoDB      │  Redis (Upstash REST)      │  Host Docker    │
│  users/teams  │  cache · locks · rate-limit│  daemon         │
│  projects     │                            │  ┌───────────┐  │
│  fileLocks(TTL)│                           │  │ per-proj  │  │
│  sessions     │                            │  │ container │  │
│  containerMaps│                            │  │ :port     │  │
└───────────────┴───────────────────────────┴──┴───────────┴──┘
```

See [ARCHITECTURE.md](ARCHITECTURE.md) for the full component breakdown and data-flow diagrams,
and [run.md](run.md) for one-command local startup.

---

## Concepts & Engineering Demonstrated

This backend was deliberately built to cover the full stack of a modern distributed system:

| Domain | What's implemented |
|---|---|
| **Container orchestration** | Programmatic control of the host Docker Engine — build, run, exec, pause, stop, remove — for 15+ language runtimes, without Kubernetes or a cloud provider. |
| **Container lifecycle** | On-demand provisioning + a pause → stop → remove state machine driven by activity, balancing startup latency against idle memory. |
| **Real-time systems** | Socket.io rooms scoped per `team:project`; live file edits, terminal streaming, user presence, and cursor broadcast. |
| **Team chat** | Persistent per-project chat over Socket.io (`chat-send` / `chat-history` / `chat-typing`) with cursor-paged history, per-socket rate limiting, and REST history + moderation under `/api/chat`. |
| **Concurrency control** | Pessimistic, TTL-expiring file locks (MongoDB TTL indexes) so a disconnected user can never deadlock a file. |
| **Race-safe resource allocation** | Dynamic host-port allocation using an atomic TCP-bind probe (`net.createServer`) instead of shelling out — correct under concurrent container creation. |
| **Auth & security** | JWT over both HTTP headers and the WebSocket handshake, bcrypt password hashing, Helmet headers, CORS allow-listing, request rate limiting, and path-traversal-safe file I/O. |
| **Caching & distributed state** | Redis (via the Upstash REST client) for caching, locks, and rate-limit counters — runs against a local Upstash-compatible proxy in dev, a managed instance in prod, with zero code change. |
| **Background workers** | Resource monitor and idle-checker jobs decoupled from the request path. |
| **AI integration** | Groq-powered code completion, an "error detective," inline explanation, and a lightweight long-term memory module — cleanly isolated under `src/ai-modules`. |
| **Ops & DX** | Strict TypeScript end to end, OpenAPI/Swagger UI generated from the route schemas (`/docs`), multi-stage Docker build, `tini` init + health checks, a single-command Compose stack (Mongo + Redis + SRH proxy + image builder + API), and a module-tagged structured (pino) logger. |

---

## Tech Stack

- **Runtime / API:** Node.js 20+, TypeScript (strict), Fastify 5, Socket.io
- **Data:** MongoDB (native driver, indexed collections + TTL), Redis via `@upstash/redis`
- **Execution:** Docker Engine, 15+ pre-built language images (Python, Node, Next.js, React, Go, Java, C/C++, C#, Kotlin, PHP, Ruby, Django, Angular, HTML/CSS …)
- **Auth & security:** jsonwebtoken, bcryptjs, `@fastify/helmet`, `@fastify/rate-limit`, TypeBox request schemas
- **AI:** Groq SDK (Llama 3.x models)
- **Infra:** Docker Compose, multi-stage Dockerfile
- **Tooling:** `tsc` build, `tsx` watch mode, Vitest, ESLint (typescript-eslint)

## Getting Started

The entire stack — API, MongoDB, Redis, and all language images — comes up with one command.
Full first-time-build and day-to-day instructions are in **[run.md](run.md)**:

```bash
cd backend
docker compose up --build -d      # first time (builds backend + language images)
curl http://localhost:2000/health # -> {"status":"ok"}
```

## Project Structure

```
backend/src/
├── server.ts            # entry point — process lifecycle (listen, jobs, graceful shutdown)
├── app.ts               # buildApp() factory — Fastify plugins, routes, Socket.io
├── config/              # env (typed), database, redis, container configuration
├── plugins/             # auth hooks (authenticate, team/project access), error handler
├── types/               # shared types: Mongo documents, socket events, Fastify augmentation
├── models/              # typed MongoDB collections + index definitions
├── routes/              # REST: auth · teams · projects · files · containers · rtc
├── services/            # ContainerService · OnDemand · File · Terminal
├── sockets/             # WebSocket handlers: collaboration, locks, terminal,
│                        #   file CRUD, sessions, voice chat, container events
├── jobs/                # background workers (resource monitor, idle check)
├── ai-modules/          # Groq: completion · error-detective · explanation · langmem
└── utils/               # docker, portManager, logger, errors, path safety

backend/docker/images/   # Dockerfiles for 15+ project runtimes
```

> API reference: the full endpoint catalog lives in [ARCHITECTURE.md](ARCHITECTURE.md) and the
> importable [CodeX-API-Collection.json](CodeX-API-Collection.json) (Postman/Hoppscotch).
> When running outside production (or with `ENABLE_API_DOCS=true`) an interactive
> Swagger UI generated from the route schemas is served at `/docs`.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | `tsx watch src/server.ts` — run from source with auto-reload |
| `npm run build` | `tsc` — compile `src/` to `dist/` |
| `npm start` | `node dist/server.js` — run the compiled build |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | Vitest |
| `npm run lint` | ESLint |

Environment variables are documented in [.env.example](.env.example).

## TypeScript + Fastify migration

The backend was originally written in JavaScript on Express and has been ported 1:1 to
**strict TypeScript on Fastify 5** — same HTTP paths, response shapes, socket events and
security checks, with the framework layer rebuilt around types:

- **App factory** — `src/app.ts` exports `buildApp()`, which assembles the Fastify instance
  (plugins, routes, Socket.io) without listening. `src/server.ts` owns the process lifecycle
  (DB connect, `listen`, background jobs, graceful shutdown); tests build the app and use
  `app.inject()` instead of opening a port.
- **Auth as `onRequest` hooks** — the Express middleware became Fastify hooks in
  `src/plugins/auth.ts` (`authenticate`, `requireAdmin`, `verifyTeamMember`, `verifyTeamAdmin`,
  `verifyProjectAccess`). They run before the body is parsed and populate a typed `request.user`.
- **TypeBox schemas** — each route declares its params/query/body once as a TypeBox schema.
  Fastify validates the request against it, TypeScript infers the handler's types from it, and
  `@fastify/swagger` turns it into the OpenAPI document behind `/docs`.
- **Central error handling** — handlers are plain `async` functions; thrown `AppError`
  subclasses are rendered by `src/plugins/errorHandler.ts` as the same `{ error, code, details }`
  JSON as before. Rate limiting is `@fastify/rate-limit`, configured per route.
- **Typed sockets** — the Socket.io server is typed with the client/server event maps in
  `src/types/socket.ts`, and the authenticated user lives on a typed `socket.data`.
- **Typed Mongo collections** — `Models.users()`, `Models.projects()`, … return
  `Collection<Doc>` using the document interfaces in `src/types/models.ts`.
- **Structured logs** — the logger keeps its module-tagged API but is backed by pino
  (`LOG_LEVEL`; pretty-printed in development, JSON in production).

New alongside the port: `GET /api/rtc/ice-servers` returns the STUN/TURN configuration for
WebRTC calls (`STUN_URLS`, `TURN_URLS`, `TURN_SECRET` or `TURN_USERNAME` + `TURN_CREDENTIAL`),
so TURN credentials are never baked into the web bundle.

---

<div align="center">
Part of <b>CodeX</b> — see the <a href="../frontend/README.md">frontend README</a> for the collaborative IDE UI.
</div>
