const { getDB } = require('../config/database');
const { createLogger } = require('../utils/logger');

const log = createLogger('Models');

class Models {
  /**
   * Get the database instance
   * @returns {Db} MongoDB database instance
   */
  static getDB() {
    return getDB();
  }

  // Users collection
  static users() {
    return getDB().collection('users');
  }

  // Teams collection
  static teams() {
    return getDB().collection('teams');
  }

  // Projects collection
  static projects() {
    return getDB().collection('projects');
  }

  // File locks collection
  static fileLocks() {
    return getDB().collection('fileLocks');
  }

  // Sessions collection
  static sessions() {
    return getDB().collection('sessions');
  }

  // Container mappings collection - tracks container-to-project mappings and lifecycle
  static containerMappings() {
    return getDB().collection('containerMappings');
  }

  // Container pool collection - tracks pooled containers
  static containerPool() {
    return getDB().collection('containerPool');
  }

  // Project files collection - tracks files in projects for quick access
  static projectFiles() {
    return getDB().collection('projectFiles');
  }

  // Container events collection - tracks container lifecycle events
  static containerEvents() {
    return getDB().collection('containerEvents');
  }

  /**
   * Initialize all database indexes
   * Should be called during server startup
   */
  static async initializeIndexes() {
    const db = getDB();
    
    // Container mappings indexes
    await db.collection('containerMappings').createIndexes([
      { key: { containerId: 1 }, unique: true },
      { key: { containerName: 1 }, unique: true },
      { key: { projectId: 1 }, sparse: true },
      { key: { status: 1 } },
      { key: { type: 1, status: 1 } },
      { key: { lastActivity: 1 }, expireAfterSeconds: 86400 * 7 } // TTL: 7 days of inactivity
    ]);

    // Container pool indexes
    await db.collection('containerPool').createIndexes([
      { key: { containerId: 1 }, unique: true },
      { key: { type: 1, status: 1 } },
      { key: { status: 1 } }
    ]);

    // Project files indexes
    await db.collection('projectFiles').createIndexes([
      { key: { fileId: 1 }, unique: true },
      { key: { projectId: 1 } },
      { key: { projectId: 1, path: 1 }, unique: true },
      { key: { projectId: 1, type: 1 } },
      { key: { lockedBy: 1 }, sparse: true }
    ]);

    // Container events indexes
    await db.collection('containerEvents').createIndexes([
      { key: { eventId: 1 }, unique: true },
      { key: { containerId: 1 } },
      { key: { projectId: 1 } },
      { key: { eventType: 1 } },
      { key: { timestamp: 1 }, expireAfterSeconds: 86400 * 30 } // TTL: 30 days
    ]);

    // Projects collection indexes
    await db.collection('projects').createIndexes([
      { key: { projectId: 1 }, unique: true },
      { key: { teamId: 1 } },
      { key: { 'container.containerId': 1 }, sparse: true },
      { key: { 'container.status': 1 }, sparse: true }
    ]);

    // File locks indexes
    await db.collection('fileLocks').createIndexes([
      { key: { projectId: 1, filename: 1 }, unique: true },
      { key: { lockedBy: 1 } },
      { key: { socketId: 1 } },
      { key: { timestamp: 1 }, expireAfterSeconds: 3600 } // TTL: 1 hour stale locks
    ]);

    // Sessions indexes
    await db.collection('sessions').createIndexes([
      { key: { socketId: 1 }, unique: true },
      { key: { userId: 1 } },
      { key: { projectId: 1 } },
      { key: { lastActivity: 1 }, expireAfterSeconds: 86400 } // TTL: 24 hours
    ]);

    log.info('All database indexes initialized');
  }

  /**
   * @deprecated Use initializeIndexes() instead
   */
  static async initializeContainerIndexes() {
    return this.initializeIndexes();
  }
}

// Schema definitions (for documentation purposes)
const schemas = {
  user: {
    userId: 'String (unique)',
    email: 'String (unique)',
    username: 'String',
    passwordHash: 'String',
    createdAt: 'Date',
    lastLogin: 'Date'
  },

  team: {
    teamId: 'String (unique)',
    name: 'String',
    members: [
      {
        userId: 'String',
        role: 'String (owner|admin|member)',
        joinedAt: 'Date'
      }
    ],
    projects: ['String (projectId)'],
    createdAt: 'Date',
    lastActive: 'Date'
  },

  project: {
    projectId: 'String (unique)',
    name: 'String',
    type: 'String (python|nextjs|nodejs|flask|express|react)',
    teamId: 'String',
    createdBy: 'String (userId)',
    createdAt: 'Date',
    lastAccessed: 'Date',
    
    // Container-related fields (UPDATED)
    container: {
      containerId: 'String',
      containerName: 'String', // Format: proj-{projectId}-{type}
      imageName: 'String',
      status: 'String (running|paused|stopped|creating|error)',
      assignedAt: 'Date',
      lastUsed: 'Date',
      hostPort: 'Number', // Dynamically assigned port on host
      internalPort: 'Number', // Container's exposed port
      error: 'String | null' // Last error message if status is error
    },
    
    // Project metadata
    metadata: {
      entryCommand: 'String', // Command to start the project
      installedPackages: ['String'], // List of installed packages
      envVars: 'Object', // Environment variables
      dependencies: 'Object' // Package dependencies
    }
  },

  // NEW: Container mapping schema for tracking container lifecycle
  containerMapping: {
    containerId: 'String (unique)',
    containerName: 'String (unique)',
    type: 'String (python|nextjs|nodejs)',
    projectId: 'String | null', // null if in pool (available)
    teamId: 'String | null',
    status: 'String (idle|active|paused|recycling|error)',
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
  },

  // NEW: Container pool schema for pre-started containers
  containerPool: {
    containerId: 'String (unique)',
    containerName: 'String',
    type: 'String (python|nextjs|nodejs)',
    status: 'String (ready|starting|unhealthy)',
    hostPort: 'Number',
    internalPorts: ['Number'],
    createdAt: 'Date',
    lastHealthCheck: 'Date',
    healthCheckFailures: 'Number'
  },

  fileLock: {
    teamId: 'String',
    filename: 'String',
    projectId: 'String',
    lockedBy: 'String (userId)',
    timestamp: 'Date (TTL indexed)',
    socketId: 'String'
  },

  session: {
    socketId: 'String (unique)',
    userId: 'String',
    teamId: 'String',
    projectId: 'String',
    activeFiles: ['String'],
    connectedAt: 'Date',
    lastActivity: 'Date'
  }
};

module.exports = { Models, schemas };