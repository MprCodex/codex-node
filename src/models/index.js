const { getDB } = require('../config/database');

class Models {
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
    type: 'String (nextjs|react|vue|python|flask|express)',
    containerId: 'String',
    status: 'String (running|paused|stopped)',
    teamId: 'String',
    createdBy: 'String (userId)',
    createdAt: 'Date',
    lastAccessed: 'Date',
    port: 'Number',
    metadata: {
      dependencies: 'Object',
      entryPoint: 'String'
    }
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