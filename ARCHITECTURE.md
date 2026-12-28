# System Architecture

## Overview

The Collaborative Coding Platform is a real-time, multi-user development environment that allows teams to collaboratively edit code, execute it in isolated Docker containers, and see changes in real-time with file-level locking to prevent conflicts.

## Architecture Diagram

```
┌─────────────────────────────────────────────────────────────────┐
│                         Client Layer                             │
│  (React/Vue Frontend with Monaco Editor + Socket.io Client)     │
└────────────┬───────────────────────────────────────────────┬────┘
             │                                                 │
             │ HTTP/REST                                       │ WebSocket
             │                                                 │
┌────────────▼────────────────────────────────────────────────▼────┐
│                      API Gateway Layer                            │
│           (Fastify + Socket.io Server, TypeScript)                │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐          │
│  │ Auth Routes  │  │ Team Routes  │  │ File Routes  │          │
│  └──────────────┘  └──────────────┘  └──────────────┘          │
│  ┌──────────────┐  ┌─────────────────┐  ┌────────────────────┐ │
│  │Project Routes│  │Container Routes │  │WebSocket Handlers  │ │
│  └──────────────┘  └─────────────────┘  └────────────────────┘ │
└────────────┬─────────────────────────────────────────────┬──────┘
             │                                              │
┌────────────▼──────────────────┐            ┌─────────────▼───────┐
│     Service Layer              │            │   Real-Time Layer   │
│  ┌────────────────────────┐   │            │  ┌──────────────┐  │
│  │  Container Service     │   │            │  │File Locking  │  │
│  │  - Assign/Release      │   │            │  │Broadcasting  │  │
│  │  - Start/Stop          │   │            │  │Session Mgmt  │  │
│  │  - Exec Commands       │   │            │  │Container Evt │  │
│  └────────────────────────┘   │            │  └──────────────┘  │
│  ┌────────────────────────┐   │            └─────────────────────┘
│  │  Docker Utils          │   │
│  │  - Pool/Port Mgmt      │   │
│  │  - Health Checks       │   │
│  └────────────────────────┘   │
└────────────┬──────────────────┘
             │
┌────────────▼──────────────────────────────────────┐
│              Container Pool Layer                  │
│  ┌──────────────────────────────────────────────┐ │
│  │     Container Manager (Dual Mode)             │ │
│  │                                               │ │
│  │  Mode 1: On-Demand (Default)                  │ │
│  │  - No containers at startup                   │ │
│  │  - Create when project starts                 │ │
│  │  - Persistent project-container mapping       │ │
│  │                                               │ │
│  │  Mode 2: Pool (ENABLE_CONTAINER_POOL=true)    │ │
│  │  ┌─────────┐ ┌─────────┐ ┌─────────┐        │ │
│  │  │ Python  │ │ Next.js │ │ Node.js │        │ │
│  │  │ (3 ready)│ │ (3 ready)│ │ (3 ready)│       │ │
│  │  └─────────┘ └─────────┘ └─────────┘        │ │
│  └──────────────────────────────────────────────┘ │
│  ┌──────────────────────────────────────────────┐ │
│  │      Background Jobs                          │ │
│  │  - Resource Monitor (system stats)            │ │
│  │  - Pool Monitor (health checks, refill)*      │ │
│  │  - Idle Checker (pause inactive containers)*  │ │
│  │  * Only active in pool mode                   │ │
│  └──────────────────────────────────────────────┘ │
└────────────┬──────────────────────────────────────┘
             │
┌────────────▼──────────────────────────────────────┐
│              Data Persistence Layer                │
│  ┌──────────────────┐    ┌──────────────────┐    │
│  │    MongoDB       │    │ File System      │    │
│  │  - Users         │    │ /var/codex/      │    │
│  │  - Teams         │    │   └─ projects/   │    │
│  │  - Projects      │    │       └─ team1/  │    │
│  │  - FileLocks     │    │           └─ p1/ │    │
│  │  - Sessions      │    │                  │    │
│  │  - ContainerPool │    │                  │    │
│  │  - ContainerMaps │    │                  │    │
│  └──────────────────┘    └──────────────────┘    │
└───────────────────────────────────────────────────┘
             │
┌────────────▼──────────────────────────────────────┐
│           Container Execution Layer                │
│  ┌───────────────────────────────────────────┐   │
│  │           Assigned Containers              │   │
│  │  ┌──────────────┐  ┌──────────────┐       │   │
│  │  │ proj-abc123  │  │ proj-def456  │  ...  │   │
│  │  │ (Next.js)    │  │ (Python)     │       │   │
│  │  │ Port: 10001  │  │ Port: 10002  │       │   │
│  │  │ Active       │  │ Paused       │       │   │
│  │  └──────────────┘  └──────────────┘       │   │
│  └───────────────────────────────────────────┘   │
│           Docker Engine (codex-network)           │
└───────────────────────────────────────────────────┘
```

## Component Details

### 1. Client Layer
- **Technology**: React/Vue with Monaco Editor
- **Responsibilities**:
  - User interface rendering
  - Code editing with syntax highlighting
  - WebSocket connection management
  - Real-time update handling
  - File tree navigation

### 2. API Gateway Layer
- **Technology**: Fastify 5 + Socket.io (TypeScript)
- **Components**:
  - **REST API Endpoints**: Handle CRUD operations
  - **WebSocket Server**: Manage real-time connections
  - **Hooks / plugins**: Authentication and authorization (`onRequest` hooks in `src/plugins/auth.ts`), schema validation (TypeBox), central error handler
- **Responsibilities**:
  - Request routing
  - Authentication/authorization
  - Input validation
  - Error handling
  - Rate limiting

### 3. Business Logic Layer
- **Docker Management**:
  - Build custom Docker images per project
  - Manage container lifecycle
  - Execute commands in containers
  - Stream logs and output
  
- **Boilerplate Initialization**:
  - Generate project templates
  - Create Dockerfiles
  - Install dependencies
  - Configure build tools

### 4. Real-Time Layer
- **File Locking System**:
  - Acquire/release file locks
  - Broadcast lock status to team
  - Prevent concurrent edits
  - TTL-based lock expiration
  
- **Session Management**:
  - Track active users per project
  - Monitor connection status
  - Handle reconnections
  - Auto-pause on disconnect

- **Container Events**:
  - Start/stop container commands
  - Status updates broadcast
  - Command execution relay
  - Log streaming

### 5. Container Management Layer
- **Dual-Mode Architecture**:
  - **On-Demand Mode** (default): Containers created only when projects need them
  - **Pool Mode** (opt-in): Pre-warmed containers for instant allocation
  
- **On-Demand Container Service** (`ENABLE_CONTAINER_POOL=false`):
  - No containers running at startup (only images verified)
  - Creates container when project starts
  - Persistent container-project mapping in MongoDB
  - Same container reused for same project across sessions
  - Auto-resume paused/stopped containers
  
- **Container Pool Manager** (`ENABLE_CONTAINER_POOL=true`):
  - Pre-warms containers for instant allocation
  - Maintains configured pool size per type
  - Handles container recycling
  - Health monitoring and replacement
  
- **Container Service**:
  - Automatically routes to on-demand or pool based on config
  - Manages container lifecycle (start/pause/stop)
  - Handles file sync between host and container
  - Executes commands in containers
  
- **Background Jobs**:
  - **Resource Monitor**: System stats, always active
  - **Pool Monitor**: Health checks, auto-refill (pool mode only)
  - **Idle Checker**: Pauses inactive containers (pool mode only)

### 6. Data Persistence Layer
- **MongoDB Collections**:
  - `users`: User accounts and credentials
  - `teams`: Team information and members
  - `projects`: Project metadata and container info
  - `fileLocks`: Active file locks with TTL
  - `sessions`: Active WebSocket sessions
  - `containerMappings`: Container-to-project assignments
  - `containerPool`: Available pre-warmed containers
  
- **File System**:
  - Project directories under `/var/codex/projects/`
  - Organized by team and project ID
  - Synced to Docker containers

### 7. Container Execution Layer
- **Docker Engine**:
  - Isolated execution environments
  - Resource limits and quotas
  - Network isolation (codex-network)
  - Pre-built images (python, nextjs, nodejs)

## Container Architecture

The system supports two container management modes, configurable via `ENABLE_CONTAINER_POOL`:

### On-Demand Mode (Default)
```
┌──────────────────────────────────────────────────────────────────┐
│              On-Demand Container Service                          │
│                                                                   │
│  Startup: Only verify Docker images exist (no running containers) │
│                                                                   │
│  ┌────────────────────────────────────────────────────────────┐ │
│  │                 Container-Project Mapping (MongoDB)         │ │
│  │                                                             │ │
│  │   projectId: abc123  ──────▶  containerId: xyz789          │ │
│  │   projectId: def456  ──────▶  containerId: uvw123          │ │
│  │                                                             │ │
│  └────────────────────────────────────────────────────────────┘ │
│                                                                   │
│  Lifecycle:                                                       │
│  ┌─────────────┐    ┌──────────────┐    ┌──────────────┐        │
│  │Project Start│───▶│Check Mapping │───▶│Container     │        │
│  └─────────────┘    └──────────────┘    │Exists?       │        │
│                            │            └──────┬───────┘        │
│                            │                   │                 │
│                     ┌──────▼───────┐    ┌──────▼───────┐        │
│                     │ Yes: Resume  │    │ No: Create   │        │
│                     │ if paused    │    │ New Container│        │
│                     └──────────────┘    └──────────────┘        │
└──────────────────────────────────────────────────────────────────┘
```

### Pool Mode (ENABLE_CONTAINER_POOL=true)
```
┌──────────────────────────────────────────────────────────────────┐
│                    Container Pool Manager                         │
│                                                                   │
│  ┌────────────────────────────────────────────────────────────┐ │
│  │                    Available Pool                           │ │
│  │  ┌─────────────┐ ┌─────────────┐ ┌─────────────┐          │ │
│  │  │   Python    │ │   Next.js   │ │   Node.js   │          │ │
│  │  │  Container  │ │  Container  │ │  Container  │          │ │
│  │  │   (ready)   │ │   (ready)   │ │   (ready)   │          │ │
│  │  └─────────────┘ └─────────────┘ └─────────────┘          │ │
│  │  ┌─────────────┐ ┌─────────────┐ ┌─────────────┐          │ │
│  │  │   Python    │ │   Next.js   │ │   Node.js   │          │ │
│  │  │  Container  │ │  Container  │ │  Container  │          │ │
│  │  │   (ready)   │ │   (ready)   │ │   (ready)   │          │ │
│  │  └─────────────┘ └─────────────┘ └─────────────┘          │ │
│  └────────────────────────────────────────────────────────────┘ │
│                                                                   │
│  Lifecycle:                                                       │
│  ┌────────┐    ┌──────────┐    ┌────────┐    ┌──────────┐      │
│  │ Create │───▶│  Ready   │───▶│ Assign │───▶│  Active  │      │
│  └────────┘    └──────────┘    └────────┘    └──────────┘      │
│                      ▲                              │            │
│                      │         ┌───────────┐        │            │
│                      └─────────│  Recycle  │◀───────┘            │
│                                └───────────┘                     │
└──────────────────────────────────────────────────────────────────┘
```

### Mode Comparison
| Aspect | On-Demand (Default) | Pool Mode |
|--------|--------------------|-----------|
| Startup | Fast (no containers) | Slow (creates 9 containers) |
| Memory at Idle | Low | High (9 containers running) |
| Project Start | ~2-5 seconds | Instant |
| Container Reuse | Same container per project | Recycled containers |
| Best For | Development, low traffic | Production, high traffic |

### Container States
| State | Description | Mode |
|-------|-------------|------|
| `ready` | In pool, available for assignment | Pool only |
| `active` | Assigned to project, running | Both |
| `paused` | No active sessions, container paused | Both |
| `stopped` | Container stopped but mapping preserved | On-demand |
| `idle` | Long idle, container stopped | Pool only |
| `recycling` | Being cleaned for return to pool | Pool only |
| `unhealthy` | Failed health checks | Pool only |

### Assignment Flow

**On-Demand Mode:**
```
1. Project created/user joins
2. Check MongoDB for existing container mapping
3a. If mapping exists:
    - Check container status
    - Resume if paused/stopped
    - Return existing container
3b. If no mapping:
    - Create new container
    - Store mapping in MongoDB
    - Copy project files to container
4. Update project with container info
5. Container status → active
```

**Pool Mode:**
```
1. Project created/user joins
2. Request container from pool
3. Pool returns ready container
4. Copy project files to container
5. Create container mapping in DB
6. Update project with container info
7. Container status → active
8. Pool refills asynchronously
```

### Release Flow

**On-Demand Mode:**
```
1. User disconnects / session ends
2. Sync files from container to host
3. Pause container (preserve state)
4. Keep container mapping (reuse later)
5. Update project status
```

**Pool Mode:**
```
1. User disconnects / project deleted
2. Sync files from container to host
3. Pause container (preserve state)
4. If recycling enabled:
   a. Reset container workspace
   b. Return to pool as ready
5. Remove container mapping
6. Update project status
```

## Data Flow

### Project Creation Flow
```
1. User → POST /api/projects/start {type, name, teamId}
2. API validates request & user permissions
3. Generate unique projectId
4. Create project directory: /projects/{projectId}
5. Initialize boilerplate based on type
6. Create Dockerfile
7. Build Docker image: proj-{projectId}-{type}
8. Run container with volume mount
9. Save to MongoDB: projects collection
10. Update team: add projectId to projects array
11. Return project details to client
```

### Real-Time Editing Flow
```
1. User connects via WebSocket with JWT token
2. Server authenticates and joins room: {teamId}-{projectId}
3. User requests to open file
4. Server checks MongoDB for existing lock
5a. If locked: notify user, deny access
5b. If unlocked: create lock, broadcast to team
6. User edits file locally
7. Client sends edit diff via WebSocket
8. Server verifies user has lock
9. Server broadcasts diff to other team members
10. Server writes changes to filesystem
11. Container sees changes via bind mount
```

### Container Lifecycle Flow
```
1. User joins project via WebSocket
2. Check project status in MongoDB
3a. If paused: unpause container
3b. If stopped: start container
4. Update status to 'running'
5. Increment active session count
6. User disconnects
7. Decrement session count
8. If count = 0, wait for idle timeout
9. After timeout, pause container
10. Update status to 'paused'
```

## Security Architecture

### Authentication Flow
```
1. User submits credentials
2. Server validates against MongoDB
3. Generate JWT with userId claim
4. Return token to client
5. Client includes token in:
   - HTTP: Authorization header
   - WebSocket: auth object in handshake
6. Server verifies token (Fastify `onRequest` hook / Socket.io handshake middleware)
7. Attach user info to request/socket
```

### Authorization Layers
1. **Route Level**: Verify user is authenticated
2. **Team Level**: Verify user is team member
3. **Admin Level**: Verify user is team owner/admin
4. **Project Level**: Verify user has access via team
5. **File Level**: Verify user has lock on file

### Security Measures
- JWT-based authentication
- Password hashing with bcrypt
- Path traversal prevention
- CORS configuration
- Helmet security headers
- Input validation with TypeBox route schemas (Fastify/Ajv)
- Rate limiting with `@fastify/rate-limit`
- MongoDB injection prevention (parameterized queries)
- Docker container isolation

## Scalability Considerations

### Current Limitations (MVP)
- Single server instance
- In-memory session tracking
- File system storage
- Direct Docker API calls

### Future Scaling Strategies

#### Horizontal Scaling
```
┌──────────┐     ┌──────────┐     ┌──────────┐
│ Server 1 │     │ Server 2 │     │ Server 3 │
└────┬─────┘     └────┬─────┘     └────┬─────┘
     │                │                │
     └────────┬───────┴────────┬───────┘
              │                │
    ┌─────────▼────┐  ┌────────▼──────┐
    │ Redis Pub/Sub│  │  Shared NFS   │
    │ (WebSocket)  │  │  (Projects)   │
    └──────────────┘  └───────────────┘
```

#### Components to Add
1. **Redis**: 
   - Pub/Sub for WebSocket broadcasting
   - Session storage
   - Distributed file locks
   
2. **Load Balancer**:
   - Nginx or HAProxy
   - Sticky sessions for WebSocket
   
3. **Message Queue**:
   - RabbitMQ or Kafka
   - Container build jobs
   - Background tasks
   
4. **Shared Storage**:
   - NFS or S3
   - Centralized project storage
   
5. **Container Orchestration**:
   - Kubernetes or Docker Swarm
   - Dynamic container placement
   - Resource management

## Performance Optimizations

### Current Optimizations
- MongoDB indexes on frequently queried fields
- TTL indexes for auto-cleanup
- Bind mounts for instant file sync
- Container pause instead of stop
- Namespace-based WebSocket rooms

### Future Optimizations
- Redis caching for read-heavy operations
- CDN for static assets
- Lazy loading of file tree
- Differential sync for large files
- Container pooling (pre-warmed)
- Image layer caching
- Database query optimization
- Connection pooling

## Monitoring & Observability

### Metrics to Track
- Active users per project
- Container resource usage (CPU, memory)
- API response times
- WebSocket message latency
- Database query performance
- File operation throughput
- Error rates and types

### Logging Strategy
- **Async-Safe Logger**: Uses `setImmediate()` to defer I/O, preventing blocking of async operations
- **Module-Tagged Logs**: Each component has a dedicated logger (Server, DB, Docker, Socket, etc.)
- **Structured Format**: `TIMESTAMP LEVEL [MODULE] message`
- **Log Levels**: ERROR, WARN, INFO, DEBUG, TRACE (configurable via `LOG_LEVEL` env)
- **ANSI Colors**: Color-coded output for easy visual parsing in development
- **Pre-configured Loggers**:
  - `serverLogger`, `dbLogger`, `dockerLogger`, `socketLogger`
  - `authLogger`, `fileLogger`, `containerLogger`, `poolLogger`
  - `portLogger`, `projectLogger`, `terminalLogger`, `resourceLogger`
- Request/response logging (optional via `ENABLE_REQUEST_LOGGING`)
- Container build logs
- Database operation logs
- WebSocket event logs

## Disaster Recovery

### Backup Strategy
- MongoDB: Daily automated backups
- Project Files: Incremental backups to S3
- Configuration: Version controlled

### Recovery Procedures
1. Restore MongoDB from backup
2. Restore project files from S3
3. Rebuild Docker images
4. Restart containers
5. Verify data integrity

## TypeScript + Fastify Migration

The backend was ported 1:1 from JavaScript/Express to strict TypeScript on Fastify 5. HTTP
paths, response shapes, socket events and security checks are unchanged; the structure
around them is now:

```
src/
├── server.ts        # process lifecycle: connect DB, listen, start jobs, graceful shutdown
├── app.ts           # buildApp() — Fastify instance + plugins + routes + Socket.io (no listen)
├── config/env.ts    # typed access to core environment variables (loads dotenv)
├── plugins/         # auth.ts (auth/authorization hooks), errorHandler.ts
├── types/           # models.ts (Mongo documents), socket.ts (event maps), fastify.d.ts
├── routes/          # one FastifyPluginAsyncTypebox per resource (auth, teams, projects, files, containers, rtc)
├── models/ services/ sockets/ jobs/ utils/ ai-modules/
```

- **App factory**: `buildApp()` in `app.ts` builds the whole application without opening a
  port, so tests exercise it with `app.inject()`. `server.ts` is the only place that listens,
  starts the background jobs and handles shutdown signals.
- **`onRequest` auth hooks**: what used to be Express middleware (`middleware/auth.js`,
  `middleware/teamAuth.js`) is now a set of hooks in `plugins/auth.ts` — `authenticate`,
  `requireAdmin`, `verifyTeamMember`, `verifyTeamAdmin`, `verifyProjectAccess` — attached per
  plugin or per route. They set the typed `request.user` / `request.team` / `request.project`.
- **TypeBox schemas → validation + OpenAPI**: every route declares params/query/body as TypeBox
  schemas. Fastify validates requests against them, handler types are inferred from them, and
  `@fastify/swagger` generates the OpenAPI document served by Swagger UI at `/docs`
  (`ENABLE_API_DOCS`, on by default outside production).
- **Central error handler**: handlers are plain async functions; thrown `AppError` subclasses
  are rendered by `plugins/errorHandler.ts` as `{ error, code, details }`. Rate limits use
  `@fastify/rate-limit` via per-route `config.rateLimit`.
- **Typed `socket.data`**: the Socket.io server is parameterised with the event maps in
  `types/socket.ts`; per-connection state (authenticated user, joined project) lives on
  `socket.data` with a declared shape.
- **Typed Mongo collections**: `Models.users()`, `Models.teams()`, … return `Collection<Doc>`
  typed by the interfaces in `types/models.ts`.
- **Structured logging**: pino behind the existing module-tagged logger API (`LOG_LEVEL`).
- **WebRTC ICE endpoint**: `GET /api/rtc/ice-servers` (authenticated) returns STUN/TURN servers
  for peer connections, configured by `STUN_URLS`, `TURN_URLS` and either `TURN_SECRET`
  (coturn `use-auth-secret`, time-limited credentials) or `TURN_USERNAME` + `TURN_CREDENTIAL`.

## Technology Stack Summary

| Layer | Technology | Purpose |
|-------|-----------|---------|
| Frontend | React/Vue | UI |
| Editor | Monaco | Code editing |
| Backend | Node.js + TypeScript + Fastify 5 | API server |
| Real-time | Socket.io | WebSocket |
| Database | MongoDB | Data persistence |
| Containers | Docker | Code execution |
| Auth | JWT | Authentication |
| Validation | TypeBox schemas (Fastify/Ajv) | Input validation + OpenAPI (`/docs`) |
| Security | @fastify/helmet, @fastify/rate-limit, bcrypt | Security headers, rate limiting, password hashing |
| Logging | pino (module-tagged wrapper) | Structured, non-blocking logs |
| Tooling | tsc, tsx, Vitest, ESLint | Build, dev watch mode, tests, lint |

## Development Environment Setup

```bash
# Prerequisites
- Node.js 20+
- MongoDB 6+
- Docker Engine
- 4GB+ RAM
- 10GB+ disk space

# Setup Steps
1. Clone repository
2. npm install
3. Configure .env
4. Create /projects directory
5. Start MongoDB
6. npm run dev          # tsx watch src/server.ts
   # production: npm run build && npm start   (tsc -> dist/, node dist/server.js)
```

## API Response Format

### Success Response
```json
{
  "message": "Operation successful",
  "data": { /* response data */ }
}
```

### Error Response
```json
{
  "error": "Error type",
  "message": "Detailed error message",
  "details": [ /* validation errors */ ]
}
```

## WebSocket Event Format

### Client → Server
```javascript
{
  event: 'open-file',
  data: {
    filename: 'src/index.js',
    projectId: 'uuid'
  }
}
```

### Server → Client
```javascript
{
  event: 'file-opened',
  data: {
    filename: 'src/index.js',
    userId: 'uuid',
    username: 'john'
  }
}
```