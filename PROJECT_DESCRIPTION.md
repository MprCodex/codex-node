# CodeX - Real-Time Collaborative Coding Platform

## Overview

CodeX is a backend system for a real-time, multi-user collaborative coding environment — similar to Google Docs but purpose-built for code. It enables teams to write, edit, and execute code together in isolated Docker containers, with real-time synchronization and file-level locking to prevent conflicts.

The project demonstrates end-to-end design of a distributed, container-orchestrated system with real-time capabilities, built without relying on managed cloud abstractions.

---

## Problem Statement

Building a collaborative coding environment presents several fundamental challenges:

1. **Isolation**: Multiple teams running different stacks (Python 3.11 with TensorFlow, Node.js 18 with Express, Next.js 14, etc.) cannot share a single environment without dependency conflicts and security risks.

2. **Real-Time Collaboration**: Multiple developers editing the same project need instant synchronization, but simultaneous edits to the same file create race conditions and data corruption.

3. **Resource Efficiency**: Spinning up a fresh container per request is slow (~10-30 seconds). Keeping all containers running wastes resources. The system needs intelligent lifecycle management.

4. **Fault Isolation**: A runaway process or infinite loop in one user's code must not affect others.

CodeX addresses all of these by giving each project its own sandboxed Docker container while managing resources intelligently through container pooling, activity-based pause/resume, and real-time session management.

---

## System Architecture

```
┌─────────────────────────────────────────────────────────────────────────┐
│                              Client Layer                                │
│              (React + Monaco Editor + Xterm.js + Socket.io)             │
└────────────────────────────────┬────────────────────────────────────────┘
                                 │
              HTTP/REST          │          WebSocket
                                 │
┌────────────────────────────────▼────────────────────────────────────────┐
│                            API Gateway                                   │
│                       Fastify + Socket.io                               │
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐  ┌──────────────┐   │
│  │ Auth        │  │ Teams       │  │ Files       │  │ Containers   │   │
│  │ Routes      │  │ Routes      │  │ Routes      │  │ Routes       │   │
│  └─────────────┘  └─────────────┘  └─────────────┘  └──────────────┘   │
└─────────────────────────────────┬───────────────────────────────────────┘
                                  │
┌─────────────────────────────────▼───────────────────────────────────────┐
│                           Service Layer                                  │
│  ┌──────────────────┐  ┌──────────────────┐  ┌──────────────────────┐  │
│  │ ContainerService │  │ FileService      │  │ TerminalService      │  │
│  │ - Pool/On-demand │  │ - CRUD           │  │ - Command execution  │  │
│  │ - Lifecycle      │  │ - Path validation│  │ - History tracking   │  │
│  │ - Port mapping   │  │ - Lock management│  │ - Session management │  │
│  └──────────────────┘  └──────────────────┘  └──────────────────────┘  │
└─────────────────────────────────┬───────────────────────────────────────┘
                                  │
┌─────────────────────────────────▼───────────────────────────────────────┐
│                      Container Pool Layer                                │
│  ┌────────────────────────────────────────────────────────────────┐    │
│  │  Pre-warmed Container Pool (configurable per framework)        │    │
│  │  ┌──────────┐  ┌──────────┐  ┌──────────┐                     │    │
│  │  │ Python   │  │ Next.js  │  │ Node.js  │   Instant allocation│    │
│  │  │ (3 ready)│  │ (3 ready)│  │ (3 ready)│   < 2 seconds       │    │
│  │  └──────────┘  └──────────┘  └──────────┘                     │    │
│  └────────────────────────────────────────────────────────────────┘    │
│  ┌────────────────────────────────────────────────────────────────┐    │
│  │  Background Jobs                                                │    │
│  │  - Resource Monitor (CPU/Memory/Disk alerts)                    │    │
│  │  - Pool Monitor (health checks, auto-refill)                    │    │
│  │  - Idle Checker (pause/stop inactive containers)                │    │
│  └────────────────────────────────────────────────────────────────┘    │
└─────────────────────────────────┬───────────────────────────────────────┘
                                  │
┌─────────────────────────────────▼───────────────────────────────────────┐
│                       Persistence Layer                                  │
│  ┌──────────────────┐          ┌──────────────────────────────────┐    │
│  │ MongoDB          │          │ File System                       │    │
│  │ - Users/Teams    │          │ /var/codex/projects/              │    │
│  │ - Projects       │          │   └─ {teamId}/                    │    │
│  │ - FileLocks      │          │       └─ {projectId}/             │    │
│  │ - ContainerPool  │          │           └─ mounted to container │    │
│  │ - Sessions       │          │                                   │    │
│  └──────────────────┘          └──────────────────────────────────┘    │
└─────────────────────────────────────────────────────────────────────────┘
```

---

## Technical Implementation

### Core Technologies

| Component | Technology | Purpose |
|-----------|------------|---------|
| Runtime | Node.js 20+ (TypeScript, strict) | Non-blocking I/O for concurrent WebSocket connections |
| Framework | Fastify 5 | REST API routing, hooks, schema validation (TypeBox) + OpenAPI |
| Real-Time | Socket.io | Bidirectional WebSocket communication |
| Database | MongoDB | Document storage for users, teams, projects, sessions |
| Containers | Docker Engine | Isolated execution environments per project |
| Auth | JWT (jsonwebtoken) | Stateless authentication |
| Security | @fastify/helmet, @fastify/rate-limit, bcryptjs | HTTP hardening, password hashing |

### Key Engineering Decisions

**1. Dual-Mode Container Management**

The system supports two container allocation strategies, configurable via environment:

- **Pool Mode** (`ENABLE_CONTAINER_POOL=true`): Pre-warmed containers are created at startup and assigned instantly when a project starts. Containers are returned to the pool on release.
- **On-Demand Mode**: Containers are created per-project and persist until explicitly destroyed. Better for long-running projects with specific configurations.

**2. Container Lifecycle Optimization**

Containers transition through states to balance responsiveness and resource usage:

```
CREATING → RUNNING → PAUSED → STOPPED → REMOVED
              ↑         │
              └─────────┘ (instant resume < 1s)
```

- **Pause** (idle 5+ minutes): Freezes container in memory. Resume is instant.
- **Stop** (paused 30+ minutes): Releases memory but keeps filesystem. Resume in 5-30 seconds.
- **Remove** (stopped 24+ hours or deleted): Full cleanup.

**3. File Locking System**

To prevent concurrent edit conflicts without operational transformation complexity:

- Users acquire file-level locks when opening files
- Locks are broadcast to all team members via WebSocket
- TTL-based expiration prevents deadlocks from disconnected users
- Lock status is persisted and restored on reconnection

**4. Port Management**

Dynamic port allocation for container-host communication:

- Port range is configurable (default: 10000-20000)
- Ports are tracked in-memory during allocation to prevent race conditions
- Released back to available pool on container teardown

**5. Horizontal Scaling Design**

Architecture supports multi-server deployment:

- Sticky sessions for WebSocket affinity (via IP hash at load balancer)
- Shared MongoDB for state
- Redis for cross-server session state (optional)
- Each server maintains its own container pool

---

## Features Implemented

- **Project Templates**: Scaffolding for Python, Node.js, Next.js, Express, Flask, Vue
- **Docker Container Isolation**: Each project runs in its own container with volume-mounted filesystem
- **Container Pool**: Pre-warmed containers for sub-2-second project startup
- **Real-Time Collaboration**: WebSocket-based file editing, cursor tracking, user presence
- **File Locking**: Pessimistic locking to prevent concurrent writes
- **Terminal Access**: Command execution inside containers with streamed output
- **Team Management**: Multi-user teams with role-based access (owner, admin, member)
- **Resource Monitoring**: Background jobs track CPU/memory/disk per container
- **Auto-Pause/Resume**: Idle containers are paused automatically, resumed on user reconnect
- **JWT Authentication**: Secure stateless auth with token refresh

---

## Engineering Challenges Solved

1. **Port Collision Prevention**: Sequential port allocation with in-memory locking to handle concurrent container creation without race conditions.

2. **Container Health Management**: Background jobs perform periodic health checks on pool containers, replacing unhealthy ones automatically.

3. **Session Continuity**: WebSocket reconnection logic restores user state (locks, room membership, container status) seamlessly.

4. **Resource Leak Prevention**: Container mappings are cleaned up on project deletion; orphaned containers are identified and removed by monitoring jobs.

5. **Path Traversal Security**: File service validates and sanitizes all paths to prevent directory escapes.

---

## Current Status & Remaining Work

### Completed

- Core backend API (auth, teams, projects, files, containers)
- Docker container management (both pool and on-demand modes)
- WebSocket real-time system with file locking
- Background monitoring and lifecycle jobs
- Integration and load testing infrastructure
- Multi-stage Dockerfile builds for optimized images
- Horizontal scaling documentation and Nginx configuration

### Planned Improvements

- **Operational Transformation**: Replace pessimistic file locking with OT/CRDT for true simultaneous editing
- **AI Code Assistant Integration**: Add endpoints for AI-powered code completion and suggestions
- **Container Metrics Dashboard**: Expose Prometheus metrics for Grafana visualization (infrastructure exists, UI pending)
- **Git Integration**: Built-in version control with commit/push/pull operations per project
- **Kubernetes Migration**: Move from raw Docker to K8s for production-grade orchestration and auto-scaling
- **Rate Limiting**: Add request throttling to prevent abuse
- **Audit Logging**: Comprehensive activity logging for team compliance needs

---

## Repository Structure

```
backend/
├── src/
│   ├── server.ts              # Application entry point (process lifecycle)
│   ├── app.ts                 # buildApp() factory: Fastify plugins, routes, Socket.io
│   ├── config/                # Typed env, database, Redis, container configuration
│   ├── plugins/               # Auth / team authorization hooks, error handling
│   ├── types/                 # Shared TypeScript types (documents, socket events)
│   ├── models/                # MongoDB schemas (User, Team, Project, File)
│   ├── routes/                # REST API endpoints
│   ├── services/              # Business logic (container, file, terminal)
│   ├── sockets/               # WebSocket event handlers
│   ├── jobs/                  # Background workers (monitoring, idle check)
│   └── utils/                 # Docker utils, logging, port management
├── docker/
│   └── images/                # Dockerfiles for Python, Node.js, Next.js
├── tests/
│   ├── integration/           # Container lifecycle tests
│   └── load/                  # Performance testing scripts
└── docs/
    ├── BACKEND_ARCHITECTURE.md
    ├── CONTAINER_SETUP.md
    ├── HORIZONTAL_SCALING.md
    └── FRONTEND_INTEGRATION.md
```

---

*This project represents approximately 15,000+ lines of backend code, designed with production-grade patterns including graceful shutdown, structured logging, comprehensive error handling, and documented APIs.*
