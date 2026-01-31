# Horizontal Scaling Strategy

## Overview

This document outlines the horizontal scaling strategy for the CodeX backend platform, designed to handle increased load through distributed container management across multiple servers.

## Architecture Overview

```
                    ┌─────────────────────────────────────────────────────┐
                    │                   Load Balancer                      │
                    │              (Nginx/HAProxy/AWS ALB)                 │
                    └────────────────────────┬────────────────────────────┘
                                             │
            ┌────────────────────────────────┼────────────────────────────┐
            │                                │                             │
    ┌───────▼───────┐              ┌─────────▼────────┐            ┌──────▼───────┐
    │   Server 1    │              │    Server 2      │            │   Server N   │
    │   (Primary)   │              │   (Replica)      │            │  (Replica)   │
    ├───────────────┤              ├──────────────────┤            ├──────────────┤
    │ CodeX Backend │              │  CodeX Backend   │            │ CodeX Backend│
    │ Container Pool│              │  Container Pool  │            │ Container Pool│
    │ [P][N][X]     │              │  [P][N][X]       │            │ [P][N][X]    │
    └───────┬───────┘              └────────┬─────────┘            └──────┬───────┘
            │                               │                             │
            └───────────────────────────────┼─────────────────────────────┘
                                            │
                    ┌───────────────────────┼───────────────────────┐
                    │                       │                        │
            ┌───────▼───────┐       ┌───────▼───────┐       ┌───────▼───────┐
            │   MongoDB     │       │    Redis      │       │  Container    │
            │   Cluster     │       │   Cluster     │       │  Registry     │
            │   (Replica)   │       │   (Sentinel)  │       │  (Docker Hub/ │
            │               │       │               │       │   ECR/GCR)    │
            └───────────────┘       └───────────────┘       └───────────────┘
```

## Components

### 1. Load Balancer Configuration

#### Nginx Configuration Example

```nginx
upstream codex_backend {
    least_conn;
    
    server server1.codex.io:5000 weight=5;
    server server2.codex.io:5000 weight=5;
    server server3.codex.io:5000 weight=5;
    
    keepalive 32;
}

# WebSocket sticky sessions
upstream codex_websocket {
    ip_hash;  # Session affinity for WebSocket
    
    server server1.codex.io:5000;
    server server2.codex.io:5000;
    server server3.codex.io:5000;
}

server {
    listen 80;
    server_name api.codex.io;

    # REST API endpoints
    location /api/ {
        proxy_pass http://codex_backend;
        proxy_http_version 1.1;
        proxy_set_header Connection "";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }

    # WebSocket endpoint with sticky sessions
    location /socket.io/ {
        proxy_pass http://codex_websocket;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_cache_bypass $http_upgrade;
    }
}
```

### 2. Distributed Container Pool

#### Pool Distribution Strategy

```javascript
// src/utils/distributedPool.js

class DistributedContainerPool {
  constructor() {
    this.serverId = process.env.SERVER_ID || 'server-1';
    this.serverWeight = parseInt(process.env.SERVER_WEIGHT) || 1;
  }

  /**
   * Calculate pool size for this server based on weight
   */
  calculateLocalPoolSize(globalPoolSize, totalWeight) {
    return Math.ceil((globalPoolSize * this.serverWeight) / totalWeight);
  }

  /**
   * Register server with global registry
   */
  async registerServer() {
    await redis.hset('codex:servers', this.serverId, JSON.stringify({
      host: process.env.SERVER_HOST,
      port: process.env.PORT,
      weight: this.serverWeight,
      status: 'active',
      lastHeartbeat: Date.now(),
      containerCount: await this.getLocalContainerCount(),
    }));
  }

  /**
   * Get container from distributed pool
   * Tries local pool first, then remote servers
   */
  async getContainer(type) {
    // Try local pool first
    let container = await this.getLocalContainer(type);
    
    if (!container) {
      // Try to get from other servers via Redis coordination
      container = await this.requestRemoteContainer(type);
    }
    
    if (!container) {
      // Create new container locally as fallback
      container = await this.createContainer(type);
    }
    
    return container;
  }

  /**
   * Request container from remote server with lowest load
   */
  async requestRemoteContainer(type) {
    const servers = await this.getActiveServers();
    const serversByLoad = servers.sort((a, b) => a.containerCount - b.containerCount);
    
    for (const server of serversByLoad) {
      if (server.id === this.serverId) continue;
      
      const response = await this.requestFromServer(server, type);
      if (response.success) {
        return response.container;
      }
    }
    
    return null;
  }
}

module.exports = DistributedContainerPool;
```

### 3. State Synchronization

#### Redis Pub/Sub for Real-time Sync

```javascript
// src/utils/poolSync.js

class PoolSynchronizer {
  constructor() {
    this.subscriber = redis.duplicate();
    this.publisher = redis;
    
    this.setupSubscriptions();
  }

  setupSubscriptions() {
    // Subscribe to pool events from other servers
    this.subscriber.subscribe('codex:pool:events');
    
    this.subscriber.on('message', (channel, message) => {
      const event = JSON.parse(message);
      this.handlePoolEvent(event);
    });
  }

  async handlePoolEvent(event) {
    switch (event.type) {
      case 'container:assigned':
        await this.updateGlobalPoolCount(event.containerType, -1);
        break;
      case 'container:released':
        await this.updateGlobalPoolCount(event.containerType, 1);
        break;
      case 'container:created':
        await this.syncContainerToRegistry(event.container);
        break;
      case 'pool:rebalance':
        await this.rebalanceLocalPool(event.targetCounts);
        break;
    }
  }

  async publishEvent(event) {
    event.serverId = this.serverId;
    event.timestamp = Date.now();
    await this.publisher.publish('codex:pool:events', JSON.stringify(event));
  }
}

module.exports = PoolSynchronizer;
```

### 4. Session Affinity for WebSockets

```javascript
// src/sockets/clustered.js

const { createAdapter } = require('@socket.io/redis-adapter');
const { Emitter } = require('@socket.io/redis-emitter');

const setupClusteredWebSocket = (io) => {
  // Use Redis adapter for multi-server WebSocket coordination
  const pubClient = redis.duplicate();
  const subClient = redis.duplicate();
  
  io.adapter(createAdapter(pubClient, subClient));

  // Emit events across all servers
  const emitter = new Emitter(pubClient);
  
  // Handle user connection with server tracking
  io.on('connection', (socket) => {
    const userId = socket.user?.id;
    const serverId = process.env.SERVER_ID;
    
    // Track user's server assignment in Redis
    redis.hset(`user:${userId}:session`, {
      serverId,
      socketId: socket.id,
      connectedAt: Date.now(),
    });
    
    socket.on('disconnect', () => {
      redis.hdel(`user:${userId}:session`, 'serverId', 'socketId');
    });
  });

  return { io, emitter };
};

module.exports = setupClusteredWebSocket;
```

### 5. Container Migration

```javascript
// src/utils/containerMigration.js

class ContainerMigration {
  /**
   * Migrate container from one server to another
   * Used during server scaling or maintenance
   */
  async migrateContainer(containerId, sourceServer, targetServer) {
    const migration = {
      id: uuid(),
      containerId,
      sourceServer,
      targetServer,
      status: 'pending',
      startedAt: Date.now(),
    };

    try {
      // 1. Pause container on source
      await this.requestServerAction(sourceServer, 'pause', containerId);
      migration.status = 'paused';

      // 2. Export container state (if needed)
      const checkpoint = await this.createCheckpoint(sourceServer, containerId);
      migration.checkpoint = checkpoint;

      // 3. Create new container on target
      const newContainer = await this.requestServerAction(
        targetServer, 
        'create', 
        { type: checkpoint.type, projectId: checkpoint.projectId }
      );
      migration.newContainerId = newContainer.id;

      // 4. Sync workspace files
      await this.syncWorkspace(sourceServer, targetServer, containerId, newContainer.id);
      migration.status = 'synced';

      // 5. Start new container
      await this.requestServerAction(targetServer, 'start', newContainer.id);
      migration.status = 'running';

      // 6. Update container mapping
      await this.updateContainerMapping(containerId, newContainer.id, targetServer);

      // 7. Remove old container
      await this.requestServerAction(sourceServer, 'remove', containerId);
      migration.status = 'completed';

      // 8. Notify connected clients
      await this.notifyMigration(migration);

      return migration;
    } catch (error) {
      migration.status = 'failed';
      migration.error = error.message;
      
      // Rollback: unpause source container
      await this.requestServerAction(sourceServer, 'unpause', containerId);
      
      throw error;
    }
  }
}

module.exports = ContainerMigration;
```

## Scaling Procedures

### Adding a New Server

1. **Provision Server**
   ```bash
   # Install Docker
   curl -fsSL https://get.docker.com | sh
   
   # Pull CodeX images from registry
   docker pull your-registry.com/codex-python:latest
   docker pull your-registry.com/codex-nodejs:latest
   docker pull your-registry.com/codex-nextjs:latest
   ```

2. **Configure Environment**
   ```bash
   # Set unique server ID
   export SERVER_ID=server-$(hostname)
   export SERVER_WEIGHT=1
   
   # Configure shared services
   export MONGODB_URI=mongodb://mongodb-cluster:27017/codex?replicaSet=rs0
   export REDIS_URL=redis://redis-sentinel:26379
   ```

3. **Deploy Application**
   ```bash
   docker-compose up -d backend
   ```

4. **Register with Load Balancer**
   ```bash
   # Nginx upstream update (via API or config reload)
   nginx -s reload
   ```

5. **Initialize Container Pool**
   ```bash
   ./scripts/init-containers.sh init
   ```

### Removing a Server

1. **Drain Connections**
   ```bash
   # Remove from load balancer
   # Mark server as draining in Redis
   redis-cli hset "codex:servers:$SERVER_ID" status draining
   ```

2. **Migrate Active Containers**
   ```bash
   # Trigger migration for all active containers
   curl -X POST http://localhost:5000/api/admin/migrate-all \
     -H "Authorization: Bearer $ADMIN_TOKEN"
   ```

3. **Wait for Completion**
   ```bash
   # Monitor migration status
   watch "redis-cli hget codex:servers:$SERVER_ID containerCount"
   ```

4. **Shutdown**
   ```bash
   docker-compose down
   ```

## Failover Scenarios

### Server Failure Detection

```javascript
// src/jobs/healthMonitor.js

class HealthMonitor {
  constructor() {
    this.heartbeatInterval = 5000;  // 5 seconds
    this.failureThreshold = 3;       // 3 missed heartbeats
  }

  async checkServerHealth() {
    const servers = await redis.hgetall('codex:servers');
    
    for (const [serverId, data] of Object.entries(servers)) {
      const server = JSON.parse(data);
      const timeSinceHeartbeat = Date.now() - server.lastHeartbeat;
      
      if (timeSinceHeartbeat > this.heartbeatInterval * this.failureThreshold) {
        await this.handleServerFailure(serverId, server);
      }
    }
  }

  async handleServerFailure(serverId, server) {
    console.error(`Server ${serverId} appears to be down`);
    
    // Mark server as failed
    await redis.hset(`codex:servers:${serverId}`, 'status', 'failed');
    
    // Get containers from failed server
    const containers = await db.collection('containerMappings')
      .find({ serverId, status: { $ne: 'released' } })
      .toArray();
    
    // Reassign containers to healthy servers
    for (const container of containers) {
      await this.reassignContainer(container);
    }
    
    // Alert administrators
    await this.sendAlert({
      type: 'server_failure',
      serverId,
      affectedContainers: containers.length,
      timestamp: Date.now(),
    });
  }
}

module.exports = HealthMonitor;
```

## Monitoring & Metrics

### Key Metrics to Track

| Metric | Description | Alert Threshold |
|--------|-------------|-----------------|
| `pool_size_by_type` | Available containers per type | < 2 |
| `container_assignment_time_p99` | 99th percentile assignment time | > 5s |
| `server_container_count` | Containers per server | Imbalanced > 20% |
| `migration_success_rate` | Successful migrations | < 95% |
| `websocket_connections` | Active WS connections per server | Imbalanced > 30% |

### Prometheus Metrics

```javascript
// src/utils/metrics.js

const prometheus = require('prom-client');

// Pool metrics
const poolSizeGauge = new prometheus.Gauge({
  name: 'codex_container_pool_size',
  help: 'Number of containers in pool by type and status',
  labelNames: ['type', 'status', 'server'],
});

const assignmentHistogram = new prometheus.Histogram({
  name: 'codex_container_assignment_duration_seconds',
  help: 'Container assignment duration in seconds',
  labelNames: ['type', 'source'],
  buckets: [0.1, 0.5, 1, 2, 5, 10],
});

// Export metrics endpoint
app.get('/metrics', async (req, res) => {
  res.set('Content-Type', prometheus.register.contentType);
  res.end(await prometheus.register.metrics());
});
```

## Capacity Planning

### Resource Requirements per Container

| Framework | Memory | CPU | Startup Time |
|-----------|--------|-----|--------------|
| Python    | 512MB  | 0.5 | ~2s          |
| Node.js   | 512MB  | 0.5 | ~1s          |
| Next.js   | 768MB  | 0.75| ~3s          |

### Server Sizing Guidelines

| Server Size | Containers | Memory | vCPUs | Recommended Use |
|-------------|------------|--------|-------|-----------------|
| Small       | 10-15      | 8GB    | 4     | Development     |
| Medium      | 25-40      | 16GB   | 8     | Staging         |
| Large       | 50-80      | 32GB   | 16    | Production      |
| XLarge      | 100+       | 64GB   | 32    | High Traffic    |

### Scaling Formula

```
Required Servers = ceil(
  (Peak Concurrent Users × Avg Containers per User) / 
  (Containers per Server × Safety Factor)
)

Example:
- Peak Users: 500
- Containers/User: 1.5
- Containers/Server: 50
- Safety Factor: 0.7

Required = ceil((500 × 1.5) / (50 × 0.7)) = ceil(21.4) = 22 servers
```

## Best Practices

1. **Use a container registry** - Don't build images on each server
2. **Implement graceful degradation** - Fallback to on-demand creation
3. **Monitor pool health continuously** - Alert before pool exhaustion
4. **Test failover regularly** - Chaos engineering practices
5. **Keep state in shared storage** - Redis for sessions, MongoDB for persistence
6. **Use WebSocket sticky sessions** - Essential for real-time features
7. **Implement circuit breakers** - Prevent cascade failures
8. **Document runbooks** - Standard procedures for common scenarios

## Conclusion

This horizontal scaling strategy enables CodeX to grow from a single server to a distributed cluster while maintaining:

- **High availability** through redundant servers
- **Consistent performance** with distributed container pools
- **Seamless failover** via automatic container migration
- **Real-time features** with Redis-backed WebSocket coordination

Regular load testing and capacity planning ensure the system scales efficiently with user demand.
