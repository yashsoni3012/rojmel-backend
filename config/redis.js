const Redis = require('ioredis');

const REDIS_URL = process.env.REDIS_URL || 'redis://127.0.0.1:6379';
const EMAIL_CACHE_PREFIX = 'auth:email_exists:';
const DEFAULT_TTL_SECONDS = 300;

// In-memory TTL fallback when Redis server is not running
const memoryEmailCache = new Map();

let redisClient = null;
let redisReady = false;
let connectAttempted = false;

const initRedis = () => {
  if (redisClient) return redisClient;

  redisClient = new Redis(REDIS_URL, {
    lazyConnect: true,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    connectTimeout: 1500,
    retryStrategy: () => null,
  });

  redisClient.on('ready', () => {
    redisReady = true;
    console.log('✅ Redis connected for instant email availability checks');
  });

  redisClient.on('close', () => {
    redisReady = false;
  });

  redisClient.on('error', () => {
    redisReady = false;
  });

  return redisClient;
};

const ensureRedisConnected = async () => {
  const client = initRedis();
  if (redisReady) return true;
  if (connectAttempted) return false;

  connectAttempted = true;
  try {
    await client.connect();
    redisReady = client.status === 'ready';
    return redisReady;
  } catch {
    redisReady = false;
    return false;
  }
};

const normalizeEmailKey = (email) =>
  `${EMAIL_CACHE_PREFIX}${String(email || '').trim().toLowerCase()}`;

/**
 * Check cached email existence in Redis (or memory fallback).
 * Returns { hit: boolean, exists: boolean, source: 'redis' | 'memory' | 'none' }
 */
const getCachedEmailExists = async (email) => {
  const normalized = String(email || '').trim().toLowerCase();
  if (!normalized) return { hit: false, exists: false, source: 'none' };

  const key = normalizeEmailKey(normalized);

  if (await ensureRedisConnected()) {
    try {
      const val = await redisClient.get(key);
      if (val === '1' || val === '0') {
        return { hit: true, exists: val === '1', source: 'redis' };
      }
    } catch {
      redisReady = false;
    }
  }

  const memEntry = memoryEmailCache.get(key);
  if (memEntry && memEntry.expiresAt > Date.now()) {
    return { hit: true, exists: memEntry.exists, source: 'memory' };
  }
  if (memEntry) {
    memoryEmailCache.delete(key);
  }

  return { hit: false, exists: false, source: 'none' };
};

/**
 * Cache email existence result in Redis (with TTL) and memory fallback.
 */
const setCachedEmailExists = async (email, exists, ttlSeconds = DEFAULT_TTL_SECONDS) => {
  const normalized = String(email || '').trim().toLowerCase();
  if (!normalized) return;

  const key = normalizeEmailKey(normalized);
  const ttl = Math.max(10, Number(ttlSeconds) || DEFAULT_TTL_SECONDS);

  memoryEmailCache.set(key, {
    exists: Boolean(exists),
    expiresAt: Date.now() + ttl * 1000,
  });

  if (await ensureRedisConnected()) {
    try {
      await redisClient.set(key, exists ? '1' : '0', 'EX', ttl);
    } catch {
      redisReady = false;
    }
  }
};

/**
 * Invalidate cached email existence (e.g., on delete or email update).
 */
const invalidateCachedEmail = async (email) => {
  const normalized = String(email || '').trim().toLowerCase();
  if (!normalized) return;

  const key = normalizeEmailKey(normalized);
  memoryEmailCache.delete(key);

  if (await ensureRedisConnected()) {
    try {
      await redisClient.del(key);
    } catch {
      redisReady = false;
    }
  }
};

module.exports = {
  initRedis,
  getCachedEmailExists,
  setCachedEmailExists,
  invalidateCachedEmail,
};
