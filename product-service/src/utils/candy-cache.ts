import CandyModel from '@/models/candy.model';
import { getCache, incrementCacheCounter, invalidateCache, readGeneration, setCacheIfUnchanged, withLock } from '@/utils/redis';

// The cache is keyed by the Mongo _id, which is what the detail route receives.
export const candyCacheKey = (id: string) => `candy:${id}`;

// A candy viewed this many times in a day is kept for about an hour; others only long enough to absorb a burst.
const HOT_THRESHOLD = 5;
const COLD_TTL_SECONDS = 5;
const LOCK_TTL_MS = 2000;

// Jitter stops entries cached together from all expiring together.
export const hotTtlSeconds = () => 3300 + Math.floor(Math.random() * 600);

const inFlight = new Map<string, Promise<unknown>>();

const refill = (id: string, views: number) => {
  const key = candyCacheKey(id);
  return withLock(`lock:${key}`, LOCK_TTL_MS, async () => {
    // Whoever held the lock before us may have filled the cache.
    const cached = await getCache(key);
    if (cached) return cached;

    const generation = await readGeneration(key);
    const candy = await CandyModel.findOne({ _id: id });
    if (candy) await setCacheIfUnchanged(key, generation, candy, views >= HOT_THRESHOLD ? hotTtlSeconds() : COLD_TTL_SECONDS);
    return candy;
  });
};

// Returns the candy (or null), reading the database at most once for any number of simultaneous misses:
// requests in this process share one load, and the Redis lock coordinates between processes.
export const loadCandy = async (id: string): Promise<unknown> => {
  const key = candyCacheKey(id);
  const cached = await getCache(key);
  if (cached) return cached;

  const views = await incrementCacheCounter(`candy:counter:${id}`, 86400);
  const pending = inFlight.get(id);
  if (pending) return pending;

  const load = refill(id, views).finally(() => inFlight.delete(id));
  inFlight.set(id, load);
  return load;
};

export const invalidateCandy = (id: string) => invalidateCache(candyCacheKey(id));
