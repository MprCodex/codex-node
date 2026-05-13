/**
 * Upstash Redis Client Wrapper
 * Uses REST API for serverless-compatible Redis operations
 */

const { Redis } = require('@upstash/redis');
const { createLogger } = require('../utils/logger');

const log = createLogger('Redis');
let redis = null;

/**
 * Initialize Redis client
 * @returns {Redis} Redis client instance
 */
const initRedis = () => {
  if (redis) return redis;

  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;

  if (!url || !token) {
    log.warn('Redis not configured. Set UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN');
    return null;
  }

  redis = new Redis({
    url,
    token,
  });

  log.success('Upstash Redis client initialized');
  return redis;
};

/**
 * Get Redis client instance
 * @returns {Redis|null} Redis client or null if not configured
 */
const getRedis = () => {
  if (!redis) {
    return initRedis();
  }
  return redis;
};

/**
 * Check if Redis is available
 * @returns {Promise<boolean>} True if Redis is connected
 */
const isRedisAvailable = async () => {
  try {
    const client = getRedis();
    if (!client) return false;
    
    await client.ping();
    return true;
  } catch (error) {
    log.error(`Redis health check failed: ${error.message}`);
    return false;
  }
};

// ============================================
// Key-Value Operations
// ============================================

/**
 * Set a value with optional expiration
 * @param {string} key - Key name
 * @param {any} value - Value to store (will be JSON stringified if object)
 * @param {number} [ttlSeconds] - Optional TTL in seconds
 */
const set = async (key, value, ttlSeconds = null) => {
  const client = getRedis();
  if (!client) return null;

  const stringValue = typeof value === 'object' ? JSON.stringify(value) : value;
  
  if (ttlSeconds) {
    return await client.setex(key, ttlSeconds, stringValue);
  }
  return await client.set(key, stringValue);
};

/**
 * Get a value
 * @param {string} key - Key name
 * @param {boolean} [parseJson=false] - Parse as JSON
 * @returns {Promise<any>} Value or null
 */
const get = async (key, parseJson = false) => {
  const client = getRedis();
  if (!client) return null;

  const value = await client.get(key);
  
  if (value && parseJson) {
    try {
      return JSON.parse(value);
    } catch {
      return value;
    }
  }
  return value;
};

/**
 * Delete a key
 * @param {string} key - Key name
 */
const del = async (key) => {
  const client = getRedis();
  if (!client) return null;
  
  return await client.del(key);
};

/**
 * Check if key exists
 * @param {string} key - Key name
 * @returns {Promise<boolean>}
 */
const exists = async (key) => {
  const client = getRedis();
  if (!client) return false;
  
  return (await client.exists(key)) === 1;
};

/**
 * Set expiration on a key
 * @param {string} key - Key name
 * @param {number} seconds - TTL in seconds
 */
const expire = async (key, seconds) => {
  const client = getRedis();
  if (!client) return null;
  
  return await client.expire(key, seconds);
};

// ============================================
// Hash Operations
// ============================================

/**
 * Set hash field
 * @param {string} key - Hash key
 * @param {string} field - Field name
 * @param {any} value - Field value
 */
const hset = async (key, field, value) => {
  const client = getRedis();
  if (!client) return null;

  const stringValue = typeof value === 'object' ? JSON.stringify(value) : value;
  return await client.hset(key, { [field]: stringValue });
};

/**
 * Get hash field
 * @param {string} key - Hash key
 * @param {string} field - Field name
 */
const hget = async (key, field) => {
  const client = getRedis();
  if (!client) return null;
  
  return await client.hget(key, field);
};

/**
 * Get all hash fields
 * @param {string} key - Hash key
 */
const hgetall = async (key) => {
  const client = getRedis();
  if (!client) return null;
  
  return await client.hgetall(key);
};

/**
 * Delete hash field
 * @param {string} key - Hash key
 * @param {string} field - Field name
 */
const hdel = async (key, field) => {
  const client = getRedis();
  if (!client) return null;
  
  return await client.hdel(key, field);
};

// ============================================
// Set Operations
// ============================================

/**
 * Add to set
 * @param {string} key - Set key
 * @param {string} member - Member to add
 */
const sadd = async (key, member) => {
  const client = getRedis();
  if (!client) return null;
  
  return await client.sadd(key, member);
};

/**
 * Remove from set
 * @param {string} key - Set key
 * @param {string} member - Member to remove
 */
const srem = async (key, member) => {
  const client = getRedis();
  if (!client) return null;
  
  return await client.srem(key, member);
};

/**
 * Get all set members
 * @param {string} key - Set key
 */
const smembers = async (key) => {
  const client = getRedis();
  if (!client) return [];
  
  return await client.smembers(key);
};

/**
 * Check if member exists in set
 * @param {string} key - Set key
 * @param {string} member - Member to check
 */
const sismember = async (key, member) => {
  const client = getRedis();
  if (!client) return false;
  
  return (await client.sismember(key, member)) === 1;
};

// ============================================
// Counter Operations
// ============================================

/**
 * Increment counter
 * @param {string} key - Counter key
 * @returns {Promise<number>} New value
 */
const incr = async (key) => {
  const client = getRedis();
  if (!client) return null;
  
  return await client.incr(key);
};

/**
 * Decrement counter
 * @param {string} key - Counter key
 * @returns {Promise<number>} New value
 */
const decr = async (key) => {
  const client = getRedis();
  if (!client) return null;
  
  return await client.decr(key);
};

// ============================================
// Pub/Sub Operations (Limited in REST API)
// ============================================

/**
 * Publish message to channel
 * @param {string} channel - Channel name
 * @param {any} message - Message to publish
 */
const publish = async (channel, message) => {
  const client = getRedis();
  if (!client) return null;

  const stringMessage = typeof message === 'object' ? JSON.stringify(message) : message;
  return await client.publish(channel, stringMessage);
};

// ============================================
// Distributed Lock (Simple Implementation)
// ============================================

/**
 * Acquire a distributed lock
 * @param {string} lockKey - Lock key name
 * @param {string} lockValue - Unique lock identifier (e.g., UUID)
 * @param {number} ttlSeconds - Lock expiration time
 * @returns {Promise<boolean>} True if lock acquired
 */
const acquireLock = async (lockKey, lockValue, ttlSeconds = 30) => {
  const client = getRedis();
  if (!client) {
    // AUDIT-026: fail CLOSED. The previous fail-open behavior could silently
    // permit double-spend / duplicate-action bugs the moment Redis was down.
    // If you genuinely want single-server mode without locking, use a separate
    // helper (e.g. `tryLock` or just don't call this).
    log.warn(`acquireLock(${lockKey}) — Redis unavailable, refusing to grant lock`);
    return false;
  }

  const result = await client.set(lockKey, lockValue, { nx: true, ex: ttlSeconds });
  return result === 'OK';
};

/**
 * Release a distributed lock
 * @param {string} lockKey - Lock key name
 * @param {string} lockValue - Lock identifier to verify ownership
 * @returns {Promise<boolean>} True if lock released
 */
const releaseLock = async (lockKey, lockValue) => {
  const client = getRedis();
  if (!client) return true;

  // Only delete if we own the lock
  const currentValue = await client.get(lockKey);
  if (currentValue === lockValue) {
    await client.del(lockKey);
    return true;
  }
  return false;
};

// ============================================
// Rate Limiting
// ============================================

/**
 * Check and increment rate limit
 * @param {string} key - Rate limit key (e.g., `rate:userId:endpoint`)
 * @param {number} limit - Max requests allowed
 * @param {number} windowSeconds - Time window in seconds
 * @returns {Promise<{allowed: boolean, remaining: number, resetIn: number}>}
 */
const checkRateLimit = async (key, limit, windowSeconds) => {
  const client = getRedis();
  if (!client) {
    return { allowed: true, remaining: limit, resetIn: 0 };
  }

  const current = await client.incr(key);
  
  if (current === 1) {
    await client.expire(key, windowSeconds);
  }

  const ttl = await client.ttl(key);
  
  return {
    allowed: current <= limit,
    remaining: Math.max(0, limit - current),
    resetIn: ttl > 0 ? ttl : windowSeconds
  };
};

// ============================================
// Caching Helpers
// ============================================

/**
 * Get or set cache (cache-aside pattern)
 * @param {string} key - Cache key
 * @param {Function} fetchFn - Function to fetch data if cache miss
 * @param {number} ttlSeconds - Cache TTL
 * @returns {Promise<any>} Cached or fetched data
 */
const getOrSet = async (key, fetchFn, ttlSeconds = 300) => {
  const client = getRedis();
  
  if (client) {
    const cached = await client.get(key);
    if (cached) {
      try {
        return JSON.parse(cached);
      } catch {
        return cached;
      }
    }
  }

  // Cache miss - fetch data
  const data = await fetchFn();
  
  if (client && data) {
    const stringValue = typeof data === 'object' ? JSON.stringify(data) : data;
    await client.setex(key, ttlSeconds, stringValue);
  }

  return data;
};

/**
 * Invalidate cache by pattern (delete multiple keys)
 * @param {string} pattern - Key pattern (e.g., 'project:123:*')
 */
const invalidatePattern = async (pattern) => {
  const client = getRedis();
  if (!client) return;

  // Note: Upstash REST doesn't support SCAN/KEYS well for patterns
  // For production, maintain a set of keys to invalidate
  log.warn('Pattern invalidation not fully supported in Upstash REST API');
};

// ============================================
// Session/Socket Tracking (for multi-server)
// ============================================

/**
 * Register user socket connection
 * @param {string} userId - User ID
 * @param {string} socketId - Socket ID
 * @param {string} serverId - Server instance ID
 */
const registerSocket = async (userId, socketId, serverId) => {
  const client = getRedis();
  if (!client) return;

  await client.hset(`socket:user:${userId}`, socketId, serverId);
  await client.hset('socket:mapping', socketId, JSON.stringify({ userId, serverId }));
  await client.expire(`socket:user:${userId}`, 86400); // 24h TTL
};

/**
 * Unregister user socket connection
 * @param {string} userId - User ID
 * @param {string} socketId - Socket ID
 */
const unregisterSocket = async (userId, socketId) => {
  const client = getRedis();
  if (!client) return;

  await client.hdel(`socket:user:${userId}`, socketId);
  await client.hdel('socket:mapping', socketId);
};

/**
 * Get server for a socket
 * @param {string} socketId - Socket ID
 * @returns {Promise<{userId: string, serverId: string}|null>}
 */
const getSocketServer = async (socketId) => {
  const client = getRedis();
  if (!client) return null;

  const data = await client.hget('socket:mapping', socketId);
  return data ? JSON.parse(data) : null;
};

module.exports = {
  initRedis,
  getRedis,
  isRedisAvailable,
  
  // Key-Value
  set,
  get,
  del,
  exists,
  expire,
  
  // Hash
  hset,
  hget,
  hgetall,
  hdel,
  
  // Set
  sadd,
  srem,
  smembers,
  sismember,
  
  // Counter
  incr,
  decr,
  
  // Pub/Sub
  publish,
  
  // Locks
  acquireLock,
  releaseLock,
  
  // Rate Limiting
  checkRateLimit,
  
  // Caching
  getOrSet,
  invalidatePattern,
  
  // Socket Tracking
  registerSocket,
  unregisterSocket,
  getSocketServer,
};
