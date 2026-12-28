/**
 * Upstash Redis Client Wrapper
 * Uses REST API for serverless-compatible Redis operations
 */

import { Redis } from '@upstash/redis';
import { createLogger } from '../utils/logger';
import { errorMessage } from '../utils/errors';

const log = createLogger('Redis');
let redis: Redis | null = null;

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetIn: number;
}

export interface SocketServerInfo {
  userId: string;
  serverId: string;
}

/** Objects are JSON-stringified, everything else is stored as-is. */
const serialize = (value: unknown): unknown => (typeof value === 'object' ? JSON.stringify(value) : value);

/**
 * Same semantics as the original `JSON.parse(value)` on an untyped value:
 * non-strings are coerced to string first, parse failures return the raw value.
 */
const parseOrRaw = (value: unknown): unknown => {
  try {
    return JSON.parse(String(value));
  } catch {
    return value;
  }
};

/** Initialize Redis client (null when not configured). */
export const initRedis = (): Redis | null => {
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

/** Get Redis client instance, or null if not configured. */
export const getRedis = (): Redis | null => {
  if (!redis) {
    return initRedis();
  }
  return redis;
};

/** Check if Redis is available. */
export const isRedisAvailable = async (): Promise<boolean> => {
  try {
    const client = getRedis();
    if (!client) return false;

    await client.ping();
    return true;
  } catch (error) {
    log.error(`Redis health check failed: ${errorMessage(error)}`);
    return false;
  }
};

// ============================================
// Key-Value Operations
// ============================================

/** Set a value (JSON stringified if object) with optional TTL in seconds. */
export const set = async (key: string, value: unknown, ttlSeconds: number | null = null): Promise<unknown> => {
  const client = getRedis();
  if (!client) return null;

  const stringValue = serialize(value);

  if (ttlSeconds) {
    return await client.setex(key, ttlSeconds, stringValue);
  }
  return await client.set(key, stringValue);
};

/** Get a value; with `parseJson` it is JSON-parsed (raw value on parse failure). */
export const get = async <T = unknown>(key: string, parseJson = false): Promise<T | null> => {
  const client = getRedis();
  if (!client) return null;

  const value = await client.get<unknown>(key);

  if (value && parseJson) {
    return parseOrRaw(value) as T;
  }
  return value as T | null;
};

/** Delete a key. */
export const del = async (key: string): Promise<number | null> => {
  const client = getRedis();
  if (!client) return null;

  return await client.del(key);
};

/** Check if key exists. */
export const exists = async (key: string): Promise<boolean> => {
  const client = getRedis();
  if (!client) return false;

  return (await client.exists(key)) === 1;
};

/** Set expiration (seconds) on a key. */
export const expire = async (key: string, seconds: number): Promise<0 | 1 | null> => {
  const client = getRedis();
  if (!client) return null;

  return await client.expire(key, seconds);
};

// ============================================
// Hash Operations
// ============================================

/** Set hash field. */
export const hset = async (key: string, field: string, value: unknown): Promise<number | null> => {
  const client = getRedis();
  if (!client) return null;

  const stringValue = serialize(value);
  return await client.hset(key, { [field]: stringValue });
};

/** Get hash field. */
export const hget = async <T = unknown>(key: string, field: string): Promise<T | null> => {
  const client = getRedis();
  if (!client) return null;

  return await client.hget<T>(key, field);
};

/** Get all hash fields. */
export const hgetall = async <T extends Record<string, unknown> = Record<string, unknown>>(
  key: string,
): Promise<T | null> => {
  const client = getRedis();
  if (!client) return null;

  return await client.hgetall<T>(key);
};

/** Delete hash field. */
export const hdel = async (key: string, field: string): Promise<0 | 1 | null> => {
  const client = getRedis();
  if (!client) return null;

  return await client.hdel(key, field);
};

// ============================================
// Set Operations
// ============================================

/** Add to set. */
export const sadd = async (key: string, member: string): Promise<number | null> => {
  const client = getRedis();
  if (!client) return null;

  return await client.sadd(key, member);
};

/** Remove from set. */
export const srem = async (key: string, member: string): Promise<number | null> => {
  const client = getRedis();
  if (!client) return null;

  return await client.srem(key, member);
};

/** Get all set members. */
export const smembers = async (key: string): Promise<string[]> => {
  const client = getRedis();
  if (!client) return [];

  return await client.smembers<string[]>(key);
};

/** Check if member exists in set. */
export const sismember = async (key: string, member: string): Promise<boolean> => {
  const client = getRedis();
  if (!client) return false;

  return (await client.sismember(key, member)) === 1;
};

// ============================================
// Counter Operations
// ============================================

/** Increment counter; resolves to the new value. */
export const incr = async (key: string): Promise<number | null> => {
  const client = getRedis();
  if (!client) return null;

  return await client.incr(key);
};

/** Decrement counter; resolves to the new value. */
export const decr = async (key: string): Promise<number | null> => {
  const client = getRedis();
  if (!client) return null;

  return await client.decr(key);
};

// ============================================
// Pub/Sub Operations (Limited in REST API)
// ============================================

/** Publish message to channel. */
export const publish = async (channel: string, message: unknown): Promise<number | null> => {
  const client = getRedis();
  if (!client) return null;

  const stringMessage = serialize(message);
  return await client.publish(channel, stringMessage);
};

// ============================================
// Distributed Lock (Simple Implementation)
// ============================================

/**
 * Acquire a distributed lock.
 * `lockValue` is a unique lock identifier (e.g., UUID); resolves true if acquired.
 */
export const acquireLock = async (lockKey: string, lockValue: string, ttlSeconds = 30): Promise<boolean> => {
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

/** Release a distributed lock; `lockValue` verifies ownership. */
export const releaseLock = async (lockKey: string, lockValue: string): Promise<boolean> => {
  const client = getRedis();
  if (!client) return true;

  // Only delete if we own the lock
  const currentValue = await client.get<unknown>(lockKey);
  // String(): Upstash auto-deserializes JSON-looking values (e.g. a numeric
  // lockValue comes back as a number), which would never === the string.
  if (currentValue !== null && String(currentValue) === lockValue) {
    await client.del(lockKey);
    return true;
  }
  return false;
};

// ============================================
// Rate Limiting
// ============================================

/**
 * Check and increment rate limit.
 * `key` e.g. `rate:userId:endpoint`; `limit` max requests per `windowSeconds`.
 */
export const checkRateLimit = async (key: string, limit: number, windowSeconds: number): Promise<RateLimitResult> => {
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
    resetIn: ttl > 0 ? ttl : windowSeconds,
  };
};

// ============================================
// Caching Helpers
// ============================================

/** Get or set cache (cache-aside pattern); `fetchFn` runs on a cache miss. */
export const getOrSet = async <T>(key: string, fetchFn: () => Promise<T> | T, ttlSeconds = 300): Promise<T> => {
  const client = getRedis();

  if (client) {
    const cached = await client.get<unknown>(key);
    if (cached) {
      return parseOrRaw(cached) as T;
    }
  }

  // Cache miss - fetch data
  const data = await fetchFn();

  if (client && data) {
    await client.setex(key, ttlSeconds, serialize(data));
  }

  return data;
};

/** Invalidate cache by pattern (e.g., 'project:123:*') — not supported, warns only. */
export const invalidatePattern = async (_pattern: string): Promise<void> => {
  const client = getRedis();
  if (!client) return;

  // Note: Upstash REST doesn't support SCAN/KEYS well for patterns
  // For production, maintain a set of keys to invalidate
  log.warn('Pattern invalidation not fully supported in Upstash REST API');
};

// ============================================
// Session/Socket Tracking (for multi-server)
// ============================================

/** Register user socket connection (`serverId` = server instance ID). */
export const registerSocket = async (userId: string, socketId: string, serverId: string): Promise<void> => {
  const client = getRedis();
  if (!client) return;

  // The JS original called hset(key, field, value) positionally, but
  // @upstash/redis only takes (key, { field: value }) — the old call stored the
  // socketId's characters as fields and dropped the value. Object form is what
  // was intended (and what unregisterSocket/getSocketServer read back).
  await client.hset(`socket:user:${userId}`, { [socketId]: serverId });
  await client.hset('socket:mapping', { [socketId]: JSON.stringify({ userId, serverId }) });
  await client.expire(`socket:user:${userId}`, 86400); // 24h TTL
};

/** Unregister user socket connection. */
export const unregisterSocket = async (userId: string, socketId: string): Promise<void> => {
  const client = getRedis();
  if (!client) return;

  await client.hdel(`socket:user:${userId}`, socketId);
  await client.hdel('socket:mapping', socketId);
};

/** Get server for a socket. */
export const getSocketServer = async (socketId: string): Promise<SocketServerInfo | null> => {
  const client = getRedis();
  if (!client) return null;

  const data = await client.hget<unknown>('socket:mapping', socketId);
  if (!data) return null;
  // @upstash/redis auto-deserializes JSON, so the stored string normally
  // arrives as an object already; JSON.parse on that would throw.
  return (typeof data === 'string' ? JSON.parse(data) : data) as SocketServerInfo;
};
