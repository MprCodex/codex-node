# CodeX Backend Architecture

A deep dive into how CodeX works under the hood, explained in simple terms with real-world analogies.

---

## Table of Contents

1. [System Overview](#system-overview)
2. [The Problem We're Solving](#the-problem-were-solving)
3. [High-Level Architecture](#high-level-architecture)
4. [Core Technologies Explained](#core-technologies-explained)
5. [Docker Containers - The Heart of CodeX](#docker-containers---the-heart-of-codex)
6. [Container Pool Management](#container-pool-management)
7. [Redis - The Speed Layer](#redis---the-speed-layer)
8. [MongoDB - The Memory Layer](#mongodb---the-memory-layer)
9. [WebSocket Real-Time System](#websocket-real-time-system)
10. [File System Architecture](#file-system-architecture)
11. [Security Architecture](#security-architecture)
12. [Monitoring with Prometheus & Grafana](#monitoring-with-prometheus--grafana)
13. [Complete Request Flows](#complete-request-flows)
14. [Scaling Strategy](#scaling-strategy)
15. [Error Handling & Resilience](#error-handling--resilience)

---

## System Overview

### What is CodeX?

Imagine Google Docs, but for code. Multiple developers can write code together in real-time, run programs in isolated environments, and see each other's work instantly. That's CodeX.

**But here's the catch**: Unlike regular text documents, code needs to actually *run*. A Python developer needs Python installed. A Node.js developer needs Node.js. And they can't share the same installation because their dependencies might conflict.

**CodeX solves this** by giving every project its own isolated computer (actually a Docker container) while making it feel like everyone is working on the same machine.

---

## The Problem We're Solving

### The Challenge

Let's say you have 100 teams, each working on different projects:

- **Team A**: Python 3.11 with TensorFlow for AI
- **Team B**: Node.js 18 with Express for a REST API  
- **Team C**: Python 3.9 with Django (older version!)
- **Team D**: Next.js 14 for a React app

**Traditional Solution**: Install everything on one server. But wait:
- Python 3.11 and 3.9 conflict!
- Node.js packages might fight each other
- If Team A's code crashes, it could take down everyone else

**CodeX Solution**: Each project gets its own isolated "mini-computer" (container):

```
┌────────────────────────────────────────────────────────────────────────┐
│                         Host Server                                    │
├──────────────┬──────────────┬──────────────┬──────────────┬────────────┤
│  Container A │  Container B │  Container C │  Container D │  ...       │
│  Python 3.11 │  Node.js 18  │  Python 3.9  │  Next.js 14  │            │
│  TensorFlow  │  Express     │  Django      │  React       │            │
│  Team A's    │  Team B's    │  Team C's    │  Team D's    │            │
│  code        │  code        │  code        │  code        │            │
└──────────────┴──────────────┴──────────────┴──────────────┴────────────┘
```

Each container is completely isolated. If Team A's code crashes, nobody else notices.

---

## High-Level Architecture

### The Big Picture

```
                                    Internet
                                       │
                                       ▼
                            ┌─────────────────┐
                            │   Nginx/Load    │
                            │   Balancer      │
                            └────────┬────────┘
                                     │
              ┌──────────────────────┼──────────────────────┐
              │                      │                      │
              ▼                      ▼                      ▼
     ┌─────────────┐        ┌─────────────┐        ┌─────────────┐
     │  Node.js    │        │  Node.js    │        │  Node.js    │
     │  Server 1   │        │  Server 2   │        │  Server 3   │
     └──────┬──────┘        └──────┬──────┘        └──────┬──────┘
            │                      │                      │
            └──────────────────────┼──────────────────────┘
                                   │
         ┌─────────────────────────┼─────────────────────────┐
         │                         │                         │
         ▼                         ▼                         ▼
┌─────────────────┐     ┌─────────────────┐     ┌─────────────────┐
│     Redis       │     │    MongoDB      │     │     Docker      │
│  (Fast Cache)   │     │  (Database)     │     │  (Containers)   │
└─────────────────┘     └─────────────────┘     └─────────────────┘
                                   │
                                   ▼
                        ┌─────────────────────┐
                        │  Prometheus/Grafana │
                        │    (Monitoring)     │
                        └─────────────────────┘
```

### Component Roles

| Component | Role | Analogy |
|-----------|------|---------|
| **Nginx** | Routes requests to servers | Traffic cop directing cars |
| **Node.js Servers** | Handle API requests & WebSockets | Waiters taking orders |
| **Redis** | Super-fast temporary storage | Waiter's notepad for quick notes |
| **MongoDB** | Permanent data storage | Restaurant's filing cabinet |
| **Docker** | Isolated code execution environments | Private kitchens for each chef |
| **Prometheus/Grafana** | Monitor system health | Security cameras & dashboards |

---

## Core Technologies Explained

### Node.js - The Event Loop Magic

**Simple Explanation**: Imagine a super-efficient waiter who never stops moving.

Traditional servers (like Java) work like this:
- Customer 1 orders → Waiter 1 goes to kitchen, WAITS for food, brings it back
- Customer 2 orders → Waiter 2 goes to kitchen, WAITS for food, brings it back
- Need 100 customers served? Need 100 waiters!

Node.js works differently:
- Customer 1 orders → Waiter takes order, tells kitchen, moves to next customer
- Customer 2 orders → Same waiter takes order, tells kitchen, moves on
- Kitchen shouts "Order ready!" → Waiter picks it up and delivers

**This is called the "Event Loop"**:

```javascript
// Traditional (blocking) approach - BAD
app.get('/api/file', (req, res) => {
  const data = readFileSync('/huge/file.txt'); // BLOCKS everything!
  res.send(data);
});

// Node.js (non-blocking) approach - GOOD
app.get('/api/file', async (req, res) => {
  const data = await readFile('/huge/file.txt'); // Doesn't block!
  res.send(data);
});
```

**Why it matters for CodeX**:
- 1,000 users can connect simultaneously
- File operations don't freeze the server
- Database queries run in parallel

### Fastify - The Router

Fastify is like a receptionist that directs visitors to the right department:

```typescript
// src/app.ts (simplified)
const app = Fastify();

// "Go to Auth department"
await app.register(authRoutes, { prefix: '/api/auth' });

// "Go to Projects department"
await app.register(projectRoutes, { prefix: '/api/projects' });

// "Go to Files department"
await app.register(fileRoutes, { prefix: '/api/files' });

// "Go to Teams department"
await app.register(teamRoutes, { prefix: '/api/teams' });
```

Each route handler knows exactly what to do with specific requests. Every route also
declares a schema (TypeBox) for its input, so Fastify rejects malformed requests before
the handler runs, and the same schemas generate the Swagger UI served at `/docs`.

> **Note:** the backend is written in TypeScript (`src/**/*.ts`, compiled to `dist/`).
> Code samples in this guide are simplified for explanation and may omit type annotations.

---

## Docker Containers - The Heart of CodeX

### What is Docker?

**Analogy**: Shipping containers revolutionized global trade. Before containers, loading a ship was chaos - different sizes, shapes, fragile items mixed with heavy machinery. Containers standardized everything. Now the same container works on any ship, any truck, any crane.

Docker does the same for software:
- Before: "It works on my machine!" 😤
- After: "It works in the container, which works everywhere!" 😊

### Container vs Virtual Machine

```
Virtual Machine (Heavy):              Docker Container (Light):
┌─────────────────────┐               ┌─────────────────────┐
│    Your App         │               │    Your App         │
├─────────────────────┤               ├─────────────────────┤
│    Guest OS         │               │  Container Runtime  │
│   (Full Linux!)     │               │   (Shared Kernel)   │
├─────────────────────┤               └──────────┬──────────┘
│    Hypervisor       │                          │
├─────────────────────┤               ┌──────────▼──────────┐
│    Host OS          │               │      Host OS        │
└─────────────────────┘               └─────────────────────┘

Startup: 30+ seconds                  Startup: < 1 second
Memory: 1-2 GB each                   Memory: 50-200 MB each
```

### Why Docker for CodeX?

**Problem 1**: User A runs `pip install tensorflow` (huge package). User B doesn't want it.
**Solution**: Each user's project has its own container with its own packages.

**Problem 2**: User A's infinite loop crashes the system.
**Solution**: Container has resource limits. Only that container dies.

**Problem 3**: User A tries to access User B's files.
**Solution**: Containers are isolated. User A can only see their own filesystem.

### Container Lifecycle in CodeX

```
┌─────────────────────────────────────────────────────────────────────────┐
│                     Container Lifecycle                                  │
└─────────────────────────────────────────────────────────────────────────┘

User creates project
        │
        ▼
┌───────────────┐
│   CREATING    │  Backend creates project directory: /projects/proj-123
└───────┬───────┘
        │
        ▼
┌───────────────┐
│   RUNNING     │  Container assigned, mounted to /projects/proj-123
└───────┬───────┘  User can edit files, run code
        │
        │ (User inactive for 5 minutes)
        ▼
┌───────────────┐
│   PAUSED      │  Container frozen in memory (instant resume)
└───────┬───────┘  Saves resources but keeps state
        │
        │ (User reconnects)
        ▼
┌───────────────┐
│   RUNNING     │  Unpause in < 1 second!
└───────────────┘
        │
        │ (Paused for 30+ minutes)
        ▼
┌───────────────┐
│   STOPPED     │  Container stopped (slower restart)
└───────┬───────┘  Still keeps filesystem
        │
        │ (Stopped for 24+ hours, or project deleted)
        ▼
┌───────────────┐
│   REMOVED     │  Container and resources cleaned up
└───────────────┘
```

**Why Pause vs Stop?**

| State | Resume Time | Memory Usage | Best For |
|-------|-------------|--------------|----------|
| Paused | < 1 second | Keeps RAM | Short breaks (lunch, meetings) |
| Stopped | 5-30 seconds | No RAM | Overnight, weekends |
| Removed | N/A | None | Abandoned projects |

### Container Configuration

```javascript
// src/config/containerConfig.ts

const containerConfig = {
  // Pool sizes for each framework
  poolSize: {
    python: 3,    // Keep 3 Python containers ready
    nextjs: 3,    // Keep 3 Next.js containers ready
    nodejs: 3     // Keep 3 Node.js containers ready
  },

  // Docker images
  images: {
    python: 'codex-python:latest',   // Python 3.11 + pip
    nextjs: 'codex-nextjs:latest',   // Node.js 20 + Next.js
    nodejs: 'codex-nodejs:latest'    // Node.js 20 + npm
  },

  // Container settings per type
  containerConfig: {
    python: {
      exposedPorts: [8000, 5000],     // For Flask/FastAPI
      workDir: '/workspace',
      shell: '/bin/bash',
      environment: {
        PYTHONUNBUFFERED: '1',        // Real-time output
      }
    },
    nodejs: {
      exposedPorts: [3000, 5000, 8080],
      workDir: '/workspace',
      shell: '/bin/sh',
      environment: {
        NODE_ENV: 'development'
      }
    }
  },

  // Lifecycle timeouts
  lifecycle: {
    idleTimeout: 5 * 60 * 1000,      // Pause after 5 min idle
    pauseTimeout: 30 * 60 * 1000,    // Stop after 30 min paused
    stopTimeout: 24 * 60 * 60 * 1000 // Remove after 24 hours
  }
};
```

---

## Container Pool Management

### The Cold Start Problem

**Without pool**:
1. User creates project: "I want a Python project!"
2. Server: "OK, let me create a container..."
3. Docker pulls image, creates container, sets up networking...
4. **45 seconds later**: "Here you go!"
5. User: 😴💤

**With pool**:
1. User creates project: "I want a Python project!"
2. Server: "Here's one I prepared earlier!"
3. **2 seconds later**: "Ready to go!"
4. User: 🎉

### How the Pool Works

```
┌─────────────────────────────────────────────────────────────────────────┐
│                         Container Pool                                   │
├─────────────────────────────────────────────────────────────────────────┤
│                                                                          │
│  Python Pool:     [🐍 Ready] [🐍 Ready] [🐍 Ready]                      │
│                                                                          │
│  Node.js Pool:    [📦 Ready] [📦 Ready] [📦 Ready]                      │
│                                                                          │
│  Next.js Pool:    [⚛️ Ready] [⚛️ Ready] [⚛️ Ready]                      │
│                                                                          │
└─────────────────────────────────────────────────────────────────────────┘
                                    │
                                    │ User requests Python project
                                    ▼
┌─────────────────────────────────────────────────────────────────────────┐
│  1. Grab container from Python pool                                      │
│  2. Mount project directory: /projects/proj-123 → /workspace            │
│  3. Assign port: 10045                                                   │
│  4. Return to user                                                       │
│                                                                          │
│  Meanwhile, in background:                                               │
│  5. Create new Python container to refill pool                          │
└─────────────────────────────────────────────────────────────────────────┘
```

### Pool Implementation

```javascript
// Simplified from src/utils/containerPool.js

class ContainerPool {
  constructor() {
    this.pools = {
      python: [],
      nodejs: [],
      nextjs: []
    };
  }

  /**
   * Initialize pool on server startup
   */
  async initialize() {
    for (const type of ['python', 'nodejs', 'nextjs']) {
      const targetSize = containerConfig.poolSize[type]; // e.g., 3
      
      console.log(`Creating ${targetSize} ${type} containers...`);
      
      for (let i = 0; i < targetSize; i++) {
        const container = await this.createPoolContainer(type);
        this.pools[type].push(container);
      }
    }
    
    console.log('Pool initialized!');
  }

  /**
   * Get a container for a project
   */
  async getAvailableContainer(type) {
    // Grab from pool
    const container = this.pools[type].shift();
    
    if (!container) {
      // Pool empty! Create one on-demand (slower)
      console.warn(`Pool empty for ${type}, creating on-demand`);
      return await this.createPoolContainer(type);
    }
    
    // Refill pool in background
    this.refillPool(type);
    
    return container;
  }

  /**
   * Refill pool (runs in background)
   */
  async refillPool(type) {
    const currentSize = this.pools[type].length;
    const targetSize = containerConfig.poolSize[type];
    
    if (currentSize < targetSize) {
      const container = await this.createPoolContainer(type);
      this.pools[type].push(container);
    }
  }

  /**
   * Create a new pool container
   */
  async createPoolContainer(type) {
    const image = containerConfig.images[type];
    const config = containerConfig.containerConfig[type];
    const port = await portManager.allocatePort();
    
    const containerId = await DockerUtils.createContainer({
      image,
      name: `pool-${type}-${uuid()}`,
      exposedPorts: config.exposedPorts,
      hostPort: port,
      workDir: config.workDir,
      environment: config.environment
    });
    
    return {
      containerId,
      type,
      hostPort: port,
      status: 'available',
      createdAt: new Date()
    };
  }
}
```

### Pool Statistics

The pool tracks its health:

```javascript
async getPoolStats() {
  return {
    python: {
      available: this.pools.python.length,
      target: containerConfig.poolSize.python,
      healthy: this.pools.python.length >= containerConfig.poolSize.python
    },
    nodejs: {
      available: this.pools.nodejs.length,
      target: containerConfig.poolSize.nodejs,
      healthy: this.pools.nodejs.length >= containerConfig.poolSize.nodejs
    },
    nextjs: {
      available: this.pools.nextjs.length,
      target: containerConfig.poolSize.nextjs,
      healthy: this.pools.nextjs.length >= containerConfig.poolSize.nextjs
    }
  };
}
```

---

## Redis - The Speed Layer

### What is Redis?

**Analogy**: Think of a restaurant. The kitchen (MongoDB) stores all ingredients and recipes. But the waiter doesn't run to the kitchen for everything - they keep common items on a tray (Redis).

Redis is an **in-memory database** - data lives in RAM, not on disk.

| Storage Type | Speed | Persistence | Use Case |
|--------------|-------|-------------|----------|
| RAM (Redis) | ~0.1 ms | Temporary | Sessions, locks, cache |
| SSD (MongoDB) | ~1-10 ms | Permanent | Users, projects, files |
| HDD | ~10-100 ms | Permanent | Backups, logs |

### Why CodeX Needs Redis

**Problem 1: Multi-Server File Locks**

Imagine this disaster scenario without Redis:

```
User A (Server 1): Opens main.py, gets lock ✓
    │
    │ (Network hiccup, reconnects)
    │
    ▼
User A (Server 2): Opens main.py... Server 2 doesn't know about the lock!
    │
    ▼
User A now has TWO locks? Or no lock? 💥 CONFLICT!
```

**Solution: Redis stores locks centrally**

```
┌──────────────┐     ┌──────────────┐
│   Server 1   │     │   Server 2   │
└──────┬───────┘     └──────┬───────┘
       │                    │
       │   "Is main.py      │
       │    locked?"        │
       │                    │
       └────────┬───────────┘
                │
                ▼
         ┌──────────────┐
         │    Redis     │
         │              │
         │  main.py →   │
         │  { locked:   │
         │    userA }   │
         └──────────────┘
```

Both servers ask Redis. Redis is the single source of truth.

**Problem 2: WebSocket Room State**

Which users are in which project? On which server?

```javascript
// Without Redis: Each server only knows its own users
Server 1: { project123: ['userA', 'userB'] }
Server 2: { project123: ['userC', 'userD'] }
// Can't broadcast to everyone!

// With Redis: Shared state
Redis: { project123: ['userA', 'userB', 'userC', 'userD'] }
// Any server can see all users!
```

### Redis in CodeX

```javascript
// src/config/redis.ts

const Redis = require('ioredis');

const redis = new Redis({
  host: process.env.REDIS_HOST || 'localhost',
  port: process.env.REDIS_PORT || 6379,
  password: process.env.REDIS_PASSWORD,
  retryStrategy: (times) => Math.min(times * 50, 2000)
});

module.exports = redis;
```

### Redis Data Structures in CodeX

**1. File Locks (Strings with TTL)**

```javascript
// Lock a file
await redis.setex(
  `lock:${projectId}:${filename}`,  // Key
  1800,                               // TTL: 30 minutes
  JSON.stringify({
    lockedBy: userId,
    username: 'john',
    lockedAt: new Date()
  })
);

// Check if file is locked
const lock = await redis.get(`lock:${projectId}:${filename}`);
if (lock) {
  const lockData = JSON.parse(lock);
  console.log(`Locked by ${lockData.username}`);
}

// Unlock a file
await redis.del(`lock:${projectId}:${filename}`);
```

**2. Active Sessions (Hashes)**

```javascript
// Store session
await redis.hset(
  `session:${socketId}`,
  'userId', userId,
  'projectId', projectId,
  'teamId', teamId,
  'connectedAt', Date.now()
);

// Get session
const session = await redis.hgetall(`session:${socketId}`);
// { userId: '123', projectId: '456', teamId: '789', connectedAt: '...' }

// Session expires after 24 hours
await redis.expire(`session:${socketId}`, 86400);
```

**3. Pub/Sub for Real-Time Events**

```javascript
// Server 1: User edits file
const publisher = redis.duplicate();
publisher.publish('project:123', JSON.stringify({
  event: 'file-changed',
  filename: 'main.py',
  userId: 'userA'
}));

// Server 2: Receives event, broadcasts to local users
const subscriber = redis.duplicate();
subscriber.subscribe('project:123');
subscriber.on('message', (channel, message) => {
  const data = JSON.parse(message);
  io.to(channel).emit(data.event, data);
});
```

---

## MongoDB - The Memory Layer

### What is MongoDB?

**Analogy**: If Redis is a waiter's notepad for quick notes, MongoDB is the restaurant's filing cabinet. Everything important goes here - customer records, recipes, inventory.

MongoDB is a **document database**. Instead of rigid tables like SQL:

```sql
-- SQL: Separate tables, must join
SELECT * FROM users 
JOIN user_profiles ON users.id = user_profiles.user_id
JOIN user_settings ON users.id = user_settings.user_id;
```

MongoDB stores everything together:

```javascript
// MongoDB: One document has everything
{
  userId: "abc123",
  email: "john@example.com",
  profile: {
    name: "John Doe",
    avatar: "https://..."
  },
  settings: {
    theme: "dark",
    notifications: true
  }
}
```

### MongoDB Collections in CodeX

```javascript
// src/models/index.ts

class Models {
  // User accounts
  static users() {
    return getDB().collection('users');
  }

  // Teams (groups of users)
  static teams() {
    return getDB().collection('teams');
  }

  // Projects (code projects)
  static projects() {
    return getDB().collection('projects');
  }

  // File locks (who's editing what)
  static fileLocks() {
    return getDB().collection('fileLocks');
  }

  // Active WebSocket sessions
  static sessions() {
    return getDB().collection('sessions');
  }

  // Container-to-project mappings
  static containerMappings() {
    return getDB().collection('containerMappings');
  }
}
```

### Document Schemas

**User Document**

```javascript
{
  userId: "uuid-string",           // Unique identifier
  email: "john@example.com",       // Login email
  username: "johndoe",             // Display name
  passwordHash: "$2b$10$...",      // Bcrypt hashed password
  createdAt: ISODate("2024-01-15"),
  lastLogin: ISODate("2024-01-20")
}
```

**Team Document**

```javascript
{
  teamId: "uuid-string",
  name: "Backend Team",
  members: [
    {
      userId: "user-123",
      role: "owner",          // owner | admin | member
      joinedAt: ISODate("2024-01-15")
    },
    {
      userId: "user-456",
      role: "member",
      joinedAt: ISODate("2024-01-16")
    }
  ],
  projects: ["proj-123", "proj-456"],  // Project IDs
  createdAt: ISODate("2024-01-15"),
  lastActive: ISODate("2024-01-20")
}
```

**Project Document**

```javascript
{
  projectId: "uuid-string",
  name: "My Python API",
  type: "python",                    // python | nodejs | nextjs
  teamId: "team-123",
  createdBy: "user-123",
  createdAt: ISODate("2024-01-15"),
  lastAccessed: ISODate("2024-01-20"),
  
  // Container information
  container: {
    containerId: "abc123def456",
    containerName: "proj-123-python",
    imageName: "codex-python:latest",
    status: "running",               // creating | running | paused | stopped | error
    assignedAt: ISODate("2024-01-15"),
    lastUsed: ISODate("2024-01-20"),
    hostPort: 10045,
    internalPort: 8000,
    error: null
  },
  
  // Project metadata
  metadata: {
    entryCommand: "python main.py",
    installedPackages: ["flask", "requests"],
    envVars: {
      "API_KEY": "secret123"
    }
  }
}
```

**File Lock Document**

```javascript
{
  projectId: "proj-123",
  teamId: "team-123",
  filename: "src/main.py",
  lockedBy: "user-123",
  socketId: "socket-abc",
  timestamp: ISODate("2024-01-20T10:30:00Z")
  // TTL index: auto-deletes after 1 hour
}
```

### MongoDB Indexes

Indexes make queries fast. Without indexes, MongoDB scans every document:

```javascript
// Without index: Check ALL projects to find team's projects
// Time: O(n) - 10,000 projects = 10,000 checks

// With index: Jump directly to team's projects
// Time: O(log n) - 10,000 projects = ~13 checks
```

CodeX creates these indexes:

```javascript
// src/models/index.ts

static async initializeIndexes() {
  // Projects: Quick lookup by team
  await db.collection('projects').createIndexes([
    { key: { projectId: 1 }, unique: true },
    { key: { teamId: 1 } },
    { key: { 'container.status': 1 } }
  ]);

  // File locks: Unique per file, auto-expire stale locks
  await db.collection('fileLocks').createIndexes([
    { key: { projectId: 1, filename: 1 }, unique: true },
    { key: { timestamp: 1 }, expireAfterSeconds: 3600 } // TTL: 1 hour
  ]);

  // Sessions: Track who's connected
  await db.collection('sessions').createIndexes([
    { key: { socketId: 1 }, unique: true },
    { key: { projectId: 1 } },
    { key: { lastActivity: 1 }, expireAfterSeconds: 86400 } // TTL: 24 hours
  ]);
}
```

---

## WebSocket Real-Time System

### Why WebSockets?

**HTTP (Regular requests)**: 
- Client asks, server responds, connection closes
- Like sending letters - you wait for each reply

**WebSocket**:
- Connection stays open
- Both sides can send messages anytime
- Like a phone call - instant, bidirectional

**For CodeX**:
- User A types code → Instantly appears on User B's screen
- No refreshing, no polling, no delays

### Socket.io Architecture

```
┌─────────────────────────────────────────────────────────────────────────┐
│                     Real-Time Architecture                               │
└─────────────────────────────────────────────────────────────────────────┘

User A's Browser                                    User B's Browser
      │                                                   │
      │  socket.emit('file-edit', {content})             │
      │                                                   │
      ▼                                                   │
┌──────────────┐                                   ┌──────────────┐
│   Server 1   │───────── Redis Pub/Sub ──────────│   Server 2   │
└──────────────┘                                   └──────────────┘
                                                          │
                                                          │ io.to(room).emit('file-update')
                                                          │
                                                          ▼
                                            User B sees changes instantly!
```

### Connection Flow

```javascript
// src/sockets/index.ts

function initializeSocketHandlers(io) {
  // 1. Authentication middleware
  io.use(async (socket, next) => {
    const token = socket.handshake.auth.token;
    
    if (!token) {
      return next(new Error('No token provided'));
    }

    try {
      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      const user = await Models.users().findOne({ userId: decoded.userId });
      
      if (!user) {
        return next(new Error('User not found'));
      }

      // Attach user info to socket
      socket.userId = user.userId;
      socket.username = user.username;
      next();
    } catch (error) {
      next(new Error('Invalid token'));
    }
  });

  // 2. Handle connections
  io.on('connection', (socket) => {
    console.log(`User connected: ${socket.username}`);

    // User joins a project
    socket.on('join-project', async (data) => {
      const { teamId, projectId } = data;

      // Verify user has access
      const team = await Models.teams().findOne({ teamId });
      const isMember = team.members.some(m => m.userId === socket.userId);
      
      if (!isMember) {
        return socket.emit('error', { message: 'Not a team member' });
      }

      // Join the room
      const roomName = `${teamId}-${projectId}`;
      socket.join(roomName);
      socket.currentRoom = roomName;

      // Notify others
      socket.to(roomName).emit('user-joined', {
        userId: socket.userId,
        username: socket.username
      });

      // Send current state to user
      const locks = await Models.fileLocks().find({ projectId }).toArray();
      socket.emit('active-locks', { locks });
    });

    // More handlers...
  });
}
```

### Key Socket Events

**File Locking**

```javascript
// User opens a file for editing
socket.on('open-file', async (data) => {
  const { filename, projectId } = data;

  // Check if already locked
  const existingLock = await Models.fileLocks().findOne({
    projectId,
    filename
  });

  if (existingLock) {
    // File is locked by someone else
    return socket.emit('file-locked', {
      filename,
      lockedBy: existingLock.lockedBy,
      message: 'File is locked by another user'
    });
  }

  // Create lock
  await Models.fileLocks().insertOne({
    projectId,
    filename,
    lockedBy: socket.userId,
    socketId: socket.id,
    timestamp: new Date()
  });

  // Broadcast to team
  io.to(socket.currentRoom).emit('file-opened', {
    filename,
    userId: socket.userId,
    username: socket.username
  });
});
```

**Real-Time File Sync**

```javascript
// User edits file content
socket.on('file-edit', async (data) => {
  const { filename, content, diff } = data;

  // Verify user has the lock
  const lock = await Models.fileLocks().findOne({
    projectId: socket.projectId,
    filename,
    lockedBy: socket.userId
  });

  if (!lock) {
    return socket.emit('error', { 
      message: 'You do not have lock on this file' 
    });
  }

  // Broadcast to others (not to sender)
  socket.to(socket.currentRoom).emit('file-update', {
    filename,
    content,
    diff,
    userId: socket.userId
  });
});
```

**Terminal Commands**

```javascript
// User runs a command
socket.on('execute-command', async (data) => {
  const { command } = data;
  const project = await Models.projects().findOne({ 
    projectId: socket.projectId 
  });

  // Execute in container
  const result = await DockerUtils.execInContainer(
    project.container.containerId, 
    command
  );

  // Send output back
  socket.emit('command-result', result);

  // Also broadcast to team (so they can see what's running)
  io.to(socket.currentRoom).emit('terminal-output', {
    type: 'stdout',
    data: result.stdout
  });
});
```

---

## File System Architecture

### How Files Work in CodeX

```
┌─────────────────────────────────────────────────────────────────────────┐
│                     File System Architecture                             │
└─────────────────────────────────────────────────────────────────────────┘

Host Machine:
/projects/
├── proj-123/                    ← Team A's Python project
│   ├── main.py
│   ├── requirements.txt
│   └── src/
│       └── utils.py
├── proj-456/                    ← Team B's Node.js project
│   ├── index.js
│   ├── package.json
│   └── src/
│       └── routes.js
└── proj-789/                    ← Team C's Next.js project
    ├── pages/
    ├── components/
    └── package.json

Each project directory is mounted INTO its container:

Container for proj-123:
/workspace/              ← This IS /projects/proj-123 on host
├── main.py
├── requirements.txt
└── src/
    └── utils.py
```

### File Operations Flow

**Reading a File**:

```
1. Frontend: GET /api/files/proj-123/read?filepath=main.py

2. Backend validates:
   - User is team member? ✓
   - Path is safe (no ../../../etc/passwd)? ✓
   - File exists? ✓
   - File size < 10MB? ✓

3. Backend reads: /projects/proj-123/main.py

4. Returns content to frontend
```

**Writing a File**:

```
1. Frontend: POST /api/files/proj-123/write
   Body: { filepath: "main.py", content: "print('hello')" }

2. Backend validates:
   - User is team member? ✓
   - User has file lock? ✓
   - Content size < 10MB? ✓
   - Path is safe? ✓

3. Backend writes to: /projects/proj-123/main.py

4. Container INSTANTLY sees the change (volume mount)

5. Broadcast via WebSocket: "main.py changed!"
```

### Path Security

**The Danger**: Malicious user sends:
```
filepath: "../../../etc/passwd"
```

If we naively do `/projects/proj-123/../../../etc/passwd`, we read the system's password file! 😱

**The Protection**:

```javascript
// src/routes/file.routes.ts

function validateFilePath(projectId, filepath) {
  // Normalize and clean
  const normalizedPath = path.normalize(filepath)
    .replace(/^(\.\.([\\/]|$))+/, '')  // Remove leading ../
    .replace(/\\/g, '/');               // Normalize slashes

  // Resolve absolute paths
  const projectDir = path.resolve(PROJECTS_BASE_PATH, projectId);
  const fullPath = path.resolve(projectDir, normalizedPath);

  // SECURITY: Ensure resolved path is WITHIN project directory
  if (!fullPath.startsWith(projectDir + path.sep)) {
    return { valid: false, error: 'Access denied' };
  }

  // Check for null bytes (another attack vector)
  if (/\0/.test(filepath)) {
    return { valid: false, error: 'Invalid path' };
  }

  return { valid: true, fullPath };
}
```

---

## Security Architecture

### Authentication Flow

```
┌─────────────────────────────────────────────────────────────────────────┐
│                     Authentication Flow                                  │
└─────────────────────────────────────────────────────────────────────────┘

1. REGISTRATION
   
   User → POST /api/auth/register
          { email, username, password }
                    │
                    ▼
   Server: Hash password with bcrypt
           bcrypt.hash(password, 10)
                    │
                    ▼
   MongoDB: Store { email, username, passwordHash }
                    │
                    ▼
   Server: Generate JWT token
           jwt.sign({ userId }, secret, { expiresIn: '7d' })
                    │
                    ▼
   Response: { token, user: { userId, email, username } }


2. LOGIN
   
   User → POST /api/auth/login
          { email, password }
                    │
                    ▼
   Server: Find user by email
           Compare password with hash
           bcrypt.compare(password, storedHash)
                    │
            ┌───────┴───────┐
            │               │
         Match           No Match
            │               │
            ▼               ▼
   Generate JWT       Return 401
   Return token       Unauthorized


3. AUTHENTICATED REQUESTS
   
   User → GET /api/projects
          Header: Authorization: Bearer eyJhbG...
                    │
                    ▼
   Middleware: Extract token
               Verify with jwt.verify()
               Attach user to request
                    │
            ┌───────┴───────┐
            │               │
         Valid           Invalid
            │               │
            ▼               ▼
   Continue to        Return 401
   route handler      Unauthorized
```

### JWT Structure

```
Header.Payload.Signature
   │      │        │
   │      │        └── HMAC-SHA256(header + payload, secret)
   │      │
   │      └── { userId: "123", iat: 1234567890, exp: 1234567890 }
   │
   └── { alg: "HS256", typ: "JWT" }
```

**Why JWT?**
- Stateless: Server doesn't need to store sessions
- Scalable: Any server can verify the token
- Contains user info: No database lookup needed

### Password Security

```javascript
// NEVER store plain passwords!

// Registration
const passwordHash = await bcrypt.hash(password, 10);
// 10 = salt rounds, makes brute-force attacks ~1000x harder

// Login
const isValid = await bcrypt.compare(inputPassword, storedHash);
// Returns true/false, never reveals the actual hash
```

### Input Validation

```javascript
// src/routes/auth.routes.ts

router.post('/register', [
  // Email must be valid format
  body('email').isEmail().normalizeEmail(),
  
  // Username: 3-30 characters, trimmed
  body('username').trim().isLength({ min: 3, max: 30 }),
  
  // Password: at least 6 characters
  body('password').isLength({ min: 6 })
], async (req, res) => {
  // Check validation results
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }
  
  // Safe to use req.body now
});
```

---

## Monitoring with Prometheus & Grafana

### The Problem

Server: "I'm running fine!"
User: "The app is slow!"
Server: "Everything looks normal to me!"

**Without monitoring**, you're flying blind. **With monitoring**, you see:
- Which endpoint is slow
- Memory usage over time
- Error rate spikes
- Container health

### How It Works

```
┌─────────────────────────────────────────────────────────────────────────┐
│                     Monitoring Architecture                              │
└─────────────────────────────────────────────────────────────────────────┘

              ┌─────────────┐
              │   Grafana   │  ← Human-readable dashboards
              │ (Dashboard) │     Alerts when things go wrong
              └──────┬──────┘
                     │ Query metrics
                     ▼
              ┌─────────────┐
              │ Prometheus  │  ← Time-series database
              │ (Collector) │     Stores metrics history
              └──────┬──────┘
                     │ Scrape /metrics every 15s
                     ▼
              ┌─────────────┐
              │   Node.js   │  ← Exposes metrics endpoint
              │   Server    │
              └─────────────┘
```

### Metrics Exposed

```javascript
// Example /metrics endpoint output

# HELP http_requests_total Total HTTP requests
# TYPE http_requests_total counter
http_requests_total{method="GET",route="/api/projects",status="200"} 1523
http_requests_total{method="POST",route="/api/files/write",status="200"} 847
http_requests_total{method="GET",route="/api/auth/me",status="401"} 32

# HELP http_request_duration_seconds Request duration
# TYPE http_request_duration_seconds histogram
http_request_duration_seconds_bucket{le="0.1",route="/api/projects"} 1400
http_request_duration_seconds_bucket{le="0.5",route="/api/projects"} 1510
http_request_duration_seconds_bucket{le="1.0",route="/api/projects"} 1520

# HELP active_websocket_connections Current WebSocket connections
# TYPE active_websocket_connections gauge
active_websocket_connections 234

# HELP container_cpu_usage_percent Container CPU usage
# TYPE container_cpu_usage_percent gauge
container_cpu_usage_percent{project_id="proj-123",type="python"} 12.5
container_cpu_usage_percent{project_id="proj-456",type="nodejs"} 8.3
```

### Key Metrics to Watch

| Metric | Warning Level | Critical Level | What It Means |
|--------|--------------|----------------|---------------|
| CPU Usage | > 70% | > 90% | Server overloaded |
| Memory Usage | > 80% | > 95% | Risk of OOM crash |
| Request Latency | > 500ms | > 2s | Users experiencing delays |
| Error Rate | > 1% | > 5% | Something is broken |
| WebSocket Connections | > 1000/server | > 2000 | May need to scale |
| Container Pool Empty | 0 available | N/A | Users will wait for containers |

### Grafana Dashboard Example

```
┌─────────────────────────────────────────────────────────────────────────┐
│                     CodeX System Dashboard                               │
├─────────────────────┬─────────────────────┬─────────────────────────────┤
│   Active Users      │   Container Pool    │   Error Rate                │
│                     │                     │                             │
│       ████████      │   Python:  3/3 🟢   │      0.2%                   │
│        234          │   Node.js: 2/3 🟡   │   ───────────               │
│                     │   Next.js: 3/3 🟢   │   Target: < 1%              │
├─────────────────────┴─────────────────────┴─────────────────────────────┤
│                     API Response Time (last hour)                        │
│                                                                          │
│  500ms ┤                                                                 │
│        │                    ╭╮                                           │
│  250ms ┤    ╭──────────────╯ ╰────────────────────                      │
│        │ ──╯                                                             │
│    0ms ┼────┬────┬────┬────┬────┬────┬────┬────┬────┬────┬────         │
│        10:00    10:10    10:20    10:30    10:40    10:50               │
├─────────────────────────────────────────────────────────────────────────┤
│                     Container CPU Usage                                  │
│                                                                          │
│  proj-123 (Python)  ████████████░░░░░░░░  45%                           │
│  proj-456 (Node.js) ███████░░░░░░░░░░░░░  28%                           │
│  proj-789 (Next.js) █████████████████░░░  72%                           │
└─────────────────────────────────────────────────────────────────────────┘
```

---

## Complete Request Flows

### Flow 1: Creating a Project

Let's trace what happens when a user creates a new project:

```
┌─────────────────────────────────────────────────────────────────────────┐
│  Step 1: Frontend sends request                                          │
└─────────────────────────────────────────────────────────────────────────┘

POST /api/projects
Authorization: Bearer eyJhbG...
Content-Type: application/json

{
  "name": "My Python API",
  "teamId": "team-123",
  "type": "python"
}

┌─────────────────────────────────────────────────────────────────────────┐
│  Step 2: Backend validates request                                       │
└─────────────────────────────────────────────────────────────────────────┘

authMiddleware:
  ✓ Token valid
  ✓ User exists
  → req.user = { userId: "user-123" }

Validation:
  ✓ name is not empty
  ✓ teamId is not empty
  ✓ type is "python" (supported)

Team check:
  ✓ Team "team-123" exists
  ✓ User "user-123" is a member

┌─────────────────────────────────────────────────────────────────────────┐
│  Step 3: Create project directory                                        │
└─────────────────────────────────────────────────────────────────────────┘

mkdir -p /projects/proj-abc123/

┌─────────────────────────────────────────────────────────────────────────┐
│  Step 4: Get container from pool                                         │
└─────────────────────────────────────────────────────────────────────────┘

containerPool.getAvailableContainer('python')
  → Returns: {
      containerId: "container-xyz",
      hostPort: 10045,
      status: "available"
    }

Background: Pool creates new Python container to replace it

┌─────────────────────────────────────────────────────────────────────────┐
│  Step 5: Configure container for project                                 │
└─────────────────────────────────────────────────────────────────────────┘

Docker:
  - Rename container: pool-python-xyz → proj-abc123-python
  - Mount volume: /projects/proj-abc123 → /workspace
  - Expose port: 10045 → 8000

┌─────────────────────────────────────────────────────────────────────────┐
│  Step 6: Save to database                                                │
└─────────────────────────────────────────────────────────────────────────┘

MongoDB projects.insertOne({
  projectId: "proj-abc123",
  name: "My Python API",
  type: "python",
  teamId: "team-123",
  container: {
    containerId: "container-xyz",
    status: "running",
    hostPort: 10045
  }
})

MongoDB teams.updateOne(
  { teamId: "team-123" },
  { $push: { projects: "proj-abc123" } }
)

┌─────────────────────────────────────────────────────────────────────────┐
│  Step 7: Return response                                                 │
└─────────────────────────────────────────────────────────────────────────┘

HTTP 201 Created
{
  "message": "Project created successfully",
  "project": {
    "projectId": "proj-abc123",
    "name": "My Python API",
    "type": "python",
    "container": {
      "status": "running",
      "hostPort": 10045
    }
  }
}

Total time: ~2 seconds (with pool) vs ~45 seconds (without pool)
```

### Flow 2: Editing a File with Real-Time Sync

```
┌─────────────────────────────────────────────────────────────────────────┐
│  Scenario: User A and User B in same project                            │
│            User A edits main.py                                          │
└─────────────────────────────────────────────────────────────────────────┘

═══════════════════════════════════════════════════════════════════════════

Timeline:

t=0s    User A connects via WebSocket
        socket.emit('join-project', { projectId: 'proj-123', teamId: 'team-123' })

t=0.1s  Server validates, User A joins room "team-123-proj-123"
        User B receives: 'user-joined' { username: 'User A' }

t=1s    User A opens main.py for editing
        socket.emit('open-file', { filename: 'main.py' })

t=1.1s  Server checks: File not locked → Create lock
        MongoDB: fileLocks.insertOne({ filename: 'main.py', lockedBy: 'userA' })
        
        Broadcast to room: 'file-opened' { filename: 'main.py', lockedBy: 'User A' }
        User B sees: "main.py is being edited by User A" 🔒

t=2s    User A types: print("hello")
        socket.emit('file-edit', { 
          filename: 'main.py', 
          content: 'print("hello")' 
        })

t=2.05s Server validates: User A has lock ✓
        Broadcast to others: 'file-update' { filename, content }
        
        User B's editor updates IN REAL TIME! ⚡

t=5s    User A saves file
        socket.emit('save-file', { filename: 'main.py', content: '...' })

t=5.1s  Server writes to /projects/proj-123/main.py
        Container instantly sees the change (volume mount)
        
        Broadcast: 'file-saved' { filename: 'main.py' }

t=10s   User A closes file
        socket.emit('close-file', { filename: 'main.py' })

t=10.1s Server removes lock
        MongoDB: fileLocks.deleteOne({ filename: 'main.py', lockedBy: 'userA' })
        
        Broadcast: 'file-closed' { filename: 'main.py' }
        User B sees: Lock removed, can now edit 🔓

═══════════════════════════════════════════════════════════════════════════
```

### Flow 3: Running a Command in Terminal

```
┌─────────────────────────────────────────────────────────────────────────┐
│  User runs: python main.py                                               │
└─────────────────────────────────────────────────────────────────────────┘

User → socket.emit('execute-command', { command: 'python main.py' })
          │
          ▼
Server validates:
  ✓ User is in project
  ✓ Project has running container
          │
          ▼
DockerUtils.execInContainer(containerId, 'python main.py')
          │
          ├──────────────────────────────────────────┐
          │                                          │
          ▼                                          ▼
    Container executes:                        stdout/stderr
    $ cd /workspace                            streams back
    $ python main.py
          │
          ▼
Output: "Hello, World!\n"
          │
          ▼
Server → socket.emit('command-result', {
           stdout: "Hello, World!\n",
           stderr: "",
           exitCode: 0
         })
          │
          ▼
Also broadcast to room: 'terminal-output'
(So team members can see what's running)
          │
          ▼
User's terminal shows:
$ python main.py
Hello, World!
$ 
```

---

## Scaling Strategy

### Current Architecture (Single Server)

```
                    Internet
                       │
                       ▼
                ┌─────────────┐
                │    Nginx    │
                └──────┬──────┘
                       │
                       ▼
                ┌─────────────┐
                │   Node.js   │
                │   Server    │
                └──────┬──────┘
                       │
       ┌───────────────┼───────────────┐
       │               │               │
       ▼               ▼               ▼
┌─────────────┐ ┌─────────────┐ ┌─────────────┐
│    Redis    │ │   MongoDB   │ │   Docker    │
└─────────────┘ └─────────────┘ └─────────────┘
```

**Limits**: ~500-1000 concurrent users, ~100 active containers

### Scaled Architecture (Multiple Servers)

```
                           Internet
                              │
                              ▼
                    ┌─────────────────┐
                    │   Nginx/HAProxy │
                    │  Load Balancer  │
                    └────────┬────────┘
                             │
         ┌───────────────────┼───────────────────┐
         │                   │                   │
         ▼                   ▼                   ▼
┌─────────────────┐ ┌─────────────────┐ ┌─────────────────┐
│    Node.js      │ │    Node.js      │ │    Node.js      │
│    Server 1     │ │    Server 2     │ │    Server 3     │
└────────┬────────┘ └────────┬────────┘ └────────┬────────┘
         │                   │                   │
         └───────────────────┼───────────────────┘
                             │
         ┌───────────────────┼───────────────────┐
         │                   │                   │
         ▼                   ▼                   ▼
┌─────────────────┐ ┌─────────────────┐ ┌─────────────────┐
│  Redis Cluster  │ │ MongoDB Replica │ │  Docker Swarm   │
│  (3+ nodes)     │ │ Set (3 nodes)   │ │  (3+ workers)   │
└─────────────────┘ └─────────────────┘ └─────────────────┘
```

**Handles**: 5,000-10,000+ concurrent users

### Scaling Challenges & Solutions

**Challenge 1: WebSocket Sticky Sessions**

WebSocket connections are stateful. User must always reach the same server.

```
Problem:
  User A connects to Server 1
  Reconnects... Load balancer sends to Server 2
  Server 2: "Who are you?"

Solution: Redis Adapter for Socket.io
  All servers share session state via Redis
  Any server can handle any user's messages
```

**Challenge 2: Shared File System**

All servers need access to project files.

```
Problem:
  Server 1: Writes file
  Server 2: File doesn't exist (different disk!)

Solutions:
  1. NFS (Network File System) - shared storage
  2. Object Storage (S3-compatible) for large files
  3. Distributed FS (Ceph, GlusterFS)
```

**Challenge 3: Container Distribution**

Which server runs which container?

```
Problem:
  Server 1 has 50 containers (overloaded)
  Server 2 has 10 containers (underutilized)

Solution: Docker Swarm or Kubernetes
  Orchestrator distributes containers evenly
  Auto-scales based on load
```

---

## Error Handling & Resilience

### Graceful Degradation

When something fails, don't crash - degrade gracefully:

```javascript
// Container assignment with fallback
async assignContainer(projectId, type) {
  try {
    // Try pool first (fast)
    return await containerPool.getAvailableContainer(type);
  } catch (poolError) {
    log.warn(`Pool failed: ${poolError.message}, trying on-demand`);
    
    try {
      // Fall back to on-demand (slower but works)
      return await onDemandService.createContainer(type);
    } catch (createError) {
      log.error(`On-demand failed: ${createError.message}`);
      throw new Error('Container service temporarily unavailable');
    }
  }
}
```

### Circuit Breaker Pattern

When a service is failing, stop hammering it:

```javascript
// After 5 failures, stop trying for 30 seconds
const breaker = new CircuitBreaker(dockerService.createContainer, {
  failureThreshold: 5,
  resetTimeout: 30000
});

breaker.on('open', () => {
  log.warn('Docker circuit open - service is down');
  alertOps('Docker service failures detected!');
});

breaker.on('halfOpen', () => {
  log.info('Docker circuit half-open - testing recovery');
});

breaker.on('close', () => {
  log.info('Docker circuit closed - service recovered');
});
```

### Health Checks

```javascript
// src/routes/health.routes.js

// Liveness: "Is the process running?"
app.get('/health/live', (req, res) => {
  res.status(200).send('OK');
});

// Readiness: "Can the service handle requests?"
app.get('/health/ready', async (req, res) => {
  const checks = {
    database: false,
    redis: false,
    docker: false
  };

  try {
    // Check MongoDB
    await Models.users().findOne({}, { limit: 1 });
    checks.database = true;

    // Check Redis
    await redis.ping();
    checks.redis = true;

    // Check Docker
    await DockerUtils.ping();
    checks.docker = true;

    const allHealthy = Object.values(checks).every(v => v);
    res.status(allHealthy ? 200 : 503).json(checks);
  } catch (error) {
    res.status(503).json({ ...checks, error: error.message });
  }
});
```

### Graceful Shutdown

When the server needs to restart, finish existing work first:

```javascript
// src/server.ts

process.on('SIGTERM', async () => {
  log.info('SIGTERM received, starting graceful shutdown');

  // Stop accepting new connections
  server.close(() => {
    log.info('HTTP server closed');
  });

  // Close WebSocket connections gracefully
  io.close(() => {
    log.info('WebSocket server closed');
  });

  // Wait for active requests (max 30 seconds)
  const shutdownTimeout = setTimeout(() => {
    log.warn('Shutdown timeout, forcing exit');
    process.exit(1);
  }, 30000);

  try {
    // Close database connections
    await mongoose.connection.close();
    log.info('Database connection closed');

    // Close Redis connection
    await redis.quit();
    log.info('Redis connection closed');

    clearTimeout(shutdownTimeout);
    log.info('Graceful shutdown complete');
    process.exit(0);
  } catch (error) {
    log.error(`Shutdown error: ${error.message}`);
    process.exit(1);
  }
});
```

---

## Summary

### Key Takeaways

1. **Docker Containers** provide isolated execution environments
   - Each project has its own "mini-computer"
   - Isolation prevents conflicts and security issues
   - Volume mounts enable instant file synchronization

2. **Container Pooling** eliminates cold start delays
   - Pre-warmed containers ready for instant assignment
   - Background refilling maintains pool levels
   - Reduces project creation from 45s to 2s

3. **Redis** handles real-time state
   - File locks synchronized across servers
   - Session data shared between instances
   - Pub/Sub enables server-to-server communication

4. **MongoDB** stores persistent data
   - Documents model complex relationships naturally
   - TTL indexes auto-cleanup stale data
   - Indexes optimize query performance

5. **WebSockets** enable real-time collaboration
   - Instant file updates across team members
   - Terminal output streaming
   - Presence awareness (who's online, who's editing)

6. **Monitoring** keeps the system healthy
   - Prometheus collects metrics
   - Grafana visualizes trends
   - Alerts catch problems before users notice

### Architecture Principles

- **Fail gracefully**: Degrade, don't crash
- **Scale horizontally**: Add servers, not bigger servers
- **Cache aggressively**: Redis for speed, MongoDB for persistence
- **Monitor everything**: Can't fix what you can't see
- **Secure by default**: Validate inputs, isolate execution

---

## Appendix: Quick Reference

### Port Allocations

| Port Range | Usage |
|------------|-------|
| 3000 | Main API Server |
| 6379 | Redis |
| 27017 | MongoDB |
| 9090 | Prometheus |
| 3001 | Grafana |
| 10000-20000 | Dynamic container ports |

### Environment Variables

```bash
# Server
PORT=3000
NODE_ENV=development
JWT_SECRET=your-secret-key

# Database
MONGODB_URI=mongodb://localhost:27017/codex
REDIS_HOST=localhost
REDIS_PORT=6379

# Docker
DOCKER_HOST=/var/run/docker.sock
PROJECTS_BASE_PATH=/projects
CONTAINER_PORT_START=10000
CONTAINER_PORT_END=20000

# Pool Settings
ENABLE_CONTAINER_POOL=true
POOL_SIZE_PYTHON=3
POOL_SIZE_NODEJS=3
POOL_SIZE_NEXTJS=3

# Lifecycle
CONTAINER_IDLE_TIMEOUT=300000
CONTAINER_PAUSE_TIMEOUT=1800000
CONTAINER_STOP_TIMEOUT=86400000
```

### Common Commands

```bash
# Start development
npm run dev

# Run with pool disabled (faster startup)
ENABLE_CONTAINER_POOL=false npm run dev

# Build Docker images
cd docker/images && ./build.sh

# Initialize database indexes
npm run db:init

# View container pool status
curl http://localhost:3000/api/containers/pool

# Health check
curl http://localhost:3000/health/ready
```
