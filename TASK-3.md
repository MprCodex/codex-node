# GitHub Copilot Instructions: Create Project Documentation

Create three comprehensive documents for the CodeX collaborative coding platform.

---

## DOCUMENT 1: Frontend Integration Guide

**File**: `docs/FRONTEND_INTEGRATION.md`

### Structure:

```markdown
# CodeX Frontend Integration Guide

## Overview
- What you're building (collaborative VS Code-like web IDE)
- Tech stack: React 18+, TypeScript, Monaco Editor, Xterm.js, Socket.io, Axios
- Architecture diagram showing Frontend ↔ REST API + WebSocket ↔ Backend

## Quick Start Setup

### Installation
```bash
npm create vite@latest codex-frontend -- --template react-ts
cd codex-frontend
npm install axios socket.io-client @monaco-editor/react @xterm/xterm zustand react-router-dom
```

### Project Structure
```
src/
├── api/          # API clients
├── components/   # React components (Editor, Terminal, FileTree)
├── hooks/        # Custom hooks
├── services/     # WebSocket, auth services
└── store/        # State management
```

## Authentication Flow

### API Client Setup
```typescript
// src/api/client.ts
import axios from 'axios';

const apiClient = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL,
  timeout: 30000,
});

// Add JWT token to requests
apiClient.interceptors.request.use((config) => {
  const token = localStorage.getItem('token');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

// Handle 401 errors
apiClient.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401) {
      localStorage.removeItem('token');
      window.location.href = '/login';
    }
    return Promise.reject(error);
  }
);
```

### Login Component (Complete)
```typescript
// Full working login component with error handling
```

### Protected Routes
```typescript
// Route protection implementation
```

## Team & Project Management

### Creating Teams
```typescript
// Complete team creation flow with API calls
```

### Creating Projects
```typescript
// Project creation with container type selection
```

## File System Interface

### Monaco Editor Integration
```typescript
// Complete Monaco setup with syntax highlighting, auto-save
```

### File Tree Component
```typescript
// Full file explorer with create/delete/rename
```

## Real-Time Collaboration

### WebSocket Setup
```typescript
// Complete WebSocket service implementation
```

### File Locking
```typescript
// Lock acquisition/release flow
```

### Real-time Sync
```typescript
// Broadcasting file changes to team members
```

## Terminal Integration

### Xterm.js Setup
```typescript
// Complete terminal component with command execution
```

### Command Execution
```typescript
// Sending commands to container, receiving output
```

## State Management
```typescript
// Zustand store setup for auth, projects, files
```

## Complete Working Example
```typescript
// Mini CodeX app - full working code
```
```

**Length**: 8,000 words  
**Style**: Tutorial format, "you're building...", step-by-step with complete code  
**Focus**: Every code block must be complete and runnable

---

## DOCUMENT 2: Backend Architecture Deep Dive

**File**: `docs/BACKEND_ARCHITECTURE.md`

### Structure:

```markdown
# CodeX Backend Architecture

## System Overview

### The Problem
Multiple teams need isolated coding environments that:
- Run different languages/frameworks
- Don't interfere with each other
- Can be accessed by multiple users simultaneously
- Use resources efficiently

### High-Level Architecture
```
Users → Load Balancer → Node.js Servers → Redis/MongoDB → Docker Containers
                                        ↓
                              Prometheus → Grafana
```

## Core Technologies

### Node.js (Event Loop)
**Simple Explanation**: Restaurant kitchen handling multiple orders simultaneously

**Why It Matters**:
```javascript
// Handles 1000s of concurrent users without blocking
app.get('/api/files/read', async (req, res) => {
  const content = await readFile(path); // Non-blocking
  res.json({ content });
});
```

### Express.js
**Routing System**: Directs API requests to handlers
```javascript
app.post('/api/projects', createProjectHandler);
app.get('/api/files/:id', getFileHandler);
```

## Docker Containers

### What is Docker?
**Analogy**: Shipping containers for software - same container works everywhere

### Why Docker for CodeX?
**Problem**: User A needs Python 3.11, User B needs Node 18, User C needs Python 3.9  
**Solution**: Each gets their own isolated container

### Container Lifecycle
```
User creates project
  ↓
Backend creates directory: /projects/proj-123
  ↓
Docker runs: docker run -v /projects/proj-123:/workspace codex-python:latest
  ↓
Files on host appear instantly in container
  ↓
User edits in browser → Saves to /projects/proj-123/main.py → Instantly in container
  ↓
User runs: python main.py → Executes in container → Output streams back
```

### Container States
```
CREATED → RUNNING → PAUSED → STOPPED → REMOVED
```

**Why Pause vs Stop**:
- Stop: Loses state, slow restart (30s)
- Pause: Freezes in memory, instant resume (<1s)

## Container Pool Management

### The Problem: Cold Start
Without pool: 45 seconds to create container  
With pool: <2 seconds (pre-made containers ready)

### How It Works
```
Pool maintains:
- 5 Python containers (idle, ready)
- 5 Node.js containers (idle, ready)
- 5 Next.js containers (idle, ready)

User creates Python project
  ↓
Pool: "Take this pre-made container!"
  ↓
Backend configures it for project
  ↓
Ready in <2 seconds
  ↓
Pool creates new Python container in background
```

### Implementation
```javascript
class ContainerPoolService {
  async assignContainer(projectId, type) {
    // Get container from pool
    const container = this.pool[type].shift();
    
    // Configure for project
    await docker.run({
      name: `codex-${projectId}`,
      volume: `/projects/${projectId}:/workspace`,
      port: `${hostPort}:${containerPort}`
    });
    
    // Refill pool in background
    this.refillPool(type);
  }
}
```

## Redis Integration

### What is Redis?
Super-fast in-memory database (< 1ms response)

### Why CodeX Needs Redis

**Problem**: Multi-server file locks
```
User on Server 1: Locks file
  ↓
User reconnects → Load balancer → Server 2
  ↓
Server 2 doesn't know about lock → CONFLICT!
```

**Solution**: Redis stores locks centrally
```
All servers ask Redis: "Is this file locked?"
  ↓
Redis: Single source of truth
```

### Use Cases
1. **File Locks**: `lock:proj-123:main.py` → `{lockedBy: 'user-456', ttl: 1800}`
2. **WebSocket Rooms**: Track which users are in which projects
3. **Session Data**: Active connections across servers
4. **Pub/Sub**: Real-time event broadcasting

### Implementation
```javascript
// Lock file
await redis.setex(`lock:${projectId}:${filename}`, 1800, JSON.stringify({
  lockedBy: userId,
  lockedAt: new Date()
}));

// Check lock
const lock = await redis.get(`lock:${projectId}:${filename}`);
```

## MongoDB Data Layer

### Collections
- **users**: Authentication data
- **teams**: Team membership
- **projects**: Project metadata + container mapping
- **projectFiles**: File content (< 1MB) + metadata
- **sessions**: Active WebSocket connections
- **containerEvents**: Audit log

### Project Schema
```javascript
{
  projectId: "uuid",
  name: "My Python App",
  type: "python",
  container: {
    containerId: "abc123",
    status: "running",
    hostPort: 10001
  },
  filesystem: {
    projectPath: "/projects/proj-123",
    totalSize: 1048576,
    fileCount: 15
  }
}
```

## WebSocket Real-Time System

### Architecture
```
User A's browser ←→ Socket.io ←→ Server 1 ←→ Redis Pub/Sub ←→ Server 2 ←→ Socket.io ←→ User B's browser
```

### Event Flow
```
User A edits file
  ↓
WebSocket emits: 'file-change' → Server 1
  ↓
Server 1 validates lock
  ↓
Server 1 publishes to Redis: 'project:123:file-change'
  ↓
All servers subscribed to 'project:123:*' receive event
  ↓
Servers broadcast to all connected users in project
  ↓
User B's editor updates in real-time
```

## Monitoring: Prometheus & Grafana

### Prometheus (Data Collector)
Collects metrics every 15 seconds:
- Container CPU/memory usage
- API response times
- Active connections
- Error rates

### Grafana (Dashboard)
Visualizes metrics:
- Real-time graphs
- Alerts when CPU > 80%
- Historical trends

### Metrics Exposed
```javascript
// /metrics endpoint
http_request_duration_seconds{method="GET",route="/api/projects"}
container_cpu_usage{project_id="123",type="python"}
active_websocket_connections{server="1"}
```

## Complete Request Flow

### Creating a Project
```
1. Frontend: POST /api/projects {name, type, teamId}
2. Backend validates: User is team member?
3. Create directory: mkdir /projects/proj-123
4. Get container from pool (type=python)
5. Configure container with project mount
6. Save to MongoDB: project document
7. Update team: add projectId
8. Index initial files in MongoDB
9. Return to frontend: {projectId, containerPort}
```

### Editing a File
```
1. User opens file: WebSocket emit 'lock-file'
2. Server checks Redis: Is file locked?
3. If not, create lock in Redis (TTL 30min)
4. Broadcast to team: 'file-locked-by-other'
5. User edits: WebSocket emit 'file-change' with diff
6. Server validates: User has lock?
7. Write to disk: /projects/proj-123/main.py
8. Broadcast to team: 'file-changed' with diff
9. Other users' editors update in real-time
```

## Scaling Strategy

### Current (Single Server)
```
Nginx → Node.js → Redis → MongoDB → Docker
```

### Scaled (Multiple Servers)
```
Nginx (Load Balancer)
  ↓
├─→ Node.js Server 1 ─┐
├─→ Node.js Server 2 ─┼→ Redis Cluster → MongoDB Replica Set
└─→ Node.js Server 3 ─┘     ↓
                        Docker Swarm
```

### Challenges & Solutions
1. **WebSocket Sticky Sessions**: Use Redis Adapter
2. **Shared File System**: NFS or distributed storage
3. **Container Distribution**: Docker Swarm or Kubernetes
4. **Database Sharding**: MongoDB sharding by teamId
```

**Length**: 10,000 words  
**Style**: Simple language, analogies, "explained like you're 5"  
**Focus**: Explain WHY before HOW, use diagrams, super detailed

---

## DOCUMENT 3: API & Integration Reference

**File**: `docs/API_REFERENCE.md`

### Structure:

```markdown
# CodeX API Reference

## Quick Start

**Base URL**: `http://localhost:3000`  
**Auth**: `Authorization: Bearer <jwt_token>`  
**Format**: JSON

## Authentication APIs

### POST /api/auth/register
```http
POST /api/auth/register
Content-Type: application/json

{
  "email": "user@example.com",
  "username": "johndoe",
  "password": "SecurePass123"
}
```

**Response (201)**:
```json
{
  "success": true,
  "token": "eyJhbGc...",
  "user": {
    "userId": "uuid",
    "email": "user@example.com",
    "username": "johndoe"
  }
}
```

**Errors**:
- `409`: User already exists
- `400`: Validation error

**Examples**:
```bash
# cURL
curl -X POST http://localhost:3000/api/auth/register \
  -H "Content-Type: application/json" \
  -d '{"email":"user@example.com","username":"johndoe","password":"SecurePass123"}'
```

```javascript
// JavaScript
const { data } = await axios.post('/api/auth/register', {
  email: 'user@example.com',
  username: 'johndoe',
  password: 'SecurePass123'
});
```

### POST /api/auth/login
[Same detailed format]

### GET /api/auth/me
[Same detailed format]

## Team APIs

### POST /api/teams
### GET /api/teams
### POST /api/teams/:teamId/members
[All with same format: endpoint, request, response, errors, examples]

## Project APIs

### POST /api/projects
### GET /api/projects
### GET /api/projects/:projectId
### POST /api/projects/:projectId/start
### POST /api/projects/:projectId/pause
### DELETE /api/projects/:projectId

## File APIs

### GET /api/files/:projectId/tree
### GET /api/files/:projectId/read
### POST /api/files/:projectId/write
### POST /api/files/:projectId/create
### DELETE /api/files/:projectId/delete

## WebSocket Events

### Connection
```javascript
import io from 'socket.io-client';

const socket = io('http://localhost:3000', {
  auth: { token: 'jwt-token' }
});
```

### Client → Server Events

**join-project**
```javascript
socket.emit('join-project', { projectId: 'uuid' });

// Response
socket.on('joined-project', (data) => {
  // {projectId, containerStatus, activeLocks, activeUsers}
});
```

**lock-file**
```javascript
socket.emit('lock-file', { filepath: 'main.py' });

// Success
socket.on('file-locked', (data) => {
  // {filepath, lockedBy, lockedByMe: true}
});

// Failure
socket.on('file-lock-denied', (data) => {
  // {filepath, lockedBy, lockedByUsername}
});
```

**terminal-command**
```javascript
socket.emit('terminal-command', { command: 'python main.py' });

socket.on('terminal-output', (data) => {
  // {type: 'stdout', data: 'Hello World\n'}
});
```

### Server → Client Events

**file-changed** (broadcast)
**user-joined** (broadcast)
**user-left** (broadcast)

## Error Codes

| Code | HTTP | Description |
|------|------|-------------|
| VALIDATION_ERROR | 400 | Invalid input |
| UNAUTHORIZED | 401 | Invalid/missing token |
| FORBIDDEN | 403 | No permission |
| NOT_FOUND | 404 | Resource not found |
| CONFLICT | 409 | Resource already exists |
| SERVER_ERROR | 500 | Internal error |

## Rate Limiting

- **Default**: 1000 requests/hour per user
- **WebSocket**: 100 events/minute per connection
- **Headers**: `X-RateLimit-Limit`, `X-RateLimit-Remaining`

## SDKs

### TypeScript SDK
```typescript
import { CodeXClient } from '@codex/sdk';

const client = new CodeXClient({ apiKey: 'key' });

await client.auth.login({ email, password });
const project = await client.projects.create({ name, type, teamId });
await client.files.write(projectId, filepath, content);
```

## Postman Collection

Import: `CodeX-API-Collection.json`
```

**Length**: 7,000 words  
**Style**: Technical reference, precise, complete  
**Focus**: Every endpoint documented, all parameters, all responses, all errors

---

## YOUR TASK

Create all three documents:

1. **FRONTEND_INTEGRATION.md** - Tutorial style, complete code examples
2. **BACKEND_ARCHITECTURE.md** - Architecture deep dive, simple language, analogies
3. **API_REFERENCE.md** - Complete API reference, technical

**Requirements**:
- Each document standalone and complete
- Real working code (no placeholders)
- Based on actual codebase provided
- Clear explanations before technical details

**Start now. Create all three documents.**