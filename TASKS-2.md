# Complete Docker Integration Implementation Roadmap

## PHASE 1: FOUNDATION SETUP (Days 1-3)

### TASK 1: Docker Infrastructure Setup

#### Subtask 1.1: Create Base Docker Images
**Goal**: Build optimized, production-ready base images

**Files to create**:
```
docker/
├── images/
│   ├── python/
│   │   ├── Dockerfile
│   │   └── .dockerignore
│   ├── nextjs/
│   │   ├── Dockerfile
│   │   └── .dockerignore
│   ├── nodejs/
│   │   ├── Dockerfile
│   │   └── .dockerignore
│   └── build-all.sh
└── docker-compose.dev.yml
```

**Implementation**:

```dockerfile
# docker/images/python/Dockerfile
FROM python:3.11-slim

# Install system dependencies
RUN apt-get update && apt-get install -y \
    git \
    vim \
    nano \
    curl \
    build-essential \
    && rm -rf /var/lib/apt/lists/*

# Install common Python packages
RUN pip install --no-cache-dir \
    flask \
    fastapi \
    uvicorn \
    requests \
    pandas \
    numpy

# Create workspace directory
WORKDIR /workspace

# Keep container running
CMD ["tail", "-f", "/dev/null"]
```

```dockerfile
# docker/images/nextjs/Dockerfile
FROM node:18-alpine

# Install system dependencies
RUN apk add --no-cache \
    git \
    vim \
    nano \
    curl

# Install global packages
RUN npm install -g \
    create-next-app \
    typescript

WORKDIR /workspace

CMD ["tail", "-f", "/dev/null"]
```

```dockerfile
# docker/images/nodejs/Dockerfile
FROM node:18-alpine

RUN apk add --no-cache \
    git \
    vim \
    nano \
    curl

RUN npm install -g \
    express \
    nodemon \
    typescript \
    ts-node

WORKDIR /workspace

CMD ["tail", "-f", "/dev/null"]
```

```bash
# docker/images/build-all.sh
#!/bin/bash

echo "Building Python image..."
docker build -t codex-python:latest ./python

echo "Building Next.js image..."
docker build -t codex-nextjs:latest ./nextjs

echo "Building Node.js image..."
docker build -t codex-nodejs:latest ./nodejs

echo "All images built successfully!"
```

**Action Items**:
- [ ] Create directory structure
- [ ] Write Dockerfiles for each type
- [ ] Test image builds locally
- [ ] Document image contents
- [ ] Add health check commands

---

#### Subtask 1.2: Environment Configuration
**Goal**: Setup environment variables for Docker integration

**File to update**: `.env.example`

```env
# Existing variables...

# Docker Configuration
DOCKER_SOCKET_PATH=/var/run/docker.sock
DOCKER_NETWORK=codex-network
DOCKER_IMAGE_PREFIX=codex

# Container Configuration
CONTAINER_IDLE_TIMEOUT_MS=300000
CONTAINER_MAX_MEMORY=512m
CONTAINER_MAX_CPU=1.0

# Project Storage
PROJECTS_BASE_PATH=/projects
PROJECTS_MAX_SIZE_MB=1000

# Port Allocation
PORT_RANGE_START=10000
PORT_RANGE_END=20000

# Container Pool
POOL_SIZE_PYTHON=3
POOL_SIZE_NEXTJS=3
POOL_SIZE_NODEJS=3
POOL_MIN_AVAILABLE=1
```

**Action Items**:
- [ ] Update .env.example
- [ ] Create .env.development
- [ ] Add validation for required env vars
- [ ] Document each variable

---

### TASK 2: MongoDB Schema Updates

#### Subtask 2.1: Update Project Schema
**File to modify**: `src/models/index.js`

```javascript
// Add to Models class
static projects() {
  return getDB().collection('projects');
}

// Update schema documentation
const schemas = {
  // ... existing schemas ...
  
  project: {
    projectId: 'String (unique)',
    name: 'String',
    description: 'String',
    type: 'String (python|nextjs|nodejs)',
    teamId: 'String',
    createdBy: 'String (userId)',
    
    // Container Information
    container: {
      containerId: 'String',
      containerName: 'String', // Format: codex-{projectId}
      imageName: 'String', // e.g., codex-python:latest
      status: 'String (running|paused|stopped|error)',
      hostPort: 'Number', // Dynamically allocated port
      internalPorts: {
        main: 'Number', // Primary application port
        debug: 'Number' // Debug port if needed
      },
      assignedAt: 'Date',
      lastStarted: 'Date',
      lastPaused: 'Date'
    },
    
    // File System Information
    filesystem: {
      projectPath: 'String', // /projects/{projectId}
      totalSize: 'Number', // bytes
      fileCount: 'Number',
      lastSyncedAt: 'Date'
    },
    
    // Metadata
    metadata: {
      framework: 'String', // e.g., express, flask, next
      entryPoint: 'String', // e.g., index.js, app.py
      buildCommand: 'String',
      startCommand: 'String',
      installedPackages: ['String'],
      envVars: 'Object'
    },
    
    // Timestamps
    createdAt: 'Date',
    updatedAt: 'Date',
    lastAccessedAt: 'Date'
  }
};
```

**Action Items**:
- [ ] Update schema definition
- [ ] Create migration script for existing projects
- [ ] Add indexes on container fields
- [ ] Test schema with sample data

---

#### Subtask 2.2: Create Project Files Collection
**Goal**: Track all files/directories in MongoDB for quick access

**Add to `src/models/index.js`**:

```javascript
static projectFiles() {
  return getDB().collection('projectFiles');
}

// Schema
projectFile: {
  fileId: 'String (unique)',
  projectId: 'String (indexed)',
  path: 'String', // Relative path from project root
  name: 'String',
  type: 'String (file|directory)',
  extension: 'String',
  size: 'Number', // bytes
  content: 'String', // Actual file content (for small files < 1MB)
  isLarge: 'Boolean', // true if content stored on disk only
  mimeType: 'String',
  
  // Locking information
  lockedBy: 'String (userId) | null',
  lockedAt: 'Date | null',
  
  // Version control (future)
  version: 'Number',
  lastModifiedBy: 'String (userId)',
  
  // Timestamps
  createdAt: 'Date',
  updatedAt: 'Date'
}
```

**Action Items**:
- [ ] Add projectFiles collection
- [ ] Create compound indexes
- [ ] Add TTL index for lock cleanup
- [ ] Test CRUD operations

---

#### Subtask 2.3: Create Container Events Collection
**Goal**: Track container lifecycle events for debugging and analytics

```javascript
static containerEvents() {
  return getDB().collection('containerEvents');
}

containerEvent: {
  eventId: 'String (unique)',
  containerId: 'String (indexed)',
  projectId: 'String (indexed)',
  eventType: 'String (created|started|paused|stopped|error)',
  userId: 'String', // Who triggered the event
  details: {
    previousStatus: 'String',
    newStatus: 'String',
    errorMessage: 'String',
    command: 'String' // If command execution event
  },
  timestamp: 'Date'
}
```

**Action Items**:
- [ ] Create collection
- [ ] Add indexes
- [ ] Set TTL for auto-cleanup (30 days)
- [ ] Create event logging utilities

---

## PHASE 2: CORE DOCKER INTEGRATION (Days 4-7)

### TASK 3: Enhanced Docker Utilities

#### Subtask 3.1: Port Management System
**File to create**: `src/utils/portManager.js`

```javascript
const { Models } = require('../models');

class PortManager {
  constructor() {
    this.portRangeStart = parseInt(process.env.PORT_RANGE_START) || 10000;
    this.portRangeEnd = parseInt(process.env.PORT_RANGE_END) || 20000;
    this.allocatedPorts = new Set();
  }

  /**
   * Initialize port manager - load allocated ports from DB
   */
  async initialize() {
    const projects = await Models.projects().find({
      'container.status': { $in: ['running', 'paused'] }
    }).toArray();

    projects.forEach(project => {
      if (project.container?.hostPort) {
        this.allocatedPorts.add(project.container.hostPort);
      }
    });

    console.log(`[PortManager] Initialized with ${this.allocatedPorts.size} allocated ports`);
  }

  /**
   * Allocate a free port
   */
  async allocatePort() {
    for (let port = this.portRangeStart; port <= this.portRangeEnd; port++) {
      if (!this.allocatedPorts.has(port)) {
        // Double-check port is not in use by another process
        const isAvailable = await this.checkPortAvailable(port);
        if (isAvailable) {
          this.allocatedPorts.add(port);
          console.log(`[PortManager] Allocated port ${port}`);
          return port;
        }
      }
    }
    throw new Error('No available ports in range');
  }

  /**
   * Release a port back to the pool
   */
  releasePort(port) {
    this.allocatedPorts.delete(port);
    console.log(`[PortManager] Released port ${port}`);
  }

  /**
   * Check if port is available (not in use by OS)
   */
  async checkPortAvailable(port) {
    const { spawn } = require('child_process');
    
    return new Promise((resolve) => {
      // Use lsof on Unix or netstat on Windows
      const command = process.platform === 'win32' 
        ? 'netstat' 
        : 'lsof';
      const args = process.platform === 'win32'
        ? ['-ano', '-p', 'TCP']
        : ['-i', `:${port}`];

      const proc = spawn(command, args);
      let output = '';

      proc.stdout.on('data', (data) => {
        output += data.toString();
      });

      proc.on('close', (code) => {
        // If lsof/netstat finds the port, it's in use
        const inUse = output.includes(`:${port}`) || output.includes(`${port}`);
        resolve(!inUse);
      });

      proc.on('error', () => {
        // If command fails, assume port is available
        resolve(true);
      });

      // Timeout after 2 seconds
      setTimeout(() => {
        proc.kill();
        resolve(true);
      }, 2000);
    });
  }

  /**
   * Get port statistics
   */
  getStats() {
    const totalPorts = this.portRangeEnd - this.portRangeStart + 1;
    const allocatedCount = this.allocatedPorts.size;
    const availableCount = totalPorts - allocatedCount;

    return {
      totalPorts,
      allocatedCount,
      availableCount,
      utilizationPercent: ((allocatedCount / totalPorts) * 100).toFixed(2)
    };
  }
}

// Singleton instance
const portManager = new PortManager();

module.exports = portManager;
```

**Action Items**:
- [ ] Create portManager.js
- [ ] Test port allocation/release
- [ ] Add port conflict detection
- [ ] Initialize on server startup
- [ ] Add monitoring endpoint

---

#### Subtask 3.2: Enhanced Docker Utilities
**File to modify**: `src/utils/docker.js`

**Add new methods**:

```javascript
const { spawn, exec } = require('child_process');
const path = require('path');
const portManager = require('./portManager');
const { Models } = require('../models');

class DockerUtils {
  
  /**
   * Create and start a new container for a project
   */
  static async createProjectContainer(projectId, type, projectPath) {
    const containerName = `codex-${projectId}`;
    const imageName = `codex-${type}:latest`;
    
    // Allocate port
    const hostPort = await portManager.allocatePort();
    
    // Determine internal port based on type
    const internalPort = this.getInternalPort(type);
    
    // Verify image exists
    const imageExists = await this.checkImageExists(imageName);
    if (!imageExists) {
      throw new Error(`Docker image ${imageName} not found. Please build images first.`);
    }
    
    // Create container
    const createArgs = [
      'run',
      '-d', // Detached mode
      '--name', containerName,
      '--network', process.env.DOCKER_NETWORK || 'bridge',
      '-v', `${projectPath}:/workspace`, // Bind mount project directory
      '-w', '/workspace', // Set working directory
      '-p', `${hostPort}:${internalPort}`, // Port mapping
      '--memory', process.env.CONTAINER_MAX_MEMORY || '512m',
      '--cpus', process.env.CONTAINER_MAX_CPU || '1.0',
      '--restart', 'unless-stopped',
      imageName,
      'tail', '-f', '/dev/null' // Keep container running
    ];

    const result = await this.execCommand('docker', createArgs);
    const containerId = result.stdout.trim();

    // Log event
    await this.logContainerEvent(containerId, projectId, 'created', {
      imageName,
      hostPort,
      internalPort
    });

    return {
      containerId,
      containerName,
      hostPort,
      internalPort,
      status: 'running'
    };
  }

  /**
   * Get internal port based on project type
   */
  static getInternalPort(type) {
    const portMap = {
      python: 8000,
      nodejs: 3000,
      nextjs: 3000
    };
    return portMap[type] || 3000;
  }

  /**
   * Check if Docker image exists
   */
  static async checkImageExists(imageName) {
    try {
      const result = await this.execCommand('docker', ['images', '-q', imageName]);
      return result.stdout.trim().length > 0;
    } catch (error) {
      return false;
    }
  }

  /**
   * Execute command in container with streaming output
   */
  static execCommandInContainer(containerId, command, onOutput) {
    const proc = spawn('docker', [
      'exec',
      '-i',
      containerId,
      'sh',
      '-c',
      command
    ]);

    proc.stdout.on('data', (data) => {
      onOutput({ type: 'stdout', data: data.toString() });
    });

    proc.stderr.on('data', (data) => {
      onOutput({ type: 'stderr', data: data.toString() });
    });

    proc.on('close', (code) => {
      onOutput({ 
        type: 'exit', 
        data: `Process exited with code ${code}\n`,
        exitCode: code
      });
    });

    return proc; // Return process so it can be killed if needed
  }

  /**
   * Watch file changes in container
   */
  static async syncFilesToContainer(containerId, localPath, containerPath) {
    // Files are automatically synced via bind mount
    // This method is for future enhancements (e.g., rsync, file watchers)
    console.log(`[Docker] Files synced via bind mount: ${localPath} -> ${containerPath}`);
  }

  /**
   * Pause container (save state, stop execution)
   */
  static async pauseContainer(containerId, projectId) {
    try {
      await this.execCommand('docker', ['pause', containerId]);
      await this.logContainerEvent(containerId, projectId, 'paused', {
        previousStatus: 'running',
        newStatus: 'paused'
      });
      console.log(`[Docker] Container ${containerId} paused`);
      return { success: true, status: 'paused' };
    } catch (error) {
      console.error('[Docker] Pause failed:', error.message);
      throw error;
    }
  }

  /**
   * Unpause container (resume execution)
   */
  static async unpauseContainer(containerId, projectId) {
    try {
      await this.execCommand('docker', ['unpause', containerId]);
      await this.logContainerEvent(containerId, projectId, 'started', {
        previousStatus: 'paused',
        newStatus: 'running'
      });
      console.log(`[Docker] Container ${containerId} unpaused`);
      return { success: true, status: 'running' };
    } catch (error) {
      console.error('[Docker] Unpause failed:', error.message);
      throw error;
    }
  }

  /**
   * Stop container completely
   */
  static async stopContainer(containerId, projectId) {
    try {
      await this.execCommand('docker', ['stop', '-t', '10', containerId]);
      await this.logContainerEvent(containerId, projectId, 'stopped', {
        previousStatus: 'running|paused',
        newStatus: 'stopped'
      });
      console.log(`[Docker] Container ${containerId} stopped`);
      return { success: true, status: 'stopped' };
    } catch (error) {
      console.error('[Docker] Stop failed:', error.message);
      throw error;
    }
  }

  /**
   * Remove container and clean up
   */
  static async removeContainer(containerId, projectId, releasePort = true) {
    try {
      // Get container info before removal
      const project = await Models.projects().findOne({
        'container.containerId': containerId
      });

      // Stop first if running
      await this.execCommand('docker', ['stop', '-t', '5', containerId]).catch(() => {});
      
      // Remove container
      await this.execCommand('docker', ['rm', '-f', containerId]);

      // Release port
      if (releasePort && project?.container?.hostPort) {
        portManager.releasePort(project.container.hostPort);
      }

      await this.logContainerEvent(containerId, projectId, 'removed', {});
      console.log(`[Docker] Container ${containerId} removed`);
      
      return { success: true };
    } catch (error) {
      console.error('[Docker] Remove failed:', error.message);
      throw error;
    }
  }

  /**
   * Get container status
   */
  static async getContainerStatus(containerId) {
    try {
      const result = await this.execCommand('docker', [
        'inspect',
        '--format', '{{.State.Status}}',
        containerId
      ]);
      return result.stdout.trim(); // running, paused, exited, etc.
    } catch (error) {
      return 'not_found';
    }
  }

  /**
   * Get container resource usage stats
   */
  static async getContainerStats(containerId) {
    try {
      const result = await this.execCommand('docker', [
        'stats',
        '--no-stream',
        '--format', '{{json .}}',
        containerId
      ]);
      
      const stats = JSON.parse(result.stdout);
      return {
        cpu: stats.CPUPerc,
        memory: stats.MemUsage,
        memoryPercent: stats.MemPerc,
        network: stats.NetIO,
        block: stats.BlockIO
      };
    } catch (error) {
      console.error('[Docker] Failed to get stats:', error.message);
      return null;
    }
  }

  /**
   * Log container event to MongoDB
   */
  static async logContainerEvent(containerId, projectId, eventType, details) {
    try {
      await Models.containerEvents().insertOne({
        eventId: require('uuid').v4(),
        containerId,
        projectId,
        eventType,
        details,
        timestamp: new Date()
      });
    } catch (error) {
      console.error('[Docker] Failed to log event:', error.message);
    }
  }

  /**
   * Execute Docker command as Promise
   */
  static execCommand(command, args) {
    return new Promise((resolve, reject) => {
      const fullCommand = `${command} ${args.join(' ')}`;
      
      exec(fullCommand, (error, stdout, stderr) => {
        if (error) {
          reject(new Error(stderr || error.message));
        } else {
          resolve({ stdout, stderr });
        }
      });
    });
  }
}

module.exports = DockerUtils;
```

**Action Items**:
- [ ] Update docker.js with new methods
- [ ] Test all container operations
- [ ] Add comprehensive error handling
- [ ] Create unit tests
- [ ] Document all methods

---

## PHASE 3: PROJECT CREATION FLOW (Days 8-10)

### TASK 4: Project Creation Service

#### Subtask 4.1: Create Project Service Layer
**File to create**: `src/services/projectService.js`

```javascript
const fs = require('fs').promises;
const path = require('path');
const { v4: uuidv4 } = require('uuid');
const DockerUtils = require('../utils/docker');
const { Models } = require('../models');

class ProjectService {
  
  /**
   * Create a new project with container
   */
  async createProject(userId, teamId, projectData) {
    const { name, type, description } = projectData;
    
    // Validate type
    if (!['python', 'nodejs', 'nextjs'].includes(type)) {
      throw new Error(`Invalid project type: ${type}`);
    }

    // Verify team membership
    const team = await Models.teams().findOne({ teamId });
    if (!team) {
      throw new Error('Team not found');
    }

    const isMember = team.members.some(m => String(m.userId) === String(userId));
    if (!isMember) {
      throw new Error('User is not a team member');
    }

    const projectId = uuidv4();
    const projectPath = path.join(
      process.env.PROJECTS_BASE_PATH || '/projects',
      projectId
    );

    try {
      // Step 1: Create project directory on host
      await fs.mkdir(projectPath, { recursive: true });
      console.log(`[ProjectService] Created directory: ${projectPath}`);

      // Step 2: Initialize project files based on type
      await this.initializeProjectFiles(projectPath, type, name);

      // Step 3: Create and start Docker container
      const containerInfo = await DockerUtils.createProjectContainer(
        projectId,
        type,
        projectPath
      );

      // Step 4: Calculate initial file system stats
      const filesystemStats = await this.getFilesystemStats(projectPath);

      // Step 5: Create project document in MongoDB
      const project = {
        projectId,
        name,
        description: description || '',
        type,
        teamId,
        createdBy: userId,
        
        container: {
          containerId: containerInfo.containerId,
          containerName: containerInfo.containerName,
          imageName: `codex-${type}:latest`,
          status: 'running',
          hostPort: containerInfo.hostPort,
          internalPorts: {
            main: containerInfo.internalPort
          },
          assignedAt: new Date(),
          lastStarted: new Date(),
          lastPaused: null
        },
        
        filesystem: {
          projectPath,
          totalSize: filesystemStats.totalSize,
          fileCount: filesystemStats.fileCount,
          lastSyncedAt: new Date()
        },
        
        metadata: this.getProjectMetadata(type),
        
        createdAt: new Date(),
        updatedAt: new Date(),
        lastAccessedAt: new Date()
      };

      await Models.projects().insertOne(project);

      // Step 6: Add project to team
      await Models.teams().updateOne(
        { teamId },
        { $push: { projects: projectId } }
      );

      // Step 7: Index initial files in MongoDB
      await this.indexProjectFiles(projectId, projectPath);

      console.log(`[ProjectService] Project created successfully: ${projectId}`);

      return {
        project,
        containerInfo: {
          hostPort: containerInfo.hostPort,
          status: 'running',
          accessUrl: `http://localhost:${containerInfo.hostPort}`
        }
      };

    } catch (error) {
      // Rollback on error
      console.error('[ProjectService] Error creating project:', error);
      
      // Clean up directory
      try {
        await fs.rm(projectPath, { recursive: true, force: true });
      } catch (cleanupError) {
        console.error('[ProjectService] Failed to cleanup directory:', cleanupError);
      }

      // Clean up container if created
      if (containerInfo?.containerId) {
        try {
          await DockerUtils.removeContainer(containerInfo.containerId, projectId);
        } catch (cleanupError) {
          console.error('[ProjectService] Failed to cleanup container:', cleanupError);
        }
      }

      throw error;
    }
  }

  /**
   * Initialize project files based on type
   */
  async initializeProjectFiles(projectPath, type, projectName) {
    switch (type) {
      case 'python':
        await this.initPythonProject(projectPath, projectName);
        break;
      case 'nodejs':
        await this.initNodeJSProject(projectPath, projectName);
        break;
      case 'nextjs':
        await this.initNextJSProject(projectPath, projectName);
        break;
    }
  }

  /**
   * Initialize Python project
   */
  async initPythonProject(projectPath, projectName) {
    // Create main.py
    const mainPy = `"""
${projectName}
A Python project created with CodeX
"""

def main():
    print("Hello from ${projectName}!")

if __name__ == "__main__":
    main()
`;
    await fs.writeFile(path.join(projectPath, 'main.py'), mainPy);

    // Create requirements.txt
    const requirements = `# Python dependencies
flask==3.0.0
requests==2.31.0
`;
    await fs.writeFile(path.join(projectPath, 'requirements.txt'), requirements);

    // Create README.md
    const readme = `# ${projectName}

A Python project created with CodeX.

## Getting Started

\`\`\`bash
pip install -r requirements.txt
python main.py
\`\`\`
`;
    await fs.writeFile(path.join(projectPath, 'README.md'), readme);
  }

  /**
   * Initialize Node.js project
   */
  async initNodeJSProject(projectPath, projectName) {
    // Create package.json
    const packageJson = {
      name: projectName.toLowerCase().replace(/\s+/g, '-'),
      version: '1.0.0',
      description: `A Node.js project created with CodeX`,
      main: 'index.js',
      scripts: {
        start: 'node index.js',
        dev: 'nodemon index.js'
      },
      dependencies: {
        express: '^4.18.2'
      },
      devDependencies: {
        nodemon: '^3.0.2'
      }
    };
    await fs.writeFile(
      path.join(projectPath, 'package.json'),
      JSON.stringify(packageJson, null, 2)
    );

    // Create index.js
    const indexJs = `const express = require('express');

const app = express();
const PORT = process.env.PORT || 3000;

app.get('/', (req, res) => {
  res.json({ 
    message: 'Hello from ${projectName}!',
    timestamp: new Date().toISOString()
  });
});

app.listen(PORT, () => {
  console.log(\`Server running on port \${PORT}\`);
});
`;
    await fs.writeFile(path.join(projectPath, 'index.js'), indexJs);

    // Create README.md
    const readme = `# ${projectName}

A Node.js project created with CodeX.

## Getting Started

\`\`\`bash
npm install
npm start
\`\`\`
`;
    await fs.writeFile(path.join(projectPath, 'README.md'), readme);
  }

  /**
   * Initialize Next.js project
   */
  async initNextJSProject(projectPath, projectName) {
    // Create package.json
    const packageJson = {
      name: projectName.toLowerCase().replace(/\s+/g, '-'),
      version: '0.1.0',
      scripts: {
        dev: 'next dev',
        build: 'next build',
        start: 'next start'
      },
      dependencies: {
        next: '^14.0.0',
        react: '^18.2.0',
        'react-dom': '^18.2.0'
      }
    };
    await fs.writeFile(
      path.join(projectPath, 'package.json'),
      JSON.stringify(packageJson, null, 2)
    );

    // Create app directory
    await fs.mkdir(path.join(projectPath, 'app'), { recursive: true });

    // Create app/page.js
    const pageJs = `export default function Home() {
  return (
    <main style={{ padding: '2rem' }}>
      <h1>${projectName}</h1>
      <p>A Next.js project created with CodeX</p>
    </main>
  );
}
`;
    await fs.writeFile(path.join(projectPath, 'app', 'page.js'), pageJs);

    // Create app/layout.js
    const layoutJs = `export const metadata = {
  title: '${projectName}',
  description: 'Created with CodeX',
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
`;
    await fs.writeFile(path.join(projectPath, 'app', 'layout.js'), layoutJs);

    // Create README.md
    const readme = `# ${projectName}

A Next.js project created with CodeX.

## Getting Started

\`\`\`bash
npm install
npm run dev
\`\`\`

Open [http://localhost:3000](http://localhost:3000)
`;
    await fs.writeFile(path.join(projectPath, 'README.md'), readme);
  }

  /**
   * Get project metadata based on type
   */
  getProjectMetadata(type) {
    const metadata = {
      python: {
        framework: 'python',
        entryPoint: 'main.py',
        buildCommand: 'pip install -r requirements.txt',
        startCommand: 'python main.py',
        installedPackages: [],
        envVars: {}
      },
      nodejs: {
        framework: 'express',
        entryPoint: 'index.js',
        buildCommand: 'npm install',
        startCommand: 'npm start',
        installedPackages: [],
        envVars: {}
      },
      nextjs: {
        framework: 'next',
        entryPoint: 'app/page.js',
        buildCommand: 'npm install',
        startCommand: 'npm run dev',
        installedPackages: [],
        envVars: {}
      }
    };

    return metadata[type] || {};
  }

  /**
   * Get filesystem statistics
   */
  async getFilesystemStats(projectPath) {
    let totalSize = 0;
    let fileCount = 0;

    async function calculateSize(dirPath) {
      const entries = await fs.readdir(dirPath, { withFileTypes: true });
      
      for (const entry of entries) {
        const fullPath = path.join(dirPath, entry.name);
        
        if (entry.isDirectory()) {
          await calculateSize(fullPath);
        } else {
          const stats = await fs.stat(fullPath);
          totalSize += stats.size;
          fileCount++;
        }
      }
    }

    await calculateSize(projectPath);

    return { totalSize, fileCount };
  }

  /**
   * Index all project files in MongoDB
   */
  async indexProjectFiles(projectId, projectPath) {
    const files = [];

    async function indexDirectory(dirPath, relativePath = '') {
      const entries = await fs.readdir(dirPath, { withFileTypes: true });
      
      for (const entry of entries) {
        const entryRelativePath = path.join(relativePath, entry.name);
        const entryFullPath = path.join(dirPath, entry.name);
        
        if (entry.isDirectory()) {
          // Index directory
          files.push({
            fileId: uuidv4(),
            projectId,
            path: entryRelativePath,
            name: entry.name,
            type: 'directory',
            extension: '',
            size: 0,
            content: null,
            isLarge: false,
            mimeType: 'inode/directory',
            lockedBy: null,
            lockedAt: null,
            version: 1,
            lastModifiedBy: null,
            createdAt: new Date(),
            updatedAt: new Date()
          });

          // Recurse into subdirectory
          await indexDirectory(entryFullPath, entryRelativePath);
        } else {
          // Index file
          const stats = await fs.stat(entryFullPath);
          const extension = path.extname(entry.name);
          const isLarge = stats.size > 1024 * 1024; // > 1MB
          
          let content = null;
          if (!isLarge) {
            try {
              content = await fs.readFile(entryFullPath, 'utf-8');
            } catch (error) {
              // Binary file or encoding error
              content = null;
            }
          }

          files.push({
            fileId: uuidv4(),
            projectId,
            path: entryRelativePath,
            name: entry.name,
            type: 'file',
            extension,
            size: stats.size,
            content,
            isLarge,
            mimeType: this.getMimeType(extension),
            lockedBy: null,
            lockedAt: null,
            version: 1,
            lastModifiedBy: null,
            createdAt: new Date(),
            updatedAt: new Date()
          });
        }
      }
    }

    await indexDirectory(projectPath);

    if (files.length > 0) {
      await Models.projectFiles().insertMany(files);
      console.log(`[ProjectService] Indexed ${files.length} files for project ${projectId}`);
    }
  }

  /**
   * Get MIME type from extension
   */
  getMimeType(extension) {
    const mimeTypes = {
      '.js': 'text/javascript',
      '.jsx': 'text/javascript',
      '.ts': 'text/typescript',
      '.tsx': 'text/typescript',
      '.py': 'text/x-python',
      '.json': 'application/json',
      '.md': 'text/markdown',
      '.txt': 'text/plain',
      '.html': 'text/html',
      '.css': 'text/css',
      '.yml': 'text/yaml',
      '.yaml': 'text/yaml'
    };

    return mimeTypes[extension] || 'application/octet-stream';
  }

  /**
   * Start/Resume a project (unpause container)
   */
  async startProject(projectId, userId) {
    const project = await Models.projects().findOne({ projectId });
    
    if (!project) {
      throw new Error('Project not found');
    }

    const status = await DockerUtils.getContainerStatus(project.container.containerId);

    if (status === 'paused') {
      await DockerUtils.unpauseContainer(project.container.containerId, projectId);
    } else if (status === 'exited') {
      await DockerUtils.execCommand('docker', ['start', project.container.containerId]);
    }

    await Models.projects().updateOne(
      { projectId },
      { 
        $set: { 
          'container.status': 'running',
          'container.lastStarted': new Date(),
          lastAccessedAt: new Date()
        } 
      }
    );

    return { success: true, status: 'running' };
  }

  /**
   * Pause a project (save resources)
   */
  async pauseProject(projectId) {
    const project = await Models.projects().findOne({ projectId });
    
    if (!project) {
      throw new Error('Project not found');
    }

    await DockerUtils.pauseContainer(project.container.containerId, projectId);

    await Models.projects().updateOne(
      { projectId },
      { 
        $set: { 
          'container.status': 'paused',
          'container.lastPaused': new Date()
        } 
      }
    );

    return { success: true, status: 'paused' };
  }

  /**
   * Delete project (clean up everything)
   */
  async deleteProject(projectId, userId) {
    const project = await Models.projects().findOne({ projectId });
    
    if (!project) {
      throw new Error('Project not found');
    }

    // Verify user has permission (team owner/admin or project creator)
    const team = await Models.teams().findOne({ teamId: project.teamId });
    const member = team.members.find(m => String(m.userId) === String(userId));
    
    const hasPermission = 
      String(project.createdBy) === String(userId) ||
      ['owner', 'admin'].includes(member?.role);

    if (!hasPermission) {
      throw new Error('Permission denied');
    }

    // Step 1: Remove container
    try {
      await DockerUtils.removeContainer(
        project.container.containerId,
        projectId,
        true // Release port
      );
    } catch (error) {
      console.error('[ProjectService] Failed to remove container:', error);
    }

    // Step 2: Delete files from disk
    try {
      await fs.rm(project.filesystem.projectPath, { recursive: true, force: true });
    } catch (error) {
      console.error('[ProjectService] Failed to delete files:', error);
    }

    // Step 3: Delete from MongoDB
    await Models.projectFiles().deleteMany({ projectId });
    await Models.projects().deleteOne({ projectId });
    await Models.teams().updateOne(
      { teamId: project.teamId },
      { $pull: { projects: projectId } }
    );

    // Step 4: Release any active file locks
    await Models.fileLocks().deleteMany({ projectId });

    console.log(`[ProjectService] Project deleted: ${projectId}`);

    return { success: true, message: 'Project deleted successfully' };
  }
}

module.exports = new ProjectService();
```

**Action Items**:
- [ ] Create projectService.js
- [ ] Test all project operations
- [ ] Add transaction support
- [ ] Create integration tests
- [ ] Document service methods

---
# Complete Docker Integration Roadmap - Continued

## PHASE 4: FILE OPERATIONS & WEBSOCKET INTEGRATION (Days 11-14)

### TASK 5: File Operations Service

#### Subtask 5.1: Create File Service Layer
**File to create**: `src/services/fileService.js`

```javascript
const fs = require('fs').promises;
const path = require('path');
const { v4: uuidv4 } = require('uuid');
const { Models } = require('../models');
const chokidar = require('chokidar');

class FileService {
  constructor() {
    this.watchers = new Map(); // projectId -> watcher instance
  }

  /**
   * Create a new file or directory
   */
  async createFileOrDirectory(projectId, userId, filepath, type, content = '') {
    const project = await Models.projects().findOne({ projectId });
    
    if (!project) {
      throw new Error('Project not found');
    }

    // Security: Validate and sanitize path
    const safePath = this.sanitizePath(filepath);
    const fullPath = path.join(project.filesystem.projectPath, safePath);
    
    // Verify path is within project directory
    if (!this.isPathSafe(fullPath, project.filesystem.projectPath)) {
      throw new Error('Invalid file path - path traversal detected');
    }

    // Check if file/directory already exists
    const exists = await this.checkExists(fullPath);
    if (exists) {
      throw new Error(`${type} already exists at path: ${safePath}`);
    }

    try {
      if (type === 'directory') {
        // Create directory
        await fs.mkdir(fullPath, { recursive: true });
      } else {
        // Ensure parent directory exists
        await fs.mkdir(path.dirname(fullPath), { recursive: true });
        
        // Create file with content
        await fs.writeFile(fullPath, content, 'utf-8');
      }

      // Get file stats
      const stats = await fs.stat(fullPath);
      const extension = type === 'file' ? path.extname(safePath) : '';

      // Create file record in MongoDB
      const fileDoc = {
        fileId: uuidv4(),
        projectId,
        path: safePath,
        name: path.basename(safePath),
        type,
        extension,
        size: stats.size,
        content: type === 'file' && stats.size < 1024 * 1024 ? content : null,
        isLarge: stats.size > 1024 * 1024,
        mimeType: this.getMimeType(extension),
        lockedBy: null,
        lockedAt: null,
        version: 1,
        lastModifiedBy: userId,
        createdAt: new Date(),
        updatedAt: new Date()
      };

      await Models.projectFiles().insertOne(fileDoc);

      // Update project filesystem stats
      await this.updateFilesystemStats(projectId);

      console.log(`[FileService] Created ${type}: ${safePath}`);

      return fileDoc;

    } catch (error) {
      console.error('[FileService] Create error:', error);
      throw new Error(`Failed to create ${type}: ${error.message}`);
    }
  }

  /**
   * Read file content
   */
  async readFile(projectId, userId, filepath) {
    const project = await Models.projects().findOne({ projectId });
    
    if (!project) {
      throw new Error('Project not found');
    }

    const safePath = this.sanitizePath(filepath);
    const fullPath = path.join(project.filesystem.projectPath, safePath);

    if (!this.isPathSafe(fullPath, project.filesystem.projectPath)) {
      throw new Error('Invalid file path');
    }

    try {
      // Check if file exists in DB
      let fileDoc = await Models.projectFiles().findOne({
        projectId,
        path: safePath,
        type: 'file'
      });

      // If file has content cached in DB and it's not too old, return it
      if (fileDoc && fileDoc.content && !fileDoc.isLarge) {
        // Check if file was modified on disk since last DB update
        const stats = await fs.stat(fullPath);
        const diskModifiedTime = stats.mtime.getTime();
        const dbModifiedTime = new Date(fileDoc.updatedAt).getTime();

        if (diskModifiedTime <= dbModifiedTime) {
          console.log(`[FileService] Returning cached content for: ${safePath}`);
          return {
            ...fileDoc,
            fromCache: true
          };
        }
      }

      // Read from disk
      const content = await fs.readFile(fullPath, 'utf-8');
      const stats = await fs.stat(fullPath);

      // Update DB if file is small enough
      if (stats.size < 1024 * 1024) {
        await Models.projectFiles().updateOne(
          { projectId, path: safePath },
          { 
            $set: { 
              content,
              size: stats.size,
              updatedAt: new Date()
            } 
          },
          { upsert: true }
        );
      }

      return {
        fileId: fileDoc?.fileId || uuidv4(),
        projectId,
        path: safePath,
        name: path.basename(safePath),
        content,
        size: stats.size,
        extension: path.extname(safePath),
        mimeType: this.getMimeType(path.extname(safePath)),
        fromCache: false
      };

    } catch (error) {
      if (error.code === 'ENOENT') {
        throw new Error('File not found');
      }
      throw new Error(`Failed to read file: ${error.message}`);
    }
  }

  /**
   * Write/Update file content
   */
  async writeFile(projectId, userId, filepath, content) {
    const project = await Models.projects().findOne({ projectId });
    
    if (!project) {
      throw new Error('Project not found');
    }

    const safePath = this.sanitizePath(filepath);
    const fullPath = path.join(project.filesystem.projectPath, safePath);

    if (!this.isPathSafe(fullPath, project.filesystem.projectPath)) {
      throw new Error('Invalid file path');
    }

    // Check if file is locked by another user
    const lock = await Models.fileLocks().findOne({
      projectId,
      filename: safePath
    });

    if (lock && String(lock.lockedBy) !== String(userId)) {
      throw new Error(`File is locked by another user`);
    }

    try {
      // Write to disk
      await fs.writeFile(fullPath, content, 'utf-8');
      const stats = await fs.stat(fullPath);

      // Update MongoDB
      const updateData = {
        size: stats.size,
        content: stats.size < 1024 * 1024 ? content : null,
        isLarge: stats.size > 1024 * 1024,
        lastModifiedBy: userId,
        updatedAt: new Date(),
        $inc: { version: 1 }
      };

      const result = await Models.projectFiles().updateOne(
        { projectId, path: safePath },
        { $set: updateData },
        { upsert: true }
      );

      // Update project stats
      await this.updateFilesystemStats(projectId);

      console.log(`[FileService] Updated file: ${safePath}`);

      return {
        success: true,
        path: safePath,
        size: stats.size,
        version: (await Models.projectFiles().findOne({ projectId, path: safePath })).version
      };

    } catch (error) {
      console.error('[FileService] Write error:', error);
      throw new Error(`Failed to write file: ${error.message}`);
    }
  }

  /**
   * Delete file or directory
   */
  async deleteFileOrDirectory(projectId, userId, filepath) {
    const project = await Models.projects().findOne({ projectId });
    
    if (!project) {
      throw new Error('Project not found');
    }

    const safePath = this.sanitizePath(filepath);
    const fullPath = path.join(project.filesystem.projectPath, safePath);

    if (!this.isPathSafe(fullPath, project.filesystem.projectPath)) {
      throw new Error('Invalid file path');
    }

    try {
      // Check if it's a directory
      const stats = await fs.stat(fullPath);
      
      if (stats.isDirectory()) {
        // Delete directory and all contents
        await fs.rm(fullPath, { recursive: true, force: true });
        
        // Delete all files in this directory from DB
        await Models.projectFiles().deleteMany({
          projectId,
          path: { $regex: `^${safePath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}` }
        });
      } else {
        // Delete file
        await fs.unlink(fullPath);
        
        // Delete from DB
        await Models.projectFiles().deleteOne({
          projectId,
          path: safePath
        });
      }

      // Release any locks on this file
      await Models.fileLocks().deleteOne({
        projectId,
        filename: safePath
      });

      // Update project stats
      await this.updateFilesystemStats(projectId);

      console.log(`[FileService] Deleted: ${safePath}`);

      return { success: true, path: safePath };

    } catch (error) {
      if (error.code === 'ENOENT') {
        throw new Error('File or directory not found');
      }
      throw new Error(`Failed to delete: ${error.message}`);
    }
  }

  /**
   * Rename/Move file or directory
   */
  async renameFileOrDirectory(projectId, userId, oldPath, newPath) {
    const project = await Models.projects().findOne({ projectId });
    
    if (!project) {
      throw new Error('Project not found');
    }

    const safeOldPath = this.sanitizePath(oldPath);
    const safeNewPath = this.sanitizePath(newPath);
    
    const fullOldPath = path.join(project.filesystem.projectPath, safeOldPath);
    const fullNewPath = path.join(project.filesystem.projectPath, safeNewPath);

    if (!this.isPathSafe(fullOldPath, project.filesystem.projectPath) ||
        !this.isPathSafe(fullNewPath, project.filesystem.projectPath)) {
      throw new Error('Invalid file path');
    }

    try {
      // Ensure destination directory exists
      await fs.mkdir(path.dirname(fullNewPath), { recursive: true });

      // Rename on disk
      await fs.rename(fullOldPath, fullNewPath);

      // Update MongoDB
      const fileDoc = await Models.projectFiles().findOne({
        projectId,
        path: safeOldPath
      });

      if (fileDoc) {
        await Models.projectFiles().updateOne(
          { projectId, path: safeOldPath },
          { 
            $set: { 
              path: safeNewPath,
              name: path.basename(safeNewPath),
              lastModifiedBy: userId,
              updatedAt: new Date()
            } 
          }
        );

        // If it's a directory, update all child paths
        if (fileDoc.type === 'directory') {
          const children = await Models.projectFiles().find({
            projectId,
            path: { $regex: `^${safeOldPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/` }
          }).toArray();

          for (const child of children) {
            const newChildPath = child.path.replace(safeOldPath, safeNewPath);
            await Models.projectFiles().updateOne(
              { fileId: child.fileId },
              { $set: { path: newChildPath } }
            );
          }
        }
      }

      console.log(`[FileService] Renamed: ${safeOldPath} -> ${safeNewPath}`);

      return { success: true, oldPath: safeOldPath, newPath: safeNewPath };

    } catch (error) {
      throw new Error(`Failed to rename: ${error.message}`);
    }
  }

  /**
   * Get file tree structure
   */
  async getFileTree(projectId, rootPath = '') {
    const project = await Models.projects().findOne({ projectId });
    
    if (!project) {
      throw new Error('Project not found');
    }

    const safePath = this.sanitizePath(rootPath);
    const fullPath = path.join(project.filesystem.projectPath, safePath);

    if (!this.isPathSafe(fullPath, project.filesystem.projectPath)) {
      throw new Error('Invalid path');
    }

    try {
      const tree = await this.buildFileTree(fullPath, safePath);
      return tree;
    } catch (error) {
      throw new Error(`Failed to get file tree: ${error.message}`);
    }
  }

  /**
   * Build file tree recursively (optimized with parallel processing)
   */
  async buildFileTree(dirPath, relativePath, maxDepth = 10, currentDepth = 0) {
    if (currentDepth >= maxDepth) {
      return [];
    }

    const items = await fs.readdir(dirPath, { withFileTypes: true });
    
    // Filter out ignored items
    const ignoreDirs = ['node_modules', '.git', 'dist', 'build', '.next', '__pycache__', 'venv', '.venv'];
    const filteredItems = items.filter(item => {
      if (item.name.startsWith('.') && item.name !== '.env' && item.name !== '.env.example') {
        return false;
      }
      if (item.isDirectory() && ignoreDirs.includes(item.name)) {
        return false;
      }
      return true;
    });

    // Process all items in parallel
    const promises = filteredItems.map(async (item) => {
      const itemPath = path.join(dirPath, item.name);
      const itemRelativePath = path.join(relativePath, item.name);

      if (item.isDirectory()) {
        return {
          name: item.name,
          type: 'directory',
          path: itemRelativePath,
          children: await this.buildFileTree(itemPath, itemRelativePath, maxDepth, currentDepth + 1)
        };
      } else {
        const stats = await fs.stat(itemPath);
        return {
          name: item.name,
          type: 'file',
          path: itemRelativePath,
          size: stats.size,
          extension: path.extname(item.name),
          mimeType: this.getMimeType(path.extname(item.name))
        };
      }
    });

    const tree = await Promise.all(promises);

    // Sort: directories first, then files, alphabetically
    return tree.sort((a, b) => {
      if (a.type === b.type) {
        return a.name.localeCompare(b.name);
      }
      return a.type === 'directory' ? -1 : 1;
    });
  }

  /**
   * Start watching project directory for changes
   */
  startWatching(projectId, projectPath, onFileChange) {
    if (this.watchers.has(projectId)) {
      console.log(`[FileService] Already watching project: ${projectId}`);
      return;
    }

    const watcher = chokidar.watch(projectPath, {
      ignored: /(^|[\/\\])\.|node_modules|\.git/,
      persistent: true,
      ignoreInitial: true,
      awaitWriteFinish: {
        stabilityThreshold: 500,
        pollInterval: 100
      }
    });

    watcher
      .on('add', async (filepath) => {
        const relativePath = path.relative(projectPath, filepath);
        console.log(`[FileService] File added: ${relativePath}`);
        onFileChange({ event: 'add', path: relativePath, projectId });
      })
      .on('change', async (filepath) => {
        const relativePath = path.relative(projectPath, filepath);
        console.log(`[FileService] File changed: ${relativePath}`);
        onFileChange({ event: 'change', path: relativePath, projectId });
      })
      .on('unlink', async (filepath) => {
        const relativePath = path.relative(projectPath, filepath);
        console.log(`[FileService] File removed: ${relativePath}`);
        onFileChange({ event: 'unlink', path: relativePath, projectId });
      })
      .on('addDir', async (dirpath) => {
        const relativePath = path.relative(projectPath, dirpath);
        console.log(`[FileService] Directory added: ${relativePath}`);
        onFileChange({ event: 'addDir', path: relativePath, projectId });
      })
      .on('unlinkDir', async (dirpath) => {
        const relativePath = path.relative(projectPath, dirpath);
        console.log(`[FileService] Directory removed: ${relativePath}`);
        onFileChange({ event: 'unlinkDir', path: relativePath, projectId });
      });

    this.watchers.set(projectId, watcher);
    console.log(`[FileService] Started watching project: ${projectId}`);
  }

  /**
   * Stop watching project directory
   */
  async stopWatching(projectId) {
    const watcher = this.watchers.get(projectId);
    
    if (watcher) {
      await watcher.close();
      this.watchers.delete(projectId);
      console.log(`[FileService] Stopped watching project: ${projectId}`);
    }
  }

  /**
   * Update filesystem statistics for a project
   */
  async updateFilesystemStats(projectId) {
    const project = await Models.projects().findOne({ projectId });
    
    if (!project) {
      return;
    }

    let totalSize = 0;
    let fileCount = 0;

    async function calculateSize(dirPath) {
      try {
        const entries = await fs.readdir(dirPath, { withFileTypes: true });
        
        for (const entry of entries) {
          const fullPath = path.join(dirPath, entry.name);
          
          if (entry.isDirectory()) {
            await calculateSize(fullPath);
          } else {
            const stats = await fs.stat(fullPath);
            totalSize += stats.size;
            fileCount++;
          }
        }
      } catch (error) {
        // Directory might have been deleted
        console.error('[FileService] Error calculating size:', error.message);
      }
    }

    await calculateSize(project.filesystem.projectPath);

    await Models.projects().updateOne(
      { projectId },
      { 
        $set: { 
          'filesystem.totalSize': totalSize,
          'filesystem.fileCount': fileCount,
          'filesystem.lastSyncedAt': new Date()
        } 
      }
    );
  }

  /**
   * Sanitize file path to prevent directory traversal
   */
  sanitizePath(filepath) {
    // Remove leading/trailing slashes
    let cleaned = filepath.replace(/^\/+|\/+$/g, '');
    
    // Normalize path
    cleaned = path.normalize(cleaned);
    
    // Remove any ../ or ..\\ patterns
    cleaned = cleaned.replace(/^(\.\.(\/|\\|$))+/, '');
    
    return cleaned;
  }

  /**
   * Check if path is safe (within project directory)
   */
  isPathSafe(targetPath, projectPath) {
    const resolvedTarget = path.resolve(targetPath);
    const resolvedProject = path.resolve(projectPath);
    
    return resolvedTarget.startsWith(resolvedProject + path.sep) || 
           resolvedTarget === resolvedProject;
  }

  /**
   * Check if file/directory exists
   */
  async checkExists(filepath) {
    try {
      await fs.access(filepath);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Get MIME type from file extension
   */
  getMimeType(extension) {
    const mimeTypes = {
      '.js': 'text/javascript',
      '.jsx': 'text/javascript',
      '.ts': 'text/typescript',
      '.tsx': 'text/typescript',
      '.py': 'text/x-python',
      '.json': 'application/json',
      '.md': 'text/markdown',
      '.txt': 'text/plain',
      '.html': 'text/html',
      '.css': 'text/css',
      '.scss': 'text/x-scss',
      '.yml': 'text/yaml',
      '.yaml': 'text/yaml',
      '.xml': 'text/xml',
      '.sh': 'text/x-sh',
      '.sql': 'text/x-sql',
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.gif': 'image/gif',
      '.svg': 'image/svg+xml',
      '.pdf': 'application/pdf'
    };

    return mimeTypes[extension.toLowerCase()] || 'application/octet-stream';
  }
}

module.exports = new FileService();
```

**Action Items**:
- [ ] Create fileService.js
- [ ] Install chokidar: `npm install chokidar`
- [ ] Test all file operations
- [ ] Add file size limits
- [ ] Create unit tests

---

#### Subtask 5.2: Update File Routes
**File to modify**: `src/routes/file.routes.js`

```javascript
const express = require('express');
const { body, query, validationResult } = require('express-validator');
const { authMiddleware } = require('../middleware/auth');
const { verifyProjectAccess } = require('../middleware/teamAuth');
const fileService = require('../services/fileService');

const router = express.Router();

// All routes require authentication
router.use(authMiddleware);

/**
 * GET /api/files/:projectId/tree
 * Get file tree for a project
 */
router.get('/:projectId/tree', verifyProjectAccess, [
  query('path').optional().isString()
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { projectId } = req.params;
    const { path: rootPath = '' } = req.query;

    const tree = await fileService.getFileTree(projectId, rootPath);

    res.json({ 
      success: true,
      tree,
      projectId
    });

  } catch (error) {
    console.error('[FileRoutes] Get tree error:', error);
    res.status(500).json({ 
      success: false,
      error: error.message 
    });
  }
});

/**
 * GET /api/files/:projectId/read
 * Read file content
 */
router.get('/:projectId/read', verifyProjectAccess, [
  query('filepath').notEmpty().isString()
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { projectId } = req.params;
    const { filepath } = req.query;
    const { userId } = req.user;

    const fileData = await fileService.readFile(projectId, userId, filepath);

    res.json({ 
      success: true,
      file: fileData
    });

  } catch (error) {
    console.error('[FileRoutes] Read file error:', error);
    
    if (error.message.includes('not found')) {
      return res.status(404).json({ 
        success: false,
        error: error.message 
      });
    }

    res.status(500).json({ 
      success: false,
      error: error.message 
    });
  }
});

/**
 * POST /api/files/:projectId/write
 * Write/Update file content
 */
router.post('/:projectId/write', verifyProjectAccess, [
  body('filepath').notEmpty().isString(),
  body('content').exists()
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { projectId } = req.params;
    const { filepath, content } = req.body;
    const { userId } = req.user;

    // Validate content size
    const sizeInBytes = Buffer.byteLength(content, 'utf-8');
    const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10 MB

    if (sizeInBytes > MAX_FILE_SIZE) {
      return res.status(413).json({ 
        success: false,
        error: 'File too large',
        maxSize: MAX_FILE_SIZE,
        actualSize: sizeInBytes
      });
    }

    const result = await fileService.writeFile(projectId, userId, filepath, content);

    res.json({ 
      success: true,
      ...result
    });

  } catch (error) {
    console.error('[FileRoutes] Write file error:', error);
    
    if (error.message.includes('locked')) {
      return res.status(423).json({ 
        success: false,
        error: error.message 
      });
    }

    res.status(500).json({ 
      success: false,
      error: error.message 
    });
  }
});

/**
 * POST /api/files/:projectId/create
 * Create a new file or directory
 */
router.post('/:projectId/create', verifyProjectAccess, [
  body('filepath').notEmpty().isString(),
  body('type').isIn(['file', 'directory']),
  body('content').optional().isString()
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { projectId } = req.params;
    const { filepath, type, content = '' } = req.body;
    const { userId } = req.user;

    const fileDoc = await fileService.createFileOrDirectory(
      projectId,
      userId,
      filepath,
      type,
      content
    );

    res.status(201).json({ 
      success: true,
      message: `${type} created successfully`,
      file: fileDoc
    });

  } catch (error) {
    console.error('[FileRoutes] Create error:', error);
    
    if (error.message.includes('already exists')) {
      return res.status(409).json({ 
        success: false,
        error: error.message 
      });
    }

    res.status(500).json({ 
      success: false,
      error: error.message 
    });
  }
});

/**
 * DELETE /api/files/:projectId/delete
 * Delete a file or directory
 */
router.delete('/:projectId/delete', verifyProjectAccess, [
  query('filepath').notEmpty().isString()
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { projectId } = req.params;
    const { filepath } = req.query;
    const { userId } = req.user;

    const result = await fileService.deleteFileOrDirectory(projectId, userId, filepath);

    res.json({ 
      success: true,
      message: 'Deleted successfully',
      ...result
    });

  } catch (error) {
    console.error('[FileRoutes] Delete error:', error);
    
    if (error.message.includes('not found')) {
      return res.status(404).json({ 
        success: false,
        error: error.message 
      });
    }

    res.status(500).json({ 
      success: false,
      error: error.message 
    });
  }
});

/**
 * PATCH /api/files/:projectId/rename
 * Rename/Move a file or directory
 */
router.patch('/:projectId/rename', verifyProjectAccess, [
  body('oldPath').notEmpty().isString(),
  body('newPath').notEmpty().isString()
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { projectId } = req.params;
    const { oldPath, newPath } = req.body;
    const { userId } = req.user;

    const result = await fileService.renameFileOrDirectory(
      projectId,
      userId,
      oldPath,
      newPath
    );

    res.json({ 
      success: true,
      message: 'Renamed successfully',
      ...result
    });

  } catch (error) {
    console.error('[FileRoutes] Rename error:', error);
    res.status(500).json({ 
      success: false,
      error: error.message 
    });
  }
});

module.exports = router;
```

**Action Items**:
- [ ] Update file.routes.js
- [ ] Test all endpoints
- [ ] Add rate limiting
- [ ] Create API documentation
- [ ] Add integration tests

---

### TASK 6: WebSocket Integration for Real-Time Collaboration

#### Subtask 6.1: Enhanced WebSocket Handlers
**File to modify**: `src/sockets/index.js`

```javascript
const jwt = require('jsonwebtoken');
const { Models } = require('../models');
const DockerUtils = require('../utils/docker');
const fileService = require('../services/fileService');

const activeSessions = new Map(); // socketId -> { userId, teamId, projectId, username }
const projectUsers = new Map(); // projectId -> Set of socketIds
const terminalProcesses = new Map(); // projectId -> { process, subscribers: Set }

/**
 * Initialize Socket.io handlers
 */
function initializeSocketHandlers(io) {
  
  // Authentication middleware
  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth.token;
      
      if (!token) {
        return next(new Error('Authentication error: No token provided'));
      }

      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      const user = await Models.users().findOne({ userId: decoded.userId });

      if (!user) {
        return next(new Error('Authentication error: User not found'));
      }

      socket.userId = user.userId;
      socket.username = user.username;
      socket.email = user.email;
      
      next();
    } catch (error) {
      next(new Error('Authentication error: Invalid token'));
    }
  });

  io.on('connection', (socket) => {
    console.log(`[WebSocket] User connected: ${socket.username} (${socket.userId})`);

    /**
     * Join a project workspace
     */
    socket.on('join-project', async (data) => {
      try {
        const { projectId } = data;

        // Verify project access
        const project = await Models.projects().findOne({ projectId });
        
        if (!project) {
          return socket.emit('error', { message: 'Project not found' });
        }

        // Verify team membership
        const team = await Models.teams().findOne({ teamId: project.teamId });
        const isMember = team.members.some(m => String(m.userId) === String(socket.userId));

        if (!isMember) {
          return socket.emit('error', { message: 'Access denied: Not a team member' });
        }

        // Join socket room
        const roomName = `project:${projectId}`;
        socket.join(roomName);
        socket.currentProjectId = projectId;
        socket.currentTeamId = project.teamId;
        socket.currentRoom = roomName;

        // Track active session
        activeSessions.set(socket.id, {
          userId: socket.userId,
          username: socket.username,
          teamId: project.teamId,
          projectId,
          connectedAt: new Date()
        });

        // Track project users
        if (!projectUsers.has(projectId)) {
          projectUsers.set(projectId, new Set());
        }
        projectUsers.get(projectId).add(socket.id);

        // Save session to DB
        await Models.sessions().insertOne({
          socketId: socket.id,
          userId: socket.userId,
          teamId: project.teamId,
          projectId,
          activeFiles: [],
          connectedAt: new Date(),
          lastActivity: new Date()
        });

        // Unpause container if paused
        const containerStatus = await DockerUtils.getContainerStatus(project.container.containerId);
        
        if (containerStatus === 'paused') {
          await DockerUtils.unpauseContainer(project.container.containerId, projectId);
          await Models.projects().updateOne(
            { projectId },
            { 
              $set: { 
                'container.status': 'running',
                'container.lastStarted': new Date(),
                lastAccessedAt: new Date()
              } 
            }
          );
        } else if (containerStatus === 'exited') {
          await DockerUtils.execCommand('docker', ['start', project.container.containerId]);
          await Models.projects().updateOne(
            { projectId },
            { 
              $set: { 
                'container.status': 'running',
                'container.lastStarted': new Date(),
                lastAccessedAt: new Date()
              } 
            }
          );
        }

        // Get active file locks
        const locks = await Models.fileLocks().find({ projectId }).toArray();

        // Get list of active users in this project
        const activeUserSockets = Array.from(projectUsers.get(projectId) || []);
        const activeUsers = activeUserSockets
          .map(sid => activeSessions.get(sid))
          .filter(Boolean)
          .map(session => ({
            userId: session.userId,
            username: session.username
          }));

        // Notify user of successful join
        socket.emit('joined-project', {
          projectId,
          containerStatus: 'running',
          hostPort: project.container.hostPort,
          activeLocks: locks,
          activeUsers,
          message: 'Successfully joined project workspace'
        });

        // Notify others in the project
        socket.to(roomName).emit('user-joined', {
          userId: socket.userId,
          username: socket.username,
          timestamp: new Date()
        });

        // Start file watcher if not already watching
        if (!fileService.watchers.has(projectId)) {
          fileService.startWatching(
            projectId,
            project.filesystem.projectPath,
            (changeEvent) => {
              // Broadcast file changes to all users in project
              io.to(roomName).emit('file-system-change', changeEvent);
            }
          );
        }

        console.log(`[WebSocket] ${socket.username} joined project ${projectId}`);

      } catch (error) {
        console.error('[WebSocket] Join project error:', error);
        socket.emit('error', { message: 'Failed to join project', details: error.message });
      }
    });

    /**
     * Leave project workspace
     */
    socket.on('leave-project', async () => {
      await handleProjectLeave(socket, io);
    });

    /**
     * Acquire file lock
     */
    socket.on('lock-file', async (data) => {
      try {
        const { filepath } = data;
        const { currentProjectId: projectId } = socket;

        if (!projectId) {
          return socket.emit('error', { message: 'Not in a project workspace' });
        }

        // Check if file is already locked
        const existingLock = await Models.fileLocks().findOne({
          projectId,
          filename: filepath
        });

        if (existingLock) {
          if (String(existingLock.lockedBy) === String(socket.userId)) {
            // User already has the lock
            return socket.emit('file-locked', {
              filepath,
              lockedBy: socket.userId,
              lockedByMe: true,
              message: 'You already have the lock'
            });
          } else {
            // Locked by another user
            return socket.emit('file-lock-denied', {
              filepath,
              lockedBy: existingLock.lockedBy,
              lockedByUsername: (await Models.users().findOne({ userId: existingLock.lockedBy }))?.username,
              message: 'File is locked by another user'
            });
          }
        }

        // Create lock
        await Models.fileLocks().insertOne({
          projectId,
          filename: filepath,
          lockedBy: socket.userId,
          socketId: socket.id,
          timestamp: new Date()
        });

        // Update session
        await Models.sessions().updateOne(
          { socketId: socket.id },
          { 
            $addToSet: { activeFiles: filepath },
            $set: { lastActivity: new Date() }
          }
        );

        // Notify user
        socket.emit('file-locked', {
          filepath,
          lockedBy: socket.userId,
          lockedByMe: true,
          message: 'File locked successfully'
        });

        // Broadcast to others
        socket.to(socket.currentRoom).emit('file-locked-by-other', {
          filepath,
          lockedBy: socket.userId,
          lockedByUsername: socket.username
        });

        console.log(`[WebSocket] ${socket.username} locked file: ${filepath}`);

      } catch (error) {
        console.error('[WebSocket] Lock file error:', error);
        socket.emit('error', { message: 'Failed to lock file', details: error.message });
      }
    });

    /**
     * Release file lock
     */
    socket.on('unlock-file', async (data) => {
      try {
        const { filepath } = data;
        const { currentProjectId: projectId } = socket;

        if (!projectId) {
          return socket.emit('error', { message: 'Not in a project workspace' });
        }

        // Remove lock
        const result = await Models.fileLocks().deleteOne({
          projectId,
          filename: filepath,
          lockedBy: socket.userId
        });

        if (result.deletedCount === 0) {
          return socket.emit('error', { message: 'You do not have a lock on this file' });
        }

        // Update session
        await Models.sessions().updateOne(
          { socketId: socket.id },
          { 
            $pull: { activeFiles: filepath },
            $set: { lastActivity: new Date() }
          }
        );

        // Notify user
        socket.emit('file-unlocked', {
          filepath,
          message: 'File unlocked successfully'
        });

        // Broadcast to others
        socket.to(socket.currentRoom).emit('file-unlocked-by-other', {
          filepath,
          unlockedBy: socket.userId,
          unlockedByUsername: socket.username
        });

        console.log(`[WebSocket] ${socket.username} unlocked file: ${filepath}`);

      } catch (error) {
        console.error('[WebSocket] Unlock file error:', error);
        socket.emit('error', { message: 'Failed to unlock file', details: error.message });
      }
    });

    /**
     * File content change (real-time sync)
     */
    socket.on('file-change', async (data) => {
      try {
        const { filepath, content, diff } = data;
        const { currentProjectId: projectId } = socket;

        if (!projectId) {
          return socket.emit('error', { message: 'Not in a project workspace' });
        }

        // Verify user has lock
        const lock = await Models.fileLocks().findOne({
          projectId,
          filename: filepath,
          lockedBy: socket.userId
        });

        if (!lock) {
          return socket.emit('error', { message: 'You do not have a lock on this file' });
        }

        // Update last activity
        await Models.sessions().updateOne(
          { socketId: socket.id },
          { $set: { lastActivity: new Date() } }
        );

        // Broadcast change to others (send diff for efficiency)
        socket.to(socket.currentRoom).emit('file-changed', {
          filepath,
          diff: diff || null,
          content: diff ? null : content, // Send full content if no diff
          changedBy: socket.userId,
          changedByUsername: socket.username,
          timestamp: new Date()
        });

        console.log(`[WebSocket] ${socket.username} changed file: ${filepath}`);

      } catch (error) {
        console.error('[WebSocket] File change error:', error);
        socket.emit('error', { message: 'Failed to broadcast file change', details: error.message });
      }
    });

    /**
     * Start terminal session for project container
     */
    socket.on('start-terminal', async () => {
      try {
        const { currentProjectId: projectId } = socket;

        if (!projectId) {
          return socket.emit('error', { message: 'Not in a project workspace' });
        }

        const project = await Models.projects().findOne({ projectId });
        
        if (!project) {
          return socket.emit('error', { message: 'Project not found' });
        }

        // Check if terminal process already exists for this project
        if (!terminalProcesses.has(projectId)) {
          // No existing terminal, we'll start one on first command
          terminalProcesses.set(projectId, {
            process: null,
            subscribers: new Set()
          });
        }

        // Add this socket to subscribers
        terminalProcesses.get(projectId).subscribers.add(socket.id);

        socket.emit('terminal-ready', {
          message: 'Terminal session ready',
          projectId,
          containerId: project.container.containerId
        });

        console.log(`[WebSocket] Terminal session started for ${socket.username} on project ${projectId}`);

      } catch (error) {
        console.error('[WebSocket] Start terminal error:', error);
        socket.emit('error', { message: 'Failed to start terminal', details: error.message });
      }
    });

    /**
     * Execute command in container terminal
     */
    socket.on('terminal-command', async (data) => {
      try {
        const { command } = data;
        const { currentProjectId: projectId } = socket;

        if (!projectId) {
          return socket.emit('error', { message: 'Not in a project workspace' });
        }

        const project = await Models.projects().findOne({ projectId });
        
        if (!project) {
          return socket.emit('error', { message: 'Project not found' });
        }

        console.log(`[WebSocket] Executing command in ${projectId}: ${command}`);

        // Execute command and stream output
        const proc = DockerUtils.execCommandInContainer(
          project.container.containerId,
          command,
          (output) => {
            // Broadcast output to all terminal subscribers in this project
            const terminalSession = terminalProcesses.get(projectId);
            if (terminalSession) {
              terminalSession.subscribers.forEach(subscriberId => {
                io.to(subscriberId).emit('terminal-output', {
                  type: output.type,
                  data: output.data,
                  exitCode: output.exitCode
                });
              });
            }
          }
        );

        // Store process reference
        if (terminalProcesses.has(projectId)) {
          terminalProcesses.get(projectId).process = proc;
        }

      } catch (error) {
        console.error('[WebSocket] Terminal command error:', error);
        socket.emit('terminal-output', {
          type: 'stderr',
          data: `Error: ${error.message}\n`
        });
      }
    });

    /**
     * Stop terminal session
     */
    socket.on('stop-terminal', async () => {
      const { currentProjectId: projectId } = socket;

      if (projectId && terminalProcesses.has(projectId)) {
        const terminalSession = terminalProcesses.get(projectId);
        
        // Remove this socket from subscribers
        terminalSession.subscribers.delete(socket.id);

        // If no more subscribers, kill the process
        if (terminalSession.subscribers.size === 0 && terminalSession.process) {
          terminalSession.process.kill();
          terminalProcesses.delete(projectId);
          console.log(`[WebSocket] Terminal process killed for project ${projectId}`);
        }
      }

      socket.emit('terminal-stopped', { message: 'Terminal session ended' });
    });

    /**
     * Handle disconnection
     */
    socket.on('disconnect', async () => {
      await handleDisconnect(socket, io);
    });

  });

  console.log('[WebSocket] Socket.io handlers initialized');
}

/**
 * Handle project leave
 */
async function handleProjectLeave(socket, io) {
  const { currentProjectId: projectId, currentRoom } = socket;

  if (!projectId) {
    return;
  }

  try {
    // Leave room
    socket.leave(currentRoom);

    // Remove from project users
    if (projectUsers.has(projectId)) {
      projectUsers.get(projectId).delete(socket.id);
    }

    // Notify others
    socket.to(currentRoom).emit('user-left', {
      userId: socket.userId,
      username: socket.username,
      timestamp: new Date()
    });

    // Remove from terminal subscribers
    if (terminalProcesses.has(projectId)) {
      const terminalSession = terminalProcesses.get(projectId);
      terminalSession.subscribers.delete(socket.id);

      if (terminalSession.subscribers.size === 0 && terminalSession.process) {
        terminalSession.process.kill();
        terminalProcesses.delete(projectId);
      }
    }

    // Check if anyone else is in the project
    const remainingUsers = projectUsers.get(projectId)?.size || 0;

    if (remainingUsers === 0) {
      // Last user left, schedule container pause
      console.log(`[WebSocket] Last user left project ${projectId}, scheduling pause...`);
      
      setTimeout(async () => {
        // Double-check no one rejoined
        const stillEmpty = projectUsers.get(projectId)?.size || 0;
        
        if (stillEmpty === 0) {
          const project = await Models.projects().findOne({ projectId });
          
          if (project && project.container.status === 'running') {
            await DockerUtils.pauseContainer(project.container.containerId, projectId);
            await Models.projects().updateOne(
              { projectId },
              { 
                $set: { 
                  'container.status': 'paused',
                  'container.lastPaused': new Date()
                } 
              }
            );

            console.log(`[WebSocket] Container paused for project ${projectId} due to inactivity`);
          }

          // Stop file watcher
          await fileService.stopWatching(projectId);
        }
      }, parseInt(process.env.CONTAINER_IDLE_TIMEOUT_MS) || 300000); // 5 minutes default
    }

    socket.currentProjectId = null;
    socket.currentTeamId = null;
    socket.currentRoom = null;

    console.log(`[WebSocket] ${socket.username} left project ${projectId}`);

  } catch (error) {
    console.error('[WebSocket] Error handling project leave:', error);
  }
}

/**
 * Handle socket disconnection
 */
async function handleDisconnect(socket, io) {
  console.log(`[WebSocket] User disconnected: ${socket.username}`);

  const session = activeSessions.get(socket.id);

  if (session) {
    const { projectId } = session;

    // Release all file locks held by this user
    await Models.fileLocks().deleteMany({ socketId: socket.id });

    // Delete session from DB
    await Models.sessions().deleteOne({ socketId: socket.id });

    // Remove from active sessions
    activeSessions.delete(socket.id);

    // Handle project leave
    if (projectId) {
      await handleProjectLeave(socket, io);
    }
  }
}

module.exports = { initializeSocketHandlers };
```

**Action Items**:
- [ ] Update sockets/index.js
- [ ] Test all WebSocket events
- [ ] Add reconnection handling
- [ ] Implement heartbeat mechanism
- [ ] Create WebSocket documentation

---

## PHASE 5: TERMINAL INTEGRATION (Days 15-17)

### TASK 7: Interactive Terminal Implementation

#### Subtask 7.1: Enhanced Terminal Features
**Already implemented in Subtask 6.1** with events:
- `start-terminal` - Initialize terminal session
- `terminal-command` - Execute command
- `terminal-output` - Receive output
- `stop-terminal` - End session

#### Subtask 7.2: Terminal Command History
**File to create**: `src/services/terminalService.js`

```javascript
const { Models } = require('../models');
const { v4: uuidv4 } = require('uuid');

class TerminalService {
  
  /**
   * Save command to history
   */
  async saveCommand(projectId, userId, command, output, exitCode) {
    try {
      const commandDoc = {
        commandId: uuidv4(),
        projectId,
        userId,
        command,
        output: output.substring(0, 10000), // Limit output size
        exitCode,
        executedAt: new Date()
      };

      await Models.getDB().collection('commandHistory').insertOne(commandDoc);

    } catch (error) {
      console.error('[TerminalService] Failed to save command:', error);
    }
  }

  /**
   * Get command history for a project
   */
  async getCommandHistory(projectId, limit = 50) {
    try {
      const history = await Models.getDB()
        .collection('commandHistory')
        .find({ projectId })
        .sort({ executedAt: -1 })
        .limit(limit)
        .toArray();

      return history;

    } catch (error) {
      console.error('[TerminalService] Failed to get command history:', error);
      return [];
    }
  }

  /**
   * Clear command history for a project
   */
  async clearCommandHistory(projectId) {
    try {
      await Models.getDB()
        .collection('commandHistory')
        .deleteMany({ projectId });

      return { success: true };

    } catch (error) {
      console.error('[TerminalService] Failed to clear command history:', error);
      throw error;
    }
  }
}

module.exports = new TerminalService();
```

**Action Items**:
- [ ] Create terminalService.js
- [ ] Add command history collection to MongoDB
- [ ] Integrate with WebSocket terminal events
- [ ] Add history retrieval endpoint
- [ ] Test command history

---

## PHASE 6: CONTAINER LIFECYCLE MANAGEMENT (Days 18-20)

### TASK 8: Auto-Pause and Resource Management

#### Subtask 8.1: Container Lifecycle Monitor
**File to create**: `src/jobs/containerLifecycleMonitor.js`

```javascript
const { Models } = require('../models');
const DockerUtils = require('../utils/docker');

class ContainerLifecycleMonitor {
  constructor() {
    this.checkInterval = 60000; // Check every minute
    this.idleTimeout = parseInt(process.env.CONTAINER_IDLE_TIMEOUT_MS) || 300000; // 5 minutes
    this.isRunning = false;
  }

  /**
   * Start monitoring
   */
  start() {
    if (this.isRunning) {
      console.log('[LifecycleMonitor] Already running');
      return;
    }

    console.log('[LifecycleMonitor] Starting container lifecycle monitor');
    this.isRunning = true;
    this.intervalId = setInterval(() => this.check(), this.checkInterval);
  }

  /**
   * Stop monitoring
   */
  stop() {
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.isRunning = false;
      console.log('[LifecycleMonitor] Stopped');
    }
  }

  /**
   * Check all running containers
   */
  async check() {
    try {
      // Get all projects with running containers
      const projects = await Models.projects().find({
        'container.status': 'running'
      }).toArray();

      console.log(`[LifecycleMonitor] Checking ${projects.length} running containers`);

      for (const project of projects) {
        await this.checkProject(project);
      }

    } catch (error) {
      console.error('[LifecycleMonitor] Check error:', error);
    }
  }

  /**
   * Check individual project
   */
  async checkProject(project) {
    try {
      const { projectId, container } = project;

      // Check if any active sessions
      const activeSessions = await Models.sessions().countDocuments({
        projectId,
        lastActivity: { $gte: new Date(Date.now() - this.idleTimeout) }
      });

      if (activeSessions === 0) {
        // No active sessions, pause container
        console.log(`[LifecycleMonitor] Pausing idle container for project ${projectId}`);

        await DockerUtils.pauseContainer(container.containerId, projectId);
        
        await Models.projects().updateOne(
          { projectId },
          { 
            $set: { 
              'container.status': 'paused',
              'container.lastPaused': new Date()
            } 
          }
        );
      } else {
        // Update last accessed time
        await Models.projects().updateOne(
          { projectId },
          { $set: { lastAccessedAt: new Date() } }
        );
      }

    } catch (error) {
      console.error(`[LifecycleMonitor] Error checking project ${project.projectId}:`, error);
    }
  }

  /**
   * Get monitor statistics
   */
  async getStats() {
    const runningCount = await Models.projects().countDocuments({
      'container.status': 'running'
    });

    const pausedCount = await Models.projects().countDocuments({
      'container.status': 'paused'
    });

    const stoppedCount = await Models.projects().countDocuments({
      'container.status': 'stopped'
    });

    return {
      running: runningCount,
      paused: pausedCount,
      stopped: stoppedCount,
      total: runningCount + pausedCount + stoppedCount,
      isMonitoring: this.isRunning,
      checkInterval: this.checkInterval,
      idleTimeout: this.idleTimeout
    };
  }
}

module.exports = new ContainerLifecycleMonitor();
```

**Action Items**:
- [ ] Create containerLifecycleMonitor.js
- [ ] Start monitor on server startup
- [ ] Add monitoring dashboard endpoint
- [ ] Test auto-pause functionality
- [ ] Add alerting for errors

---

#### Subtask 8.2: Resource Usage Monitor
**File to create**: `src/jobs/resourceMonitor.js`

```javascript
const { Models } = require('../models');
const DockerUtils = require('../utils/docker');

class ResourceMonitor {
  constructor() {
    this.checkInterval = 30000; // Check every 30 seconds
    this.isRunning = false;
  }

  start() {
    if (this.isRunning) {
      return;
    }

    console.log('[ResourceMonitor] Starting resource monitor');
    this.isRunning = true;
    this.intervalId = setInterval(() => this.check(), this.checkInterval);
  }

  stop() {
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.isRunning = false;
      console.log('[ResourceMonitor] Stopped');
    }
  }

  async check() {
    try {
      const projects = await Models.projects().find({
        'container.status': { $in: ['running', 'paused'] }
      }).toArray();

      for (const project of projects) {
        if (project.container.status === 'running') {
          await this.checkContainerResources(project);
        }
      }

    } catch (error) {
      console.error('[ResourceMonitor] Check error:', error);
    }
  }

  async checkContainerResources(project) {
    try {
      const stats = await DockerUtils.getContainerStats(project.container.containerId);

      if (stats) {
        // Save stats to DB (optional - for analytics)
        await Models.containerEvents().insertOne({
          eventId: require('uuid').v4(),
          containerId: project.container.containerId,
          projectId: project.projectId,
          eventType: 'resource_stats',
          details: stats,
          timestamp: new Date()
        });

        // Check for resource limits
        const memoryPercent = parseFloat(stats.memoryPercent);
        const cpuPercent = parseFloat(stats.cpu);

        // Alert if using too many resources (optional)
        if (memoryPercent > 90) {
          console.warn(`[ResourceMonitor] High memory usage for ${project.projectId}: ${memoryPercent}%`);
        }

        if (cpuPercent > 90) {
          console.warn(`[ResourceMonitor] High CPU usage for ${project.projectId}: ${cpuPercent}%`);
        }
      }

    } catch (error) {
      console.error(`[ResourceMonitor] Error checking resources for ${project.projectId}:`, error);
    }
  }

  async getAggregatedStats() {
    const projects = await Models.projects().find({
      'container.status': 'running'
    }).toArray();

    const stats = [];

    for (const project of projects) {
      try {
        const containerStats = await DockerUtils.getContainerStats(project.container.containerId);
        if (containerStats) {
          stats.push({
            projectId: project.projectId,
            projectName: project.name,
            ...containerStats
          });
        }
      } catch (error) {
        console.error(`Error getting stats for ${project.projectId}:`, error);
      }
    }

    return stats;
  }
}

module.exports = new ResourceMonitor();
```

**Action Items**:
- [ ] Create resourceMonitor.js
- [ ] Start monitor on server startup
- [ ] Add resource dashboard endpoint
- [ ] Implement alerting thresholds
- [ ] Test resource monitoring

---

### TASK 9: Update Server Initialization

#### Subtask 9.1: Update Server.js
**File to modify**: `src/server.js`

```javascript
require('dotenv').config();
const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const cors = require('cors');
const helmet = require('helmet');
const { connectDB } = require('./config/database');
const { initializeSocketHandlers } = require('./sockets');
const errorHandler = require('./middleware/errorHandler');
const portManager = require('./utils/portManager');
const containerLifecycleMonitor = require('./jobs/containerLifecycleMonitor');
const resourceMonitor = require('./jobs/resourceMonitor');

// Import routes
const authRoutes = require('./routes/auth.routes');
const projectRoutes = require('./routes/project.routes');
const teamRoutes = require('./routes/team.routes');
const fileRoutes = require('./routes/file.routes');

const app = express();
const server = http.createServer(app);

// Socket.io configuration
const io = socketIo(server, {
  cors: {
    origin: process.env.ALLOWED_ORIGINS?.split(',') || ['http://localhost:5173'],
    methods: ['GET', 'POST'],
    credentials: true
  },
  pingTimeout: 60000,
  pingInterval: 25000
});

// Middleware
app.use(helmet());
app.use(cors({
  origin: process.env.ALLOWED_ORIGINS?.split(',') || ['http://localhost:5173'],
  credentials: true
}));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Request logging middleware
app.use((req, res, next) => {
  console.log(`${new Date().toISOString()} - ${req.method} ${req.path}`);
  next();
});

// Health check endpoint
app.get('/health', async (req, res) => {
  const lifecycleStats = await containerLifecycleMonitor.getStats();
  const portStats = portManager.getStats();

  res.json({ 
    status: 'ok', 
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
    containers: lifecycleStats,
    ports: portStats
  });
});

// API Routes
app.use('/api/auth', authRoutes);
app.use('/api/projects', projectRoutes);
app.use('/api/teams', teamRoutes);
app.use('/api/files', fileRoutes);

// 404 handler
app.use((req, res) => {
  res.status(404).json({ error: 'Route not found' });
});

// Error handling middleware (must be last)
app.use(errorHandler);

// Initialize Socket.io handlers
initializeSocketHandlers(io);

// Start server
const PORT = process.env.PORT || 3000;

const startServer = async () => {
  try {
    // Connect to MongoDB
    await connectDB();
    console.log('✓ Database connected');

    // Initialize port manager
    await portManager.initialize();
    console.log('✓ Port manager initialized');

    // Start background jobs
    containerLifecycleMonitor.start();
    console.log('✓ Container lifecycle monitor started');

    resourceMonitor.start();
    console.log('✓ Resource monitor started');

    // Start listening
    server.listen(PORT, () => {
      console.log(`✓ Server running on port ${PORT}`);
      console.log(`✓ Environment: ${process.env.NODE_ENV || 'development'}`);
      console.log(`✓ Projects directory: ${process.env.PROJECTS_BASE_PATH || '/projects'}`);
    });
  } catch (error) {
    console.error('Failed to start server:', error);
    process.exit(1);
  }
};

// Graceful shutdown
const shutdown = async () => {
  console.log('Shutting down gracefully...');

  // Stop background jobs
  containerLifecycleMonitor.stop();
  resourceMonitor.stop();

  // Close server
  server.close(() => {
    console.log('Server closed');
    process.exit(0);
  });

  // Force close after timeout
  setTimeout(() => {
    console.error('Could not close connections in time, forcefully shutting down');
    process.exit(1);
  }, 30000);
};

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

startServer();

module.exports = { app, server, io };
```

**Action Items**:
- [ ] Update server.js
- [ ] Test server startup
- [ ] Verify all monitors start
- [ ] Test graceful shutdown
- [ ] Add startup logging

---

## PHASE 7: PROJECT ROUTES UPDATE (Days 21-22)

### TASK 10: Complete Project Routes

#### Subtask 10.1: Update Project Routes
**File to modify**: `src/routes/project.routes.js`

```javascript
const express = require('express');
const { body, validationResult } = require('express-validator');
const { authMiddleware } = require('../middleware/auth');
const { verifyProjectAccess } = require('../middleware/teamAuth');
const projectService = require('../services/projectService');
const DockerUtils = require('../utils/docker');

const router = express.Router();

// All routes require authentication
router.use(authMiddleware);

/**
 * POST /api/projects
 * Create a new project
 */
router.post('/', [
  body('name').trim().isLength({ min: 1, max: 100 }),
  body('type').isIn(['python', 'nodejs', 'nextjs']),
  body('teamId').notEmpty(),
  body('description').optional().isString()
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ success: false, errors: errors.array() });
    }

    const { userId } = req.user;
    const projectData = req.body;

    const result = await projectService.createProject(userId, projectData.teamId, projectData);

    res.status(201).json({
      success: true,
      message: 'Project created successfully',
      ...result
    });

  } catch (error) {
    console.error('[ProjectRoutes] Create error:', error);
    
    if (error.message.includes('not a team member')) {
      return res.status(403).json({ success: false, error: error.message });
    }

    res.status(500).json({ success: false, error: error.message });
  }
});

/**
 * GET /api/projects
 * List all projects accessible to user
 */
router.get('/', async (req, res) => {
  try {
    const { userId } = req.user;

    // Get all teams user is member of
    const { Models } = require('../models');
    const teams = await Models.teams().find({
      'members.userId': userId
    }).toArray();

    const teamIds = teams.map(t => t.teamId);

    // Get all projects for these teams
    const projects = await Models.projects().find({
      teamId: { $in: teamIds }
    }).toArray();

    res.json({
      success: true,
      projects,
      count: projects.length
    });

  } catch (error) {
    console.error('[ProjectRoutes] List error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

/**
 * GET /api/projects/:projectId
 * Get project details
 */
router.get('/:projectId', verifyProjectAccess, async (req, res) => {
  try {
    const project = req.project;

    // Get container status
    const containerStatus = await DockerUtils.getContainerStatus(project.container.containerId);

    res.json({
      success: true,
      project: {
        ...project,
        container: {
          ...project.container,
          actualStatus: containerStatus
        }
      }
    });

  } catch (error) {
    console.error('[ProjectRoutes] Get error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

/**
 * POST /api/projects/:projectId/start
 * Start/Resume project container
 */
router.post('/:projectId/start', verifyProjectAccess, async (req, res) => {
  try {
    const { projectId } = req.params;
    const { userId } = req.user;

    const result = await projectService.startProject(projectId, userId);

    res.json({
      success: true,
      message: 'Project started successfully',
      ...result
    });

  } catch (error) {
    console.error('[ProjectRoutes] Start error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

/**
 * POST /api/projects/:projectId/pause
 * Pause project container
 */
router.post('/:projectId/pause', verifyProjectAccess, async (req, res) => {
  try {
    const { projectId } = req.params;

    const result = await projectService.pauseProject(projectId);

    res.json({
      success: true,
      message: 'Project paused successfully',
      ...result
    });

  } catch (error) {
    console.error('[ProjectRoutes] Pause error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

/**
 * DELETE /api/projects/:projectId
 * Delete project
 */
router.delete('/:projectId', verifyProjectAccess, async (req, res) => {
  try {
    const { projectId } = req.params;
    const { userId } = req.user;

    const result = await projectService.deleteProject(projectId, userId);

    res.json({
      success: true,
      ...result
    });

  } catch (error) {
    console.error('[ProjectRoutes] Delete error:', error);
    
    if (error.message.includes('Permission denied')) {
      return res.status(403).json({ success: false, error: error.message });
    }

    res.status(500).json({ success: false, error: error.message });
  }
});

/**
 * GET /api/projects/:projectId/stats
 * Get project statistics and container info
 */
router.get('/:projectId/stats', verifyProjectAccess, async (req, res) => {
  try {
    const { project } = req;

    // Get container stats
    const containerStats = await DockerUtils.getContainerStats(project.container.containerId);

    // Get file count from DB
    const { Models } = require('../models');
    const fileCount = await Models.projectFiles().countDocuments({
      projectId: project.projectId
    });

    res.json({
      success: true,
      stats: {
        files: {
          total: fileCount,
          size: project.filesystem.totalSize,
          lastSynced: project.filesystem.lastSyncedAt
        },
        container: containerStats,
        lastAccessed: project.lastAccessedAt,
        createdAt: project.createdAt
      }
    });

  } catch (error) {
    console.error('[ProjectRoutes] Stats error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

module.exports = router;
```

**Action Items**:
- [ ] Update project.routes.js
- [ ] Test all project endpoints
- [ ] Add pagination to list endpoint
- [ ] Create API documentation
- [ ] Add integration tests

---

## PHASE 8: TESTING & OPTIMIZATION (Days 23-25)

### TASK 11: Comprehensive Testing

#### Subtask 11.1: Integration Tests
**File to create**: `tests/integration/docker-flow.test.js`

```javascript
const request = require('supertest');
const { app } = require('../../src/server');
const { Models } = require('../../src/models');
const { connectDB } = require('../../src/config/database');

describe('Docker Integration Flow', () => {
  let authToken;
  let userId;
  let teamId;
  let projectId;

  beforeAll(async () => {
    await connectDB();
  });

  describe('Complete User Flow', () => {
    
    test('1. User Registration', async () => {
      const response = await request(app)
        .post('/api/auth/register')
        .send({
          email: 'test@example.com',
          username: 'testuser',
          password: 'password123'
        });

      expect(response.status).toBe(201);
      expect(response.body).toHaveProperty('token');
      
      authToken = response.body.token;
      userId = response.body.user.userId;
    });

    test('2. Create Team', async () => {
      const response = await request(app)
        .post('/api/teams')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          name: 'Test Team'
        });

      expect(response.status).toBe(201);
      expect(response.body.team).toHaveProperty('teamId');
      
      teamId = response.body.team.teamId;
    });

    test('3. Create Project with Container', async () => {
      const response = await request(app)
        .post('/api/projects')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          name: 'Test Node.js Project',
          type: 'nodejs',
          teamId: teamId,
          description: 'Integration test project'
        });

      expect(response.status).toBe(201);
      expect(response.body.success).toBe(true);
      expect(response.body.project).toHaveProperty('projectId');
      expect(response.body.project.container).toHaveProperty('containerId');
      expect(response.body.project.container.status).toBe('running');
      
      projectId = response.body.project.projectId;
    });

    test('4. Get File Tree', async () => {
      const response = await request(app)
        .get(`/api/files/${projectId}/tree`)
        .set('Authorization', `Bearer ${authToken}`);

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
      expect(Array.isArray(response.body.tree)).toBe(true);
      expect(response.body.tree.length).toBeGreaterThan(0);
    });

    test('5. Create New File', async () => {
      const response = await request(app)
        .post(`/api/files/${projectId}/create`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          filepath: 'test.js',
          type: 'file',
          content: 'console.log("Hello World");'
        });

      expect(response.status).toBe(201);
      expect(response.body.success).toBe(true);
    });

    test('6. Read File Content', async () => {
      const response = await request(app)
        .get(`/api/files/${projectId}/read`)
        .set('Authorization', `Bearer ${authToken}`)
        .query({ filepath: 'test.js' });

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
      expect(response.body.file.content).toContain('Hello World');
    });

    test('7. Update File Content', async () => {
      const response = await request(app)
        .post(`/api/files/${projectId}/write`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          filepath: 'test.js',
          content: 'console.log("Updated content");'
        });

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
    });

    test('8. Pause Project', async () => {
      const response = await request(app)
        .post(`/api/projects/${projectId}/pause`)
        .set('Authorization', `Bearer ${authToken}`);

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
      expect(response.body.status).toBe('paused');
    });

    test('9. Resume Project', async () => {
      const response = await request(app)
        .post(`/api/projects/${projectId}/start`)
        .set('Authorization', `Bearer ${authToken}`);

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
      expect(response.body.status).toBe('running');
    });

    test('10. Delete Project', async () => {
      const response = await request(app)
        .delete(`/api/projects/${projectId}`)
        .set('Authorization', `Bearer ${authToken}`);

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
    });
  });

  afterAll(async () => {
    // Cleanup
    if (userId) {
      await Models.users().deleteOne({ userId });
    }
    if (teamId) {
      await Models.teams().deleteOne({ teamId });
    }
  });
});
```

**Action Items**:
- [ ] Create integration tests
- [ ] Install test dependencies: `npm install --save-dev jest supertest`
- [ ] Add test script to package.json
- [ ] Create CI/CD pipeline
- [ ] Achieve >80% code coverage

---

#### Subtask 11.2: Load Testing
**File to create**: `tests/load/artillery-config.yml`

```yaml
config:
  target: "http://localhost:3000"
  phases:
    - duration: 60
      arrivalRate: 5
      name: "Warm up"
    - duration: 120
      arrivalRate: 20
      name: "Sustained load"
    - duration: 60
      arrivalRate: 50
      name: "Peak load"
  variables:
    testEmail: "loadtest@example.com"
    testPassword: "testpass123"

scenarios:
  - name: "Complete Project Flow"
    flow:
      - post:
          url: "/api/auth/register"
          json:
            email: "{{ testEmail }}"
            username: "loadtester"
            password: "{{ testPassword }}"
          capture:
            - json: "$.token"
              as: "token"
      
      - post:
          url: "/api/teams"
          headers:
            Authorization: "Bearer {{ token }}"
          json:
            name: "Load Test Team"
          capture:
            - json: "$.team.teamId"
              as: "teamId"
      
      - post:
          url: "/api/projects"
          headers:
            Authorization: "Bearer {{ token }}"
          json:
            name: "Load Test Project"
            type: "nodejs"
            teamId: "{{ teamId }}"
          capture:
            - json: "$.project.projectId"
              as: "projectId"
      
      - get:
          url: "/api/files/{{ projectId }}/tree"
          headers:
            Authorization: "Bearer {{ token }}"
      
      - post:
          url: "/api/files/{{ projectId }}/create"
          headers:
            Authorization: "Bearer {{ token }}"
          json:
            filepath: "test.js"
            type: "file"
            content: "console.log('test');"
```

**Action Items**:
- [ ] Install Artillery: `npm install -g artillery`
- [ ] Create load test configuration
- [ ] Run load tests
- [ ] Analyze bottlenecks
- [ ] Optimize slow endpoints

---

### TASK 12: Documentation

#### Subtask 12.1: Complete API Documentation
**File to create**: `docs/API.md`

```markdown
# CodeX API Documentation

## Base URL
```
http://localhost:3000/api
```

## Authentication
All protected endpoints require JWT token in Authorization header:
```
Authorization: Bearer <token>
```

## Endpoints

### Authentication

#### POST /auth/register
Register a new user.

**Request:**
```json
{
  "email": "user@example.com",
  "username": "johndoe",
  "password": "securepassword"
}
```

**Response (201):**
```json
{
  "message": "User registered successfully",
  "token": "jwt-token-here",
  "user": {
    "userId": "uuid",
    "email": "user@example.com",
    "username": "johndoe"
  }
}
```

[Continue with all endpoints...]
```

**Action Items**:
- [ ] Document all API endpoints
- [ ] Add request/response examples
- [ ] Document WebSocket events
- [ ] Create Postman collection
- [ ] Add error codes reference

---

#### Subtask 12.2: Deployment Guide
**File to create**: `docs/DEPLOYMENT.md`

```markdown
# Deployment Guide

## Prerequisites
- Ubuntu 20.04+ or similar Linux distribution
- Docker Engine 20.10+
- MongoDB 6.0+
- Node.js 18+
- At least 4GB RAM
- 20GB+ disk space

## Step 1: Clone Repository
```bash
git clone <repository-url>
cd codex-backend
```

## Step 2: Install Dependencies
```bash
npm install
```

## Step 3: Build Docker Images
```bash
cd docker/images
chmod +x build-all.sh
./build-all.sh
```

## Step 4: Configure Environment
```bash
cp .env.example .env
nano .env
```

Configure the following:
```env
PORT=3000
MONGODB_URI=mongodb://localhost:27017/codex
JWT_SECRET=your-secret-key-here
PROJECTS_BASE_PATH=/projects
DOCKER_NETWORK=codex-network
```

## Step 5: Create Projects Directory
```bash
sudo mkdir -p /projects
sudo chown -R $USER:$USER /projects
chmod 755 /projects
```

## Step 6: Create Docker Network
```bash
docker network create codex-network
```

## Step 7: Start MongoDB
```bash
# Using Docker
docker run -d \
  --name codex-mongodb \
  --network codex-network \
  -p 27017:27017 \
  -v mongodb-data:/data/db \
  mongo:6
```

## Step 8: Start Server
```bash
# Development
npm run dev

# Production
npm start
```

## Production Deployment with PM2
```bash
# Install PM2
npm install -g pm2

# Start with PM2
pm2 start src/server.js --name codex-backend

# Enable startup script
pm2 startup
pm2 save
```

## Docker Compose (Alternative)
```bash
docker-compose up -d
```

## Monitoring
Access monitoring dashboard:
```
http://localhost:3000/health
```

## Troubleshooting
[Add common issues and solutions...]
```

**Action Items**:
- [ ] Create deployment guide
- [ ] Add production best practices
- [ ] Document security considerations
- [ ] Create backup/restore procedures
- [ ] Add monitoring setup guide

---

## SUMMARY: Complete Implementation Checklist

### Infrastructure (Days 1-3)
- [  ] Create Docker images for Python, Node.js, Next.js
- [ ] Setup environment configuration
- [ ] Update MongoDB schemas
- [ ] Create container events collection

### Core Services (Days 4-10)
- [ ] Implement port manager
- [ ] Create enhanced Docker utilities
- [ ] Build project service layer
- [ ] Implement file service layer

### API & Routes (Days 11-14)
- [ ] Update file routes
- [ ] Update project routes
- [ ] Add validation and error handling

### Real-Time Features (Days 15-17)
- [ ] Implement WebSocket handlers
- [ ] Add file locking system
- [ ] Create terminal integration
- [ ] Implement file watching

### Automation (Days 18-20)
- [ ] Create container lifecycle monitor
- [ ] Implement resource monitor
- [ ] Add auto-pause functionality
- [ ] Update server initialization

### Testing (Days 21-25)
- [ ] Write integration tests
- [ ] Perform load testing
- [ ] Create API documentation
- [ ] Write deployment guide
- [ ] Conduct security audit

---

**This completes the full implementation roadmap! You now have a detailed, step-by-step plan to build a production-ready collaborative coding platform with Docker integration.**