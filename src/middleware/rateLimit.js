/**
 * Tiny in-memory rate limiter.
 *
 * Single-process — fine for the current single-instance deployment. If the
 * service ever runs as a cluster or behind multiple replicas, swap the Map
 * for the existing Redis-backed `checkRateLimit` helper in config/redis.js.
 *
 * Returns 429 with a Retry-After header when the limit is exceeded.
 *
 * Audit reference: AUDIT-018.
 */

const { createLogger } = require('../utils/logger');
const log = createLogger('RateLimit');

/**
 * @param {object}  opts
 * @param {number}  opts.windowMs  Sliding window length in milliseconds.
 * @param {number}  opts.max       Max requests per key per window.
 * @param {(req)=>string} [opts.keyFn] Bucket key (defaults to req.ip).
 * @param {string}  [opts.label]   Used in log lines.
 */
function rateLimit({ windowMs, max, keyFn, label = 'rate' }) {
  const buckets = new Map(); // key -> { count, resetAt }
  const getKey = keyFn || ((req) => req.ip || 'unknown');

  // Periodic eviction so the Map doesn't grow unboundedly.
  setInterval(() => {
    const now = Date.now();
    for (const [k, v] of buckets) if (v.resetAt <= now) buckets.delete(k);
  }, windowMs).unref();

  return (req, res, next) => {
    const now = Date.now();
    const key = getKey(req);
    const entry = buckets.get(key);

    if (!entry || entry.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }

    if (entry.count >= max) {
      const retryAfter = Math.ceil((entry.resetAt - now) / 1000);
      res.set('Retry-After', String(retryAfter));
      log.warn(`${label} limit exceeded for ${key} (${entry.count}/${max})`);
      return res.status(429).json({
        error: 'Too many requests',
        retryAfter
      });
    }

    entry.count += 1;
    next();
  };
}

module.exports = { rateLimit };
