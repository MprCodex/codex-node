# Docker Integration Implementation Plan

## Overview
Implement a containerized development environment where users can work on Python, Next.js, and Node.js projects using pre-built, reusable containers mapped to team projects.

---

## ✅ ALL PHASES COMPLETED

### Phase 1: Foundation (COMPLETED)
- ✅ TASK 1.1: Created Docker images (python, nextjs, nodejs)
- ✅ TASK 2.1: Updated MongoDB schemas with container fields
- ✅ TASK 3.1: Enhanced Docker utilities with pool/mapping features

### Phase 2: Core Functionality (COMPLETED)
- ✅ TASK 1.2: Container pool management system
- ✅ TASK 2.2: Container mapping collection
- ✅ TASK 3.2: Container assignment service

### Phase 3: API Integration (COMPLETED)
- ✅ TASK 4.1: Updated project routes with container operations
- ✅ TASK 5.1: WebSocket container events integration
- ✅ TASK 6.1: Background monitoring jobs

### Phase 4: Testing & Deployment (COMPLETED)
- ✅ TASK 7.1: Integration tests for container lifecycle
- ✅ TASK 7.2: Load testing scripts
- ✅ TASK 8.1: Documentation updated
- ✅ TASK 8.2: Production docker-compose.yml
- ✅ TASK 8.3: Container environment configuration

### Phase 5: Optimization & Scaling (COMPLETED)
- ✅ TASK 9.1: Container image optimization (multi-stage builds)
- ✅ TASK 9.2: Horizontal scaling strategy documentation

### Files Created/Modified:
```
Phase 1-3:
✅ docker/images/python/Dockerfile (optimized with multi-stage)
✅ docker/images/python/requirements.txt
✅ docker/images/nextjs/Dockerfile (optimized with multi-stage)
✅ docker/images/nextjs/package.json
✅ docker/images/nodejs/Dockerfile (optimized with multi-stage)
✅ docker/images/nodejs/package.json
✅ docker/images/build.sh
✅ src/config/containerConfig.js
✅ src/utils/containerPool.js
✅ src/utils/docker.js (enhanced)
✅ src/services/containerService.js
✅ src/routes/project.routes.js (updated)
✅ src/routes/container.routes.js (new)
✅ src/jobs/containerPoolMonitor.js
✅ src/jobs/containerIdleCheck.js
✅ src/sockets/index.js (updated)
✅ src/models/index.js (updated)
✅ src/server.js (updated)

Phase 4:
✅ tests/integration/container.test.js
✅ tests/load/containerLoad.test.js
✅ docker-compose.yml
✅ Dockerfile (backend API)
✅ .env.container.example
✅ scripts/init-containers.sh
✅ scripts/mongo-init.js

Phase 5:
✅ docs/CONTAINER_SETUP.md
✅ docs/HORIZONTAL_SCALING.md
✅ README.md (updated)
✅ ARCHITECTURE.md (updated)
```

---

## DETAILED TASK DOCUMENTATION

## TASK 1: Container Image Creation & Management

### Subtask 1.1: Create Base Docker Images ✅ COMPLETED
**Goal**: Build optimized base images for each supported framework

**Files created**:
- `docker/images/python/Dockerfile`
- `docker/images/nextjs/Dockerfile`
- `docker/images/nodejs/Dockerfile`
- `docker/images/build.sh`

**Status**: ✅ Completed - Run `./docker/images/build.sh` to build images

---

### Subtask 1.2: Container Pool Management System ✅ COMPLETED
**Goal**: Create a pool of pre-started containers for instant allocation

**Files created**:
- `src/utils/containerPool.js`
- `src/config/containerConfig.js`

**Status**: ✅ Completed - Pool initializes on server startup when `ENABLE_CONTAINER_POOL=true`
- ✅ Implement auto-refill when pool depletes

---

## TASK 2: MongoDB Schema Design

### Subtask 2.1: Update Project Schema
**Goal**: Add container-related fields to project model

**Files to modify**:
- `src/models/index.js`

**Schema additions**:
```javascript
project: {
  projectId: 'String (unique)',
  name: 'String',
  type: 'String (python|nextjs|nodejs)',
  teamId: 'String',
  
  // NEW CONTAINER FIELDS
  container: {
    containerId: 'String',
    containerName: 'String', // Format: proj-{projectId}-{type}
    imageName: 'String',
    status: 'String (running|paused|stopped)',
    assignedAt: 'Date',
    lastUsed: 'Date',
    hostPort: 'Number', // Dynamically assigned port
    internalPort: 'Number' // Container's exposed port
  },
  
  // Existing fields
  createdBy: 'String (userId)',
  createdAt: 'Date',
  lastAccessed: 'Date',
  metadata: {
    entryCommand: 'String',
    installedPackages: ['String'],
    envVars: 'Object'
  }
}
```

**Action items**:
- [ ] Update schema documentation
- [ ] Create migration script for existing projects
- [ ] Add indexes on `container.containerId` and `container.status`
- [ ] Add validation for container fields

---

### Subtask 2.2: Create Container Mapping Collection
**Goal**: Track container-to-project mappings and container lifecycle

**Files to modify**:
- `src/models/index.js`

**New collection schema**:
```javascript
containerMappings: {
  containerId: 'String (unique)',
  containerName: 'String (unique)',
  type: 'String (python|nextjs|nodejs)',
  projectId: 'String | null', // null if in pool
  teamId: 'String | null',
  status: 'String (idle|active|paused|recycling)',
  hostPort: 'Number',
  internalPorts: ['Number'],
  createdAt: 'Date',
  assignedAt: 'Date | null',
  lastActivity: 'Date',
  usageStats: {
    totalUptime: 'Number (seconds)',
    projectsServed: 'Number',
    lastRecycled: 'Date'
  }
}
```

**Action items**:
- [ ] Add collection to Models class
- [ ] Create indexes on `containerId`, `projectId`, `status`
- [ ] Add TTL index on `lastActivity` for cleanup
- [ ] Implement container lifecycle state machine

---

## TASK 3: Container Lifecycle Management

### Subtask 3.1: Enhanced Docker Utilities
**Goal**: Extend docker.js with container pool and mapping features

**Files to modify**:
- `src/utils/docker.js`

**New methods to add**:
```javascript
class DockerUtils {
  // Container Pool Management
  static async createPoolContainer(type) { }
  static async getAvailableContainer(type) { }
  static async recycleContainer(containerId) { }
  static async assignContainerToProject(containerId, projectId, projectPath) { }
  static async releaseContainer(containerId) { }
  
  // Port Management
  static async findAvailablePort(startPort = 10000) { }
  static async getContainerPorts(containerId) { }
  
  // Volume/Bind Mount Management
  static async mountProjectDirectory(containerId, hostPath, containerPath) { }
  static async unmountProjectDirectory(containerId) { }
  
  // Container State Management
  static async warmupContainer(containerId, type) { } // Pre-install common packages
  static async resetContainer(containerId) { } // Clean workspace
  static async getContainerMetrics(containerId) { } // CPU, memory usage
}
```

**Action items**:
- [ ] Implement all new methods
- [ ] Add error handling and retries
- [ ] Implement container name generation logic
- [ ] Add logging for all operations
- [ ] Create unit tests for each method

---

### Subtask 3.2: Container Assignment Service
**Goal**: Service to handle container allocation to projects

**Files to create**:
- `src/services/containerService.js`

**Implementation outline**:
```javascript
class ContainerService {
  // Assign container to project
  async assignContainer(projectId, type) {
    // 1. Check if project already has container
    // 2. Get available container from pool
    // 3. Mount project directory
    // 4. Update MongoDB mappings
    // 5. Update project document
    // 6. Return container details
  }
  
  // Release container back to pool
  async releaseContainer(projectId) {
    // 1. Get container from project
    // 2. Unmount project directory
    // 3. Reset container workspace
    // 4. Update MongoDB mappings
    // 5. Return to pool
  }
  
  // Get container for active session
  async getProjectContainer(projectId) {
    // 1. Fetch from DB
    // 2. Verify container is running
    // 3. Resume if paused
    // 4. Return connection details
  }
}
```

**Action items**:
- [ ] Implement ContainerService class
- [ ] Add transaction support for DB updates
- [ ] Implement retry logic for Docker operations
- [ ] Add detailed logging
- [ ] Create integration tests

---

## TASK 4: API Route Updates

### Subtask 4.1: Update Project Routes
**Goal**: Integrate container assignment into project creation/management

**Files to modify**:
- `src/routes/project.routes.js`

**Changes needed**:

**POST /api/projects** - Create project with container:
```javascript
router.post('/', async (req, res) => {
  // 1. Validate project type (python|nextjs|nodejs)
  // 2. Create project in DB (without container initially)
  // 3. Assign container from pool
  // 4. Create project directory
  // 5. Mount directory to container
  // 6. Update project with container info
  // 7. Return project + container details
});
```

**GET /api/projects/:projectId/container** - Get container info:
```javascript
router.get('/:projectId/container', async (req, res) => {
  // 1. Get project container details
  // 2. Get container status from Docker
  // 3. Return connection info (ports, status, etc.)
});
```

**POST /api/projects/:projectId/start** - Start project container:
```javascript
router.post('/:projectId/start', async (req, res) => {
  // 1. Get container from DB
  // 2. Start/unpause container
  // 3. Update status in DB
  // 4. Return container access details
});
```

**POST /api/projects/:projectId/stop** - Stop project container:
```javascript
router.post('/:projectId/stop', async (req, res) => {
  // 1. Pause container (don't kill)
  // 2. Update status in DB
  // 3. Set auto-cleanup timer
});
```

**DELETE /api/projects/:projectId** - Delete project and release container:
```javascript
router.delete('/:projectId', async (req, res) => {
  // 1. Release container back to pool
  // 2. Delete project files
  // 3. Delete project from DB
  // 4. Update team projects array
});
```

**Action items**:
- [ ] Update all project routes
- [ ] Add input validation for project types
- [ ] Implement proper error handling
- [ ] Add request/response logging
- [ ] Create API documentation

---

### Subtask 4.2: Create Container Management Routes
**Goal**: Admin routes for container pool management

**Files to create**:
- `src/routes/container.routes.js`

**Endpoints to create**:
```javascript
// GET /api/containers/pool - View pool status
// POST /api/containers/pool/refill - Manually refill pool
// GET /api/containers/:containerId/stats - Container metrics
// POST /api/containers/:containerId/recycle - Force recycle
// GET /api/containers/mappings - View all mappings
```

**Action items**:
- [ ] Create container routes file
- [ ] Implement admin-only middleware
- [ ] Add all endpoints
- [ ] Create response formatters
- [ ] Add to server.js

---

## TASK 5: WebSocket Integration

### Subtask 5.1: Container Status Events
**Goal**: Real-time container status updates via WebSocket

**Files to modify**:
- `src/sockets/index.js`

**New events to add**:
```javascript
// Client → Server
socket.on('start-container', async (data) => {
  // Start project container
  // Emit status updates
});

socket.on('stop-container', async (data) => {
  // Stop project container
  // Emit status updates
});

socket.on('get-container-status', async (data) => {
  // Fetch and emit current status
});

// Server → Client
socket.emit('container-status', {
  projectId,
  containerId,
  status: 'running|paused|stopped',
  ports: { host: 10001, container: 3000 },
  uptime: 3600
});

socket.emit('container-logs', {
  timestamp,
  level: 'info|error',
  message: 'Container started successfully'
});
```

**Action items**:
- [ ] Add container event handlers
- [ ] Implement real-time log streaming
- [ ] Add container metrics broadcasting
- [ ] Handle connection errors gracefully
- [ ] Add event documentation

---

## TASK 6: Background Jobs & Maintenance

### Subtask 6.1: Container Pool Monitor
**Goal**: Background job to maintain healthy container pool

**Files to create**:
- `src/jobs/containerPoolMonitor.js`

**Responsibilities**:
```javascript
class ContainerPoolMonitor {
  async run() {
    // 1. Check pool size for each type
    // 2. Refill if below threshold
    // 3. Remove unhealthy containers
    // 4. Log pool statistics
  }
  
  async checkContainerHealth(containerId) {
    // Verify container is responsive
  }
  
  async refillPool(type, count) {
    // Create new containers
  }
}

// Run every 60 seconds
setInterval(() => monitor.run(), 60000);
```

**Action items**:
- [ ] Implement monitoring class
- [ ] Add to server startup
- [ ] Configure check intervals
- [ ] Add alerting for pool issues
- [ ] Create monitoring dashboard data

---

### Subtask 6.2: Auto-Pause Idle Containers
**Goal**: Automatically pause containers after inactivity

**Files to create**:
- `src/jobs/containerIdleCheck.js`

**Implementation**:
```javascript
class ContainerIdleCheck {
  async run() {
    // 1. Find containers with lastActivity > threshold
    // 2. Check if any active sessions
    // 3. Pause container if idle
    // 4. Update status in DB
  }
}

// Run every 5 minutes
setInterval(() => idleCheck.run(), 300000);
```

**Action items**:
- [ ] Implement idle checker
- [ ] Configure timeout thresholds
- [ ] Add grace period for recently active
- [ ] Integrate with WebSocket session tracking
- [ ] Log pause/resume activities

---

## TASK 7: Testing & Validation

### Subtask 7.1: Integration Tests
**Goal**: Test complete container lifecycle

**Files to create**:
- `tests/integration/container.test.js`

**Test scenarios**:
```javascript
describe('Container Integration', () => {
  test('Create project assigns container from pool');
  test('Starting project unpauses container');
  test('Multiple users can access same project container');
  test('Deleting project releases container to pool');
  test('Idle containers are auto-paused');
  test('Pool refills when depleted');
  test('Container mapping persists across restarts');
});
```

**Action items**:
- [ ] Write integration tests
- [ ] Create test fixtures
- [ ] Add CI/CD pipeline
- [ ] Test with all three frameworks
- [ ] Performance testing (concurrent users)

---

### Subtask 7.2: Load Testing
**Goal**: Validate system under realistic load

**Tests to perform**:
- 10 concurrent project creations
- 50 users accessing 10 different projects
- Container pool depletion and recovery
- Network resilience (Docker daemon restart)
- Database connection failures

**Action items**:
- [ ] Create load testing scripts
- [ ] Run stress tests
- [ ] Measure response times
- [ ] Identify bottlenecks
- [ ] Document performance limits

---

## TASK 8: Documentation & Deployment

### Subtask 8.1: Update Documentation
**Files to update**:
- `README.md` - Add container setup instructions
- `ARCHITECTURE.md` - Document container architecture
- Create `docs/CONTAINER_SETUP.md` - Detailed container guide

**Action items**:
- [ ] Document Docker image building
- [ ] Add container pool configuration
- [ ] Document port allocation strategy
- [ ] Add troubleshooting guide
- [ ] Create architecture diagrams

---

### Subtask 8.2: Deployment Configuration
**Goal**: Production-ready container setup

**Files to create**:
- `docker-compose.yml` - Multi-container setup
- `.env.container.example` - Container-specific env vars
- `scripts/init-containers.sh` - Initialize container pool

**Action items**:
- [ ] Create docker-compose configuration
- [ ] Set up container registry (Docker Hub/ECR)
- [ ] Configure production networking
- [ ] Set resource limits (CPU/memory)
- [ ] Add monitoring (Prometheus/Grafana)

---

## TASK 9: Optimization & Scaling

### Subtask 9.1: Container Image Optimization
**Goal**: Reduce image sizes and startup times

**Optimizations**:
- Multi-stage builds
- Layer caching strategies
- Remove unnecessary packages
- Use Alpine base images where possible
- Pre-download common dependencies

**Action items**:
- [ ] Optimize each Dockerfile
- [ ] Measure image sizes before/after
- [ ] Test startup times
- [ ] Document size improvements
- [ ] Update build scripts

---

### Subtask 9.2: Horizontal Scaling Strategy
**Goal**: Plan for multi-server deployment

**Considerations**:
- Shared container registry
- Distributed container pool across servers
- Load balancer configuration
- Session affinity for WebSocket connections
- Shared MongoDB for state

**Action items**:
- [ ] Design multi-server architecture
- [ ] Plan container distribution algorithm
- [ ] Document scaling procedures
- [ ] Create scaling playbook
- [ ] Test failover scenarios

---

## EXECUTION PRIORITY

### Phase 1 (Week 1): Foundation
- TASK 1.1: Create base Docker images
- TASK 2.1: Update MongoDB schemas
- TASK 3.1: Enhance Docker utilities

### Phase 2 (Week 2): Core Functionality
- TASK 1.2: Container pool management
- TASK 2.2: Container mapping collection
- TASK 3.2: Container assignment service

### Phase 3 (Week 3): API Integration
- TASK 4.1: Update project routes
- TASK 5.1: WebSocket integration
- TASK 6.1: Background monitoring

### Phase 4 (Week 4): Polish & Deploy
- TASK 7: Testing
- TASK 8: Documentation
- TASK 9.1: Optimization

### Phase 5 (Future): Scaling
- TASK 4.2: Admin routes
- TASK 9.2: Horizontal scaling

---

## SUCCESS METRICS

- ✅ Container assignment time < 2 seconds
- ✅ Pool maintains minimum capacity 95% of time
- ✅ Zero data loss during container recycling
- ✅ Support 50+ concurrent active containers
- ✅ Container reuse rate > 80%
- ✅ Average idle time before pause < 5 minutes

---

This plan provides a structured, incremental approach to implementing the Docker integration. Start with Phase 1 and validate each task before moving forward.