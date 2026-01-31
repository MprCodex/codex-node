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
│           (Express.js + Socket.io Server)                         │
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
│  │        Container Pool Manager                 │ │
│  │  ┌─────────┐ ┌─────────┐ ┌─────────┐        │ │
│  │  │ Python  │ │ Next.js │ │ Node.js │        │ │
│  │  │ (3 ready)│ │ (3 ready)│ │ (3 ready)│       │ │
│  │  └─────────┘ └─────────┘ └─────────┘        │ │
│  └──────────────────────────────────────────────┘ │
│  ┌──────────────────────────────────────────────┐ │
│  │      Background Jobs                          │ │
│  │  - Pool Monitor (health checks, refill)       │ │
│  │  - Idle Checker (pause inactive containers)   │ │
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
- **Technology**: Express.js + Socket.io
- **Components**:
  - **REST API Endpoints**: Handle CRUD operations
  - **WebSocket Server**: Manage real-time connections
  - **Middleware**: Authentication, authorization, validation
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

### 5. Container Pool Layer
- **Container Pool Manager**:
  - Pre-warms containers for instant allocation
  - Maintains configured pool size per type
  - Handles container recycling
  - Health monitoring and replacement
  
- **Container Service**:
  - Assigns containers from pool to projects
  - Manages container lifecycle (start/pause/stop)
  - Handles file sync between host and container
  - Executes commands in containers
  
- **Background Jobs**:
  - **Pool Monitor**: Health checks, auto-refill
  - **Idle Checker**: Pauses inactive containers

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

## Container Pool Architecture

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

### Container States
| State | Description |
|-------|-------------|
| `ready` | In pool, available for assignment |
| `active` | Assigned to project, running |
| `paused` | No active sessions, container paused |
| `idle` | Long idle, container stopped |
| `recycling` | Being cleaned for return to pool |
| `unhealthy` | Failed health checks |

### Assignment Flow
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
6. Server middleware verifies token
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
- Input validation with express-validator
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
- Structured JSON logs
- Log levels: ERROR, WARN, INFO, DEBUG
- Request/response logging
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

## Technology Stack Summary

| Layer | Technology | Purpose |
|-------|-----------|---------|
| Frontend | React/Vue | UI |
| Editor | Monaco | Code editing |
| Backend | Node.js + Express | API server |
| Real-time | Socket.io | WebSocket |
| Database | MongoDB | Data persistence |
| Containers | Docker | Code execution |
| Auth | JWT | Authentication |
| Validation | express-validator | Input validation |
| Security | Helmet, bcrypt | Security headers, password hashing |

## Development Environment Setup

```bash
# Prerequisites
- Node.js 18+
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
6. npm run dev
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