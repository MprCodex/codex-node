const { MongoClient } = require('mongodb');
const { dbLogger: log } = require('../utils/logger');

let db = null;
let client = null;

const connectDB = async (retries = 3) => {
  const uri = process.env.MONGODB_URI || 'mongodb://localhost:27017';
  const dbName = process.env.MONGODB_DB_NAME || 'collaborative-coding';

  // Mask password in logs
  const maskedUri = uri.replace(/:([^@]+)@/, ':****@');
  log.info(`Connecting to: ${maskedUri}`);
  log.info(`Database name: ${dbName}`);

  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      log.info(`Connection attempt ${attempt}/${retries}...`);
      
      client = new MongoClient(uri, {
        maxPoolSize: 10,
        minPoolSize: 5,
        serverSelectionTimeoutMS: 10000,  // Increased to 10s
        connectTimeoutMS: 10000,
        socketTimeoutMS: 45000,
        retryWrites: true,
        retryReads: true,
      });

      await client.connect();
      db = client.db(dbName);

      // Test the connection with a ping
      await db.command({ ping: 1 });
      log.success(`Connected to MongoDB database: ${dbName}`);

      // Create indexes
      await createIndexes();

      return db;
    } catch (error) {
      log.error(`Attempt ${attempt} failed: ${error.message}`);
      
      if (error.message.includes('ENOTFOUND') || error.message.includes('getaddrinfo')) {
        log.error('DNS resolution failed. Check your internet connection.');
      } else if (error.message.includes('authentication') || error.message.includes('auth')) {
        log.error('Authentication failed. Check username/password in MONGODB_URI.');
      } else if (error.message.includes('timed out')) {
        log.error('Connection timed out. Possible causes:');
        log.error('  - Your IP is not whitelisted in MongoDB Atlas');
        log.error('  - Firewall blocking outbound connections to port 27017');
        log.error('  - VPN/proxy interfering with connection');
      }

      if (attempt === retries) {
        log.error('All connection attempts failed.');
        throw error;
      }
      
      // Wait before retrying (exponential backoff)
      const waitTime = attempt * 2000;
      log.warn(`Retrying in ${waitTime / 1000}s...`);
      await new Promise(resolve => setTimeout(resolve, waitTime));
    }
  }
};

const createIndexes = async () => {
  try {
    // Teams collection indexes
    await db.collection('teams').createIndex({ teamId: 1 }, { unique: true });
    await db.collection('teams').createIndex({ 'members.userId': 1 });

    // Projects collection indexes
    await db.collection('projects').createIndex({ projectId: 1 }, { unique: true });
    await db.collection('projects').createIndex({ teamId: 1 });
    await db.collection('projects').createIndex({ containerId: 1 });

    // File locks collection indexes
    await db.collection('fileLocks').createIndex(
      { teamId: 1, filename: 1 },
      { unique: true }
    );
    await db.collection('fileLocks').createIndex(
      { timestamp: 1 },
      { expireAfterSeconds: parseInt(process.env.FILE_LOCK_TTL_SECONDS) || 3600 }
    );

    // Sessions collection indexes
    await db.collection('sessions').createIndex({ socketId: 1 }, { unique: true });
    await db.collection('sessions').createIndex({ teamId: 1, projectId: 1 });
    await db.collection('sessions').createIndex(
      { lastActivity: 1 },
      { expireAfterSeconds: 86400 } // 24 hours
    );

    // Users collection indexes
    await db.collection('users').createIndex({ userId: 1 }, { unique: true });
    await db.collection('users').createIndex({ email: 1 }, { unique: true });

    log.success('Database indexes created successfully');
  } catch (error) {
    log.error('Error creating indexes:', error);
  }
};

const getDB = () => {
  if (!db) {
    throw new Error('Database not initialized. Call connectDB first.');
  }
  return db;
};

const closeDB = async () => {
  if (client) {
    await client.close();
    log.info('MongoDB connection closed');
  }
};

module.exports = {
  connectDB,
  getDB,
  closeDB
};