import { randomUUID } from 'crypto';
import Redis, { RedisOptions } from 'ioredis';

// Environment-aware Redis configuration.
// ioredis supports Redis Sentinel natively (node-redis v4 does not), which is
// why the Sentinel config below now actually takes effect in production.
const isProduction = process.env.NODE_ENV === 'production';
// Sentinel by default in production; REDIS_USE_SENTINEL=true/false overrides either way
// (a single-Redis container runs with NODE_ENV=production but has no Sentinel).
const useSentinel = process.env.REDIS_USE_SENTINEL ? process.env.REDIS_USE_SENTINEL === 'true' : isProduction;

const options: RedisOptions = useSentinel
  ? {
      // Production: discover the master through Sentinel for automatic failover.
      sentinels: [
        {
          host: process.env.REDIS_SENTINEL_1 || 'candyhouse-redis-sentinel-0.candyhouse-redis-headless',
          port: parseInt(process.env.REDIS_SENTINEL_PORT || '26379'),
        },
        {
          host: process.env.REDIS_SENTINEL_2 || 'candyhouse-redis-sentinel-1.candyhouse-redis-headless',
          port: parseInt(process.env.REDIS_SENTINEL_PORT || '26379'),
        },
      ],
      name: process.env.REDIS_MASTER_NAME || 'mymaster',
      password: process.env.REDIS_PASSWORD,
    }
  : {
      // Development: direct Redis connection.
      host: process.env.REDIS_HOST || 'localhost',
      port: parseInt(process.env.REDIS_PORT || '6379'),
      password: process.env.REDIS_PASSWORD || 'dev-redis-password',
    };

// ioredis connects automatically on creation (and reconnects on failover).
// A command on an unreachable Redis fails quickly, so a cache outage cannot stall requests.
const redisClient = new Redis({ ...options, connectTimeout: 5000, commandTimeout: 500, maxRetriesPerRequest: 1 });

redisClient.on('error', err => console.error('Redis Client Error:', err));
redisClient.on('connect', () => console.log('Redis Client Connected'));
redisClient.on('reconnecting', () => console.log('Redis Client Reconnecting'));

export const isRedisReady = () => redisClient.status === 'ready';
export const closeRedis = async () => redisClient.disconnect();

export const connectRedis = async () => {
  try {
    await redisClient.config('SET', 'maxmemory-policy', 'allkeys-lru');
    const connectionType = useSentinel ? 'Redis Sentinel' : 'Redis Direct';
    console.log(`✅ Connected to ${connectionType}`);
    console.log('📊 Configured Redis eviction policy to allkeys-lru');
  } catch (error) {
    console.error('❌ Error connecting to Redis:', error);
    throw error;
  }
};

export const getCache = async (key: string) => {
  try {
    const cached = await redisClient.get(key);
    return cached ? JSON.parse(cached) : null;
  } catch (error) {
    console.error('Error getting cache:', error);
    return null;
  }
};

export const setCache = async (key: string, value: unknown, ttl?: number) => {
  try {
    const stringValue = JSON.stringify(value);
    if (ttl) {
      await redisClient.setex(key, ttl, stringValue);
    } else {
      await redisClient.set(key, stringValue);
    }
    return true;
  } catch (error) {
    console.error('Error setting cache:', error);
    return false;
  }
};

export const deleteCache = async (key: string) => {
  try {
    await redisClient.del(key);
    return true;
  } catch (error) {
    console.error('Error deleting cache:', error);
    return false;
  }
};

export const incrementCacheCounter = async (key: string, ttl?: number): Promise<number> => {
  try {
    const newCount = await redisClient.incr(key);
    if (ttl) {
      await redisClient.expire(key, ttl);
    }
    return newCount;
  } catch (error) {
    console.error('Error incrementing cache counter:', error);
    return 0;
  }
};

// A cache entry can be refilled with old data by a read that started before the data changed. Each
// key therefore has a generation number: invalidating bumps it, and a refill is stored only if the
// number is still the one seen before the database was read.
const generationKey = (key: string) => `${key}:gen`;
const GENERATION_TTL_SECONDS = 86400;

// Drops a cached value. Throws on failure, so a caller can retry rather than leave stale data behind.
export const invalidateCache = async (key: string): Promise<void> => {
  await redisClient.incr(generationKey(key));
  await redisClient.expire(generationKey(key), GENERATION_TTL_SECONDS);
  await redisClient.del(key);
};

export const readGeneration = async (key: string): Promise<string> => {
  try {
    return (await redisClient.get(generationKey(key))) ?? '';
  } catch (error) {
    console.error('Error reading cache generation:', error);
    return '';
  }
};

const SET_IF_UNCHANGED = `if (redis.call('get', KEYS[2]) or '') == ARGV[1] then return redis.call('setex', KEYS[1], ARGV[2], ARGV[3]) end return nil`;

export const setCacheIfUnchanged = async (key: string, generation: string, value: unknown, ttl: number): Promise<void> => {
  try {
    await redisClient.eval(SET_IF_UNCHANGED, 2, key, generationKey(key), generation, ttl, JSON.stringify(value));
  } catch (error) {
    console.error('Error setting cache:', error);
  }
};

const RELEASE_LOCK = `if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) end return 0`;
const LOCK_RETRY_MS = 20;

// Runs fn while holding a lock on key, so instances refilling the same cache entry take turns. fn must
// check the cache first. This only reduces load: if Redis is unavailable, or the lock is still held
// after ttlMs, fn runs anyway.
export const withLock = async <T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> => {
  const token = randomUUID();
  const deadline = Date.now() + ttlMs;
  let held = false;
  try {
    while (!(held = (await redisClient.set(key, token, 'PX', ttlMs, 'NX')) === 'OK') && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, LOCK_RETRY_MS));
    }
  } catch (error) {
    console.error('Error taking cache lock:', error);
  }

  try {
    return await fn();
  } finally {
    if (held) {
      await redisClient.eval(RELEASE_LOCK, 1, key, token).catch(error => console.error('Error releasing cache lock:', error));
    }
  }
};
