/**
 * Container Configuration
 * Defines pool sizes, image names, and container settings for each supported framework
 */

export const CONTAINER_TYPES = [
  'python', 'nextjs', 'nodejs',
  'c', 'cpp', 'csharp', 'java',
  'react', 'angular', 'go', 'ruby',
  'php', 'htmlcss', 'kotlin', 'django'
] as const;

/** A framework/language that has its own Docker image. */
export type ContainerType = (typeof CONTAINER_TYPES)[number];

export interface ContainerHealthCheck {
  endpoint: string;
  ports: number[];
}

export interface FrameworkContainerConfig {
  exposedPorts: number[];
  workDir: string;
  shell: string;
  defaultCommand: string;
  healthCheck: ContainerHealthCheck | null;
  environment: Record<string, string>;
}

export interface PortAllocationConfig {
  startPort: number;
  endPort: number;
  /** Ports to skip */
  reservedPorts: number[];
}

export interface ContainerLifecycleConfig {
  idleTimeout: number;
  pauseTimeout: number;
  stopTimeout: number;
  healthCheckInterval: number;
  poolMonitorInterval: number;
  idleCheckInterval: number;
}

export interface ContainerNamingConfig {
  poolPrefix: string;
  projectPrefix: string;
  getPoolContainerName: (type: string, id: string) => string;
  getProjectContainerName: (projectId: string, type: string) => string;
}

export interface ContainerResourceLimits {
  memory: string;
  cpus: string;
  diskQuota: string;
}

export interface ContainerNetworkConfig {
  networkName: string;
  enableICC: boolean;
}

export interface ContainerConfig {
  poolSize: Record<ContainerType, number>;
  images: Record<ContainerType, string>;
  containerConfig: Record<ContainerType, FrameworkContainerConfig>;
  portAllocation: PortAllocationConfig;
  lifecycle: ContainerLifecycleConfig;
  naming: ContainerNamingConfig;
  resourceLimits: ContainerResourceLimits;
  network: ContainerNetworkConfig;
  supportedTypes: ContainerType[];
  typeAliases: Record<string, ContainerType>;
  getContainerType(projectType: string): ContainerType;
  getImage(projectType: string): string;
  getConfig(projectType: string): FrameworkContainerConfig;
  isSupported(projectType: string): boolean;
}

const isContainerType = (value: string): value is ContainerType =>
  (CONTAINER_TYPES as readonly string[]).includes(value);

const containerConfig: ContainerConfig = {
  // Container pool sizes for each framework type
  poolSize: {
    python: parseInt(process.env.POOL_SIZE_PYTHON ?? '') || 3,
    nextjs: parseInt(process.env.POOL_SIZE_NEXTJS ?? '') || 3,
    nodejs: parseInt(process.env.POOL_SIZE_NODEJS ?? '') || 3,
    c: parseInt(process.env.POOL_SIZE_C ?? '') || 2,
    cpp: parseInt(process.env.POOL_SIZE_CPP ?? '') || 2,
    csharp: parseInt(process.env.POOL_SIZE_CSHARP ?? '') || 2,
    java: parseInt(process.env.POOL_SIZE_JAVA ?? '') || 2,
    react: parseInt(process.env.POOL_SIZE_REACT ?? '') || 2,
    angular: parseInt(process.env.POOL_SIZE_ANGULAR ?? '') || 2,
    go: parseInt(process.env.POOL_SIZE_GO ?? '') || 2,
    ruby: parseInt(process.env.POOL_SIZE_RUBY ?? '') || 2,
    php: parseInt(process.env.POOL_SIZE_PHP ?? '') || 2,
    htmlcss: parseInt(process.env.POOL_SIZE_HTMLCSS ?? '') || 2,
    kotlin: parseInt(process.env.POOL_SIZE_KOTLIN ?? '') || 2,
    django: parseInt(process.env.POOL_SIZE_DJANGO ?? '') || 2
  },

  // Docker image names for each framework
  images: {
    python: process.env.IMAGE_PYTHON || 'codex-python:latest',
    nextjs: process.env.IMAGE_NEXTJS || 'codex-nextjs:latest',
    nodejs: process.env.IMAGE_NODEJS || 'codex-nodejs:latest',
    c: process.env.IMAGE_C || 'codex-c:latest',
    cpp: process.env.IMAGE_CPP || 'codex-cpp:latest',
    csharp: process.env.IMAGE_CSHARP || 'codex-csharp:latest',
    java: process.env.IMAGE_JAVA || 'codex-java:latest',
    react: process.env.IMAGE_REACT || 'codex-react:latest',
    angular: process.env.IMAGE_ANGULAR || 'codex-angular:latest',
    go: process.env.IMAGE_GO || 'codex-go:latest',
    ruby: process.env.IMAGE_RUBY || 'codex-ruby:latest',
    php: process.env.IMAGE_PHP || 'codex-php:latest',
    htmlcss: process.env.IMAGE_HTMLCSS || 'codex-htmlcss:latest',
    kotlin: process.env.IMAGE_KOTLIN || 'codex-kotlin:latest',
    django: process.env.IMAGE_DJANGO || 'codex-django:latest'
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
    },
    c: {
      exposedPorts: [],
      workDir: '/workspace',
      shell: '/bin/bash',
      defaultCommand: 'bash',
      healthCheck: null,
      environment: {}
    },
    cpp: {
      exposedPorts: [],
      workDir: '/workspace',
      shell: '/bin/bash',
      defaultCommand: 'bash',
      healthCheck: null,
      environment: {}
    },
    csharp: {
      exposedPorts: [5000, 5001],
      workDir: '/workspace',
      shell: '/bin/bash',
      defaultCommand: 'bash',
      healthCheck: {
        endpoint: '/health',
        ports: [5000]
      },
      environment: {
        DOTNET_CLI_TELEMETRY_OPTOUT: '1'
      }
    },
    java: {
      exposedPorts: [8080, 8443],
      workDir: '/workspace',
      shell: '/bin/bash',
      defaultCommand: 'bash',
      healthCheck: {
        endpoint: '/health',
        ports: [8080]
      },
      environment: {}
    },
    react: {
      exposedPorts: [3000, 5173],
      workDir: '/workspace',
      shell: '/bin/bash',
      defaultCommand: 'bash',
      healthCheck: {
        endpoint: '/',
        ports: [3000, 5173]
      },
      environment: {
        NODE_ENV: 'development'
      }
    },
    angular: {
      exposedPorts: [4200],
      workDir: '/workspace',
      shell: '/bin/bash',
      defaultCommand: 'bash',
      healthCheck: {
        endpoint: '/',
        ports: [4200]
      },
      environment: {
        NODE_ENV: 'development',
        NG_CLI_ANALYTICS: 'false'
      }
    },
    go: {
      exposedPorts: [8080],
      workDir: '/workspace',
      shell: '/bin/bash',
      defaultCommand: 'bash',
      healthCheck: {
        endpoint: '/health',
        ports: [8080]
      },
      environment: {
        GO111MODULE: 'on'
      }
    },
    ruby: {
      exposedPorts: [3000, 4567],
      workDir: '/workspace',
      shell: '/bin/bash',
      defaultCommand: 'bash',
      healthCheck: {
        endpoint: '/',
        ports: [3000]
      },
      environment: {}
    },
    php: {
      exposedPorts: [8000, 9000],
      workDir: '/workspace',
      shell: '/bin/bash',
      defaultCommand: 'bash',
      healthCheck: {
        endpoint: '/',
        ports: [8000]
      },
      environment: {}
    },
    htmlcss: {
      exposedPorts: [3000, 8080],
      workDir: '/workspace',
      shell: '/bin/bash',
      defaultCommand: 'bash',
      healthCheck: {
        endpoint: '/',
        ports: [3000, 8080]
      },
      environment: {}
    },
    kotlin: {
      exposedPorts: [8080],
      workDir: '/workspace',
      shell: '/bin/bash',
      defaultCommand: 'bash',
      healthCheck: {
        endpoint: '/health',
        ports: [8080]
      },
      environment: {}
    },
    django: {
      exposedPorts: [8000],
      workDir: '/workspace',
      shell: '/bin/bash',
      defaultCommand: 'bash',
      healthCheck: {
        endpoint: '/health',
        ports: [8000]
      },
      environment: {
        PYTHONUNBUFFERED: '1',
        PYTHONDONTWRITEBYTECODE: '1'
      }
    }
  },

  // Port allocation settings
  portAllocation: {
    startPort: parseInt(process.env.CONTAINER_PORT_START ?? '') || 10000,
    endPort: parseInt(process.env.CONTAINER_PORT_END ?? '') || 20000,
    reservedPorts: [10000] // Ports to skip
  },

  // Container lifecycle settings
  lifecycle: {
    // Time in ms before an idle container is paused
    idleTimeout: parseInt(process.env.CONTAINER_IDLE_TIMEOUT ?? '') || 5 * 60 * 1000, // 5 minutes
    
    // Time in ms before a paused container is stopped
    pauseTimeout: parseInt(process.env.CONTAINER_PAUSE_TIMEOUT ?? '') || 30 * 60 * 1000, // 30 minutes
    
    // Time in ms before a stopped container is removed
    stopTimeout: parseInt(process.env.CONTAINER_STOP_TIMEOUT ?? '') || 24 * 60 * 60 * 1000, // 24 hours
    
    // Interval for health checks (ms)
    healthCheckInterval: parseInt(process.env.HEALTH_CHECK_INTERVAL ?? '') || 60 * 1000, // 1 minute
    
    // Interval for pool monitoring (ms)
    poolMonitorInterval: parseInt(process.env.POOL_MONITOR_INTERVAL ?? '') || 60 * 1000, // 1 minute
    
    // Interval for idle container checking (ms)
    idleCheckInterval: parseInt(process.env.IDLE_CHECK_INTERVAL ?? '') || 5 * 60 * 1000 // 5 minutes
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
    memory: process.env.CONTAINER_MEMORY_LIMIT || '3g',
    
    // CPU limit (number of cores)
    cpus: process.env.CONTAINER_CPU_LIMIT || '1',
    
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

  // Supported project types
  supportedTypes: [...CONTAINER_TYPES],
  
  // Type aliases for mapping project types to container types
  typeAliases: {
    'flask': 'python',
    'fastapi': 'python',
    'c++': 'cpp',
    'cplusplus': 'cpp',
    'c#': 'csharp',
    'dotnet': 'csharp',
    '.net': 'csharp',
    'golang': 'go',
    'html': 'htmlcss',
    'css': 'htmlcss',
    'static': 'htmlcss',
    'vue': 'nodejs',
    'express': 'nodejs',
    'nest': 'nodejs',
    'rails': 'ruby',
    'laravel': 'php',
    'symfony': 'php',
    'spring': 'java',
    'springboot': 'java'
  },

  /**
   * Get the container type for a project type
   */
  getContainerType(projectType) {
    const lowerType = projectType.toLowerCase();
    if (isContainerType(lowerType)) {
      return lowerType;
    }
    return this.typeAliases[lowerType] || 'nodejs'; // Default to nodejs
  },

  /**
   * Get the Docker image for a project type
   */
  getImage(projectType) {
    const containerType = this.getContainerType(projectType);
    return this.images[containerType];
  },

  /**
   * Get container configuration for a project type
   */
  getConfig(projectType) {
    const containerType = this.getContainerType(projectType);
    return this.containerConfig[containerType];
  },

  /**
   * Validate if a project type is supported
   */
  isSupported(projectType) {
    const lowerType = projectType.toLowerCase();
    return isContainerType(lowerType) ||
           Object.keys(this.typeAliases).includes(lowerType);
  }
};

export default containerConfig;
