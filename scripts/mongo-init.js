/**
 * MongoDB Initialization Script
 * Run during first startup to create database and indexes
 */

// Create application database
db = db.getSiblingDB('codex');

// Create application user
db.createUser({
  user: 'codex_app',
  pwd: 'codex_app_password',
  roles: [
    { role: 'readWrite', db: 'codex' }
  ]
});

// Create collections with validation
db.createCollection('users', {
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['email', 'password', 'name'],
      properties: {
        email: {
          bsonType: 'string',
          description: 'must be a string and is required'
        },
        password: {
          bsonType: 'string',
          description: 'must be a string and is required'
        },
        name: {
          bsonType: 'string',
          description: 'must be a string and is required'
        }
      }
    }
  }
});

db.createCollection('projects');
db.createCollection('teams');
db.createCollection('files');
db.createCollection('containerMappings');
db.createCollection('containerPool');

// Create indexes for users collection
db.users.createIndex({ email: 1 }, { unique: true });
db.users.createIndex({ createdAt: 1 });

// Create indexes for projects collection
db.projects.createIndex({ owner: 1 });
db.projects.createIndex({ team: 1 });
db.projects.createIndex({ name: 'text', description: 'text' });
db.projects.createIndex({ createdAt: -1 });

// Create indexes for teams collection
db.teams.createIndex({ owner: 1 });
db.teams.createIndex({ members: 1 });
db.teams.createIndex({ inviteCode: 1 }, { unique: true, sparse: true });

// Create indexes for files collection
db.files.createIndex({ project: 1 });
db.files.createIndex({ project: 1, path: 1 }, { unique: true });
db.files.createIndex({ updatedAt: -1 });

// Create indexes for container mappings
db.containerMappings.createIndex({ projectId: 1 }, { unique: true });
db.containerMappings.createIndex({ containerId: 1 }, { unique: true });
db.containerMappings.createIndex({ status: 1 });
db.containerMappings.createIndex({ lastActivity: 1 });
db.containerMappings.createIndex({ containerType: 1 });

// Create indexes for container pool
db.containerPool.createIndex({ type: 1, status: 1 });
db.containerPool.createIndex({ containerId: 1 }, { unique: true });
db.containerPool.createIndex({ createdAt: 1 });

// Create TTL index for expired sessions (if using sessions)
db.createCollection('sessions');
db.sessions.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });

print('MongoDB initialization complete!');
print('Collections created: users, projects, teams, files, containerMappings, containerPool, sessions');
print('Indexes created successfully');
