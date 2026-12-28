import { MongoClient, type Db } from 'mongodb';
import { env } from './env';
import { dbLogger as log } from '../utils/logger';
import { errorMessage } from '../utils/errors';

let db: Db | null = null;
let client: MongoClient | null = null;

export async function connectDB(retries = 3): Promise<Db> {
  const uri = env.MONGODB_URI;
  const dbName = env.MONGODB_DB_NAME;

  log.info(`Connecting to: ${uri.replace(/:([^@/]+)@/, ':****@')}`);
  log.info(`Database name: ${dbName}`);

  for (let attempt = 1; ; attempt++) {
    try {
      log.info(`Connection attempt ${attempt}/${retries}...`);

      client = new MongoClient(uri, {
        maxPoolSize: 10,
        minPoolSize: 5,
        serverSelectionTimeoutMS: 10000,
        connectTimeoutMS: 10000,
        socketTimeoutMS: 45000,
        retryWrites: true,
        retryReads: true,
      });

      await client.connect();
      db = client.db(dbName);
      await db.command({ ping: 1 });
      log.success(`Connected to MongoDB database: ${dbName}`);
      return db;
    } catch (error) {
      const message = errorMessage(error);
      log.error(`Attempt ${attempt} failed: ${message}`);

      if (message.includes('ENOTFOUND') || message.includes('getaddrinfo')) {
        log.error('DNS resolution failed. Check your internet connection.');
      } else if (message.includes('auth')) {
        log.error('Authentication failed. Check username/password in MONGODB_URI.');
      } else if (message.includes('timed out')) {
        log.error('Connection timed out — check the Atlas IP allowlist, firewall (port 27017) or VPN/proxy.');
      }

      await client?.close().catch(() => undefined);
      if (attempt >= retries) {
        log.error('All connection attempts failed.');
        throw error;
      }

      const waitTime = attempt * 2000;
      log.warn(`Retrying in ${waitTime / 1000}s...`);
      await new Promise((resolve) => setTimeout(resolve, waitTime));
    }
  }
}

export function getDB(): Db {
  if (!db) throw new Error('Database not initialized. Call connectDB first.');
  return db;
}

export async function closeDB(): Promise<void> {
  if (client) {
    await client.close();
    client = null;
    db = null;
    log.info('MongoDB connection closed');
  }
}
