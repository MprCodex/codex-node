<div align="center">

# CodeX — Backend

### Real-time collaborative coding platform with per-project Docker sandboxes

A distributed backend that lets teams write, run, and preview real code **together** —
each project isolated in its own on-demand Docker container, synchronized live over WebSockets.

`Node.js` · `Express` · `Socket.io` · `MongoDB` · `Redis` · `Docker Engine API` · `JWT` · `Groq LLM`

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
│  Express API  +  Socket.io server        (JWT-authenticated) │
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
| **Concurrency control** | Pessimistic, TTL-expiring file locks (MongoDB TTL indexes) so a disconnected user can never deadlock a file. |
| **Race-safe resource allocation** | Dynamic host-port allocation using an atomic TCP-bind probe (`net.createServer`) instead of shelling out — correct under concurrent container creation. |
| **Auth & security** | JWT over both HTTP headers and the WebSocket handshake, bcrypt password hashing, Helmet headers, CORS allow-listing, request rate limiting, and path-traversal-safe file I/O. |
| **Caching & distributed state** | Redis (via the Upstash REST client) for caching, locks, and rate-limit counters — runs against a local Upstash-compatible proxy in dev, a managed instance in prod, with zero code change. |
| **Background workers** | Resource monitor and idle-checker jobs decoupled from the request path. |
| **AI integration** | Groq-powered code completion, an "error detective," inline explanation, and a lightweight long-term memory module — cleanly isolated under `src/ai-modules`. |
| **Ops & DX** | Multi-stage Docker build, `tini` init + health checks, a single-command Compose stack (Mongo + Redis + SRH proxy + image builder + API), and a custom async-safe, module-tagged logger. |

---

## Tech Stack

- **Runtime / API:** Node.js 18+, Express, Socket.io
- **Data:** MongoDB (native driver, indexed collections + TTL), Redis via `@upstash/redis`
- **Execution:** Docker Engine, 15+ pre-built language images (Python, Node, Next.js, React, Go, Java, C/C++, C#, Kotlin, PHP, Ruby, Django, Angular, HTML/CSS …)
- **Auth & security:** jsonwebtoken, bcryptjs, Helmet, express-validator
- **AI:** Groq SDK (Llama 3.x models)
- **Infra:** Docker Compose, multi-stage Dockerfile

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
├── server.js            # entry point — Express + Socket.io bootstrap
├── config/              # database, redis, container configuration
├── middleware/          # auth, teamAuth, rate limiting, error handling
├── models/              # MongoDB collections + index definitions
├── routes/              # REST: auth · teams · projects · files · containers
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

---

<div align="center">
Part of <b>CodeX</b> — see the <a href="../frontend/README.md">frontend README</a> for the collaborative IDE UI.
</div>
