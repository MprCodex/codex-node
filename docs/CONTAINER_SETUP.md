# Container Setup Guide

This document provides detailed instructions for setting up and managing the Docker container integration for CodeX.

## Overview

CodeX uses a containerized development environment where users can work on Python, Next.js, and Node.js projects using pre-built, reusable containers. The system uses a container pool for instant allocation and automatic lifecycle management.

## Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                         CodeX Backend                            │
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────────────────┐  │
│  │   Express   │  │  Socket.io  │  │    Background Jobs      │  │
│  │   Routes    │  │   Events    │  │  (Pool Monitor, Idle)   │  │
│  └──────┬──────┘  └──────┬──────┘  └───────────┬─────────────┘  │
│         │                │                      │                │
│  ┌──────▼────────────────▼──────────────────────▼───────────┐   │
│  │                  Container Service                        │   │
│  └──────────────────────────┬───────────────────────────────┘   │
│                             │                                    │
│  ┌──────────────────────────▼───────────────────────────────┐   │
│  │                   Container Pool                          │   │
│  │  ┌─────────┐  ┌─────────┐  ┌─────────┐                   │   │
│  │  │ Python  │  │ Next.js │  │ Node.js │                   │   │
│  │  │  (3x)   │  │  (3x)   │  │  (3x)   │                   │   │
│  │  └─────────┘  └─────────┘  └─────────┘                   │   │
│  └──────────────────────────────────────────────────────────┘   │
│                             │                                    │
│  ┌──────────────────────────▼───────────────────────────────┐   │
│  │                   Docker Utils                            │   │
│  └──────────────────────────┬───────────────────────────────┘   │
└─────────────────────────────┼───────────────────────────────────┘
                              │
                    ┌─────────▼─────────┐
                    │   Docker Engine   │
                    │  ┌─────────────┐  │
                    │  │ Containers  │  │
                    │  └─────────────┘  │
                    └───────────────────┘
```

## Prerequisites

1. **Docker Engine** - Version 20.10+ recommended
2. **Docker Network** - `codex-network` (auto-created)
3. **Sufficient Resources** - Minimum 4GB RAM, 10GB disk space

## Quick Start

### 1. Build Docker Images

```bash
# Navigate to the docker images directory
cd docker/images

# Make the build script executable
chmod +x build.sh

# Build all images
./build.sh

# Or build with a specific version tag
./build.sh v1.0.0
```

### 2. Verify Images

```bash
# List built images
docker images | grep codex

# Test images
docker run --rm codex-python:latest python --version
docker run --rm codex-nextjs:latest node --version
docker run --rm codex-nodejs:latest node --version
```

### 3. Configure Environment

Add these to your `.env` file:

```env
# Enable container pool
ENABLE_CONTAINER_POOL=true

# Pool sizes per framework (optional, defaults shown)
POOL_SIZE_PYTHON=3
POOL_SIZE_NEXTJS=3
POOL_SIZE_NODEJS=3

# Container images (optional, defaults shown)
IMAGE_PYTHON=codex-python:latest
IMAGE_NEXTJS=codex-nextjs:latest
IMAGE_NODEJS=codex-nodejs:latest

# Port allocation range
CONTAINER_PORT_START=10000
CONTAINER_PORT_END=20000

# Lifecycle timeouts (in milliseconds)
CONTAINER_IDLE_TIMEOUT=300000        # 5 minutes
CONTAINER_PAUSE_TIMEOUT=1800000      # 30 minutes
CONTAINER_STOP_TIMEOUT=86400000      # 24 hours

# Monitoring intervals
HEALTH_CHECK_INTERVAL=60000          # 1 minute
POOL_MONITOR_INTERVAL=60000          # 1 minute
IDLE_CHECK_INTERVAL=300000           # 5 minutes

# Resource limits
CONTAINER_MEMORY_LIMIT=512m
CONTAINER_CPU_LIMIT=0.5

# Docker network
DOCKER_NETWORK=codex-network

# Projects storage directory
PROJECTS_DIR=/var/codex/projects

# Cleanup on shutdown (use cautiously in production)
CLEANUP_POOL_ON_SHUTDOWN=false
```

### 4. Start the Server

```bash
npm start
```

The container pool will initialize automatically if `ENABLE_CONTAINER_POOL=true`.

## Container Images

### Python Container (`codex-python:latest`)

Pre-installed packages:
- Flask, FastAPI, Uvicorn, Gunicorn
- Requests, HTTPx
- Pandas, NumPy
- SQLAlchemy, PyMongo, Redis
- pytest, black, flake8

Exposed ports: 8000, 5000

### Next.js Container (`codex-nextjs:latest`)

Pre-installed packages:
- create-next-app, next, react, react-dom
- TypeScript, ESLint, Prettier
- Tailwind CSS, PostCSS, Autoprefixer

Exposed port: 3000

### Node.js Container (`codex-nodejs:latest`)

Pre-installed packages:
- Express, CORS, Helmet
- Mongoose, JWT, Bcrypt
- Winston, UUID, Axios
- Nodemon, PM2, TypeScript

Exposed ports: 3000, 5000, 8080

## API Endpoints

### Project Container Management

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/projects/:id/container` | Get container info |
| POST | `/api/projects/:id/container/start` | Start container |
| POST | `/api/projects/:id/container/stop` | Stop/pause container |
| POST | `/api/projects/:id/container/exec` | Execute command |
| POST | `/api/projects/:id/container/sync` | Sync files |
| POST | `/api/projects/:id/container/reassign` | Reassign container |

### Admin Container Routes

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/containers/pool` | Pool status |
| POST | `/api/containers/pool/refill` | Refill pool |
| POST | `/api/containers/pool/initialize` | Initialize pool |
| DELETE | `/api/containers/pool/cleanup` | Cleanup pool |
| GET | `/api/containers/mappings` | All mappings |
| GET | `/api/containers/:id/stats` | Container stats |
| POST | `/api/containers/:id/recycle` | Recycle container |
| GET | `/api/containers/health` | System health |
| GET | `/api/containers/config` | Current config |

## WebSocket Events

### Client → Server

| Event | Data | Description |
|-------|------|-------------|
| `start-container` | `{ projectId }` | Start project container |
| `stop-container` | `{ projectId, pause }` | Stop/pause container |
| `get-container-status` | `{ projectId }` | Get current status |
| `container-exec` | `{ projectId, command }` | Execute command |

### Server → Client

| Event | Data | Description |
|-------|------|-------------|
| `container-status` | `{ projectId, containerId, status, hostPort, internalPort }` | Status update |
| `container-logs` | `{ timestamp, level, message }` | Container logs |
| `container-error` | `{ projectId, error }` | Error notification |
| `container-exec-result` | `{ projectId, command, code, stdout, stderr }` | Command result |

## Container Lifecycle

```
Pool (ready) → Assigned → Active → Paused → Stopped → Recycled → Pool
                 ↑                    │
                 └────────────────────┘ (when user reconnects)
```

1. **Ready** - Container in pool, waiting for assignment
2. **Active** - Assigned to project, running
3. **Paused** - No active sessions, paused to save resources
4. **Stopped** - Long idle, stopped but container exists
5. **Recycling** - Being cleaned for return to pool

## Troubleshooting

### Container Pool Empty

```bash
# Check pool status
curl http://localhost:3000/api/containers/pool

# Manually refill
curl -X POST http://localhost:3000/api/containers/pool/refill
```

### Container Not Starting

```bash
# Check Docker status
docker ps -a | grep codex

# Check container logs
docker logs <container_id>

# Verify image exists
docker images | grep codex
```

### Port Conflicts

```bash
# Check used ports
netstat -tlnp | grep 10000

# Adjust port range in .env
CONTAINER_PORT_START=15000
CONTAINER_PORT_END=25000
```

### Memory Issues

```bash
# Check container memory usage
docker stats

# Reduce pool size
POOL_SIZE_PYTHON=1
POOL_SIZE_NEXTJS=1
POOL_SIZE_NODEJS=1

# Reduce memory limit
CONTAINER_MEMORY_LIMIT=256m
```

## Production Recommendations

1. **Use a container registry** - Push images to Docker Hub or ECR
2. **Set resource limits** - Prevent runaway containers
3. **Monitor metrics** - Use Prometheus/Grafana
4. **Regular cleanup** - Schedule pool cleanup during off-hours
5. **Backup projects** - Regular sync to persistent storage
6. **Network isolation** - Use dedicated Docker network
7. **Security** - Run containers as non-root user

## Performance Metrics

Target metrics:
- Container assignment time: < 2 seconds
- Pool maintains capacity: 95% of time
- Container reuse rate: > 80%
- Average idle time before pause: < 5 minutes

## Files Reference

```
backend/
├── docker/
│   └── images/
│       ├── build.sh                 # Build script
│       ├── python/Dockerfile        # Python image
│       ├── nextjs/Dockerfile        # Next.js image
│       └── nodejs/Dockerfile        # Node.js image
├── src/
│   ├── config/
│   │   └── containerConfig.js       # Container configuration
│   ├── services/
│   │   └── containerService.js      # Container assignment service
│   ├── utils/
│   │   ├── docker.js                # Docker utilities
│   │   └── containerPool.js         # Pool manager
│   ├── jobs/
│   │   ├── containerPoolMonitor.js  # Pool health monitor
│   │   └── containerIdleCheck.js    # Idle container checker
│   └── routes/
│       ├── project.routes.js        # Project + container routes
│       └── container.routes.js      # Admin container routes
└── docs/
    └── CONTAINER_SETUP.md           # This file
```
