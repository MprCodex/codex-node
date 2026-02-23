/**
 * Container Configuration
 * Defines pool sizes, image names, and container settings for each supported framework
 */

const containerConfig = {
  // Container pool sizes for each framework type
  poolSize: {
    python: parseInt(process.env.POOL_SIZE_PYTHON) || 3,
    nextjs: parseInt(process.env.POOL_SIZE_NEXTJS) || 3,
    nodejs: parseInt(process.env.POOL_SIZE_NODEJS) || 3
  },

  // Docker image names for each framework
  images: {
    python: process.env.IMAGE_PYTHON || 'codex-python:latest',
    nextjs: process.env.IMAGE_NEXTJS || 'codex-nextjs:latest',
    nodejs: process.env.IMAGE_NODEJS || 'codex-nodejs:latest'
  },

  // Framework-specific container configurations
  containerConfig: {
    python: {
      exposedPorts: [8000, 5000],
      workDir: '/workspace',
      shell: '/bin/bash',
      defaultCommand: 'bash',
      healthCheck: {
        endpoint: '/health',
        ports: [8000, 5000]
      },
      environment: {
        PYTHONUNBUFFERED: '1',
        PYTHONDONTWRITEBYTECODE: '1'
      }
    },
    nextjs: {
      exposedPorts: [3000],
      workDir: '/workspace',
      shell: '/bin/sh',
      defaultCommand: 'sh',
      healthCheck: {
        endpoint: '/',
        ports: [3000]
      },
      environment: {
        NODE_ENV: 'development',
        NEXT_TELEMETRY_DISABLED: '1'
      }
    },
    nodejs: {
      exposedPorts: [3000, 5000, 8080],
      workDir: '/workspace',
      shell: '/bin/sh',
      defaultCommand: 'sh',
      healthCheck: {
        endpoint: '/health',
        ports: [3000, 5000, 8080]
      },
      environment: {
        NODE_ENV: 'development'
      }
    }
  },

  // Port allocation settings
  portAllocation: {
    startPort: parseInt(process.env.CONTAINER_PORT_START) || 10000,
    endPort: parseInt(process.env.CONTAINER_PORT_END) || 20000,
    reservedPorts: [10000] // Ports to skip
  },

  // Container lifecycle settings
  lifecycle: {
    // Time in ms before an idle container is paused
    idleTimeout: parseInt(process.env.CONTAINER_IDLE_TIMEOUT) || 5 * 60 * 1000, // 5 minutes
    
    // Time in ms before a paused container is stopped
    pauseTimeout: parseInt(process.env.CONTAINER_PAUSE_TIMEOUT) || 30 * 60 * 1000, // 30 minutes
    
    // Time in ms before a stopped container is removed
    stopTimeout: parseInt(process.env.CONTAINER_STOP_TIMEOUT) || 24 * 60 * 60 * 1000, // 24 hours
    
    // Interval for health checks (ms)
    healthCheckInterval: parseInt(process.env.HEALTH_CHECK_INTERVAL) || 60 * 1000, // 1 minute
    
    // Interval for pool monitoring (ms)
    poolMonitorInterval: parseInt(process.env.POOL_MONITOR_INTERVAL) || 60 * 1000, // 1 minute
    
    // Interval for idle container checking (ms)
    idleCheckInterval: parseInt(process.env.IDLE_CHECK_INTERVAL) || 5 * 60 * 1000 // 5 minutes
  },

  // Container naming conventions
  naming: {
    // Pool container prefix: pool-{type}-{uuid}
    poolPrefix: 'pool',
    // Project container prefix: proj-{projectId}-{type}
    projectPrefix: 'proj',
    
    // Generate pool container name
    getPoolContainerName: (type, id) => `pool-${type}-${id}`,
    
    // Generate project container name
    getProjectContainerName: (projectId, type) => `proj-${projectId}-${type}`
  },

  // Resource limits
  resourceLimits: {
    // Memory limit per container (in bytes)
    memory: process.env.CONTAINER_MEMORY_LIMIT || '1024m',
    
    // CPU limit (number of cores)
    cpus: process.env.CONTAINER_CPU_LIMIT || '0.5',
    
    // Disk quota (if supported)
    diskQuota: process.env.CONTAINER_DISK_QUOTA || '2g'
  },

  // Network configuration
  network: {
    // Docker network name
    networkName: process.env.DOCKER_NETWORK || 'codex-network',
    
    // Enable inter-container communication
    enableICC: true
  },

  // Supported project types (aliases for backwards compatibility)
  supportedTypes: ['python', 'nextjs', 'nodejs'],
  
  // Type aliases for mapping old types to new container types
  typeAliases: {
    'flask': 'python',
    'fastapi': 'python',
    'django': 'python',
    'react': 'nextjs',
    'vue': 'nodejs',
    'express': 'nodejs',
    'nest': 'nodejs'
  },

  /**
   * Get the container type for a project type
   * @param {string} projectType - The project type (e.g., 'flask', 'react')
   * @returns {string} The container type (e.g., 'python', 'nextjs')
   */
  getContainerType(projectType) {
    const lowerType = projectType.toLowerCase();
    if (this.supportedTypes.includes(lowerType)) {
      return lowerType;
    }
    return this.typeAliases[lowerType] || 'nodejs'; // Default to nodejs
  },

  /**
   * Get the Docker image for a project type
   * @param {string} projectType - The project type
   * @returns {string} The Docker image name
   */
  getImage(projectType) {
    const containerType = this.getContainerType(projectType);
    return this.images[containerType];
  },

  /**
   * Get container configuration for a project type
   * @param {string} projectType - The project type
   * @returns {Object} The container configuration
   */
  getConfig(projectType) {
    const containerType = this.getContainerType(projectType);
    return this.containerConfig[containerType];
  },

  /**
   * Validate if a project type is supported
   * @param {string} projectType - The project type
   * @returns {boolean} True if supported
   */
  isSupported(projectType) {
    const lowerType = projectType.toLowerCase();
    return this.supportedTypes.includes(lowerType) || 
           Object.keys(this.typeAliases).includes(lowerType);
  }
};

module.exports = containerConfig;
