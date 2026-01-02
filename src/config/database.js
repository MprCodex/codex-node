const { MongoClient } = require('mongodb');

let db = null;
let client = null;

const connectDB = async () => {
  try {
    const uri = process.env.MONGODB_URI || 'mongodb://localhost:27017';
    const dbName = process.env.MONGODB_DB_NAME || 'collaborative-coding';

    client = new MongoClient(uri, {
      maxPoolSize: 10,
      minPoolSize: 5,
      serverSelectionTimeoutMS: 5000,
    });

    await client.connect();
    db = client.db(dbName);

    // Create indexes
    await createIndexes();

    console.log(`Connected to MongoDB database: ${dbName}`);
    return db;
  } catch (error) {
    console.error('MongoDB connection error:', error);
    throw error;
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

    console.log('Database indexes created successfully');
  } catch (error) {
    console.error('Error creating indexes:', error);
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
    console.log('MongoDB connection closed');
  }
};

module.exports = {
  connectDB,
  getDB,
  closeDB
};