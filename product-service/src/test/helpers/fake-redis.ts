// An in-memory stand-in for the ioredis commands the cache uses, including expiry.
const store = new Map<string, { value: string; expiresAt?: number }>();
const live = (key: string) => {
  const entry = store.get(key);
  if (entry?.expiresAt && entry.expiresAt <= Date.now()) store.delete(key);
  return store.get(key);
};
const put = (key: string, value: string, ttlMs?: number) => store.set(key, { value, expiresAt: ttlMs ? Date.now() + ttlMs : undefined });

export const fakeRedis = {
  down: false,
  reset() {
    this.down = false;
    store.clear();
  },
  ttlMs: (key: string) => (live(key)?.expiresAt ?? 0) - Date.now(),
  has: (key: string) => Boolean(live(key)),
};

const guard = () => {
  if (fakeRedis.down) throw new Error('redis is down');
};

export class FakeRedisClient {
  on() {
    return this;
  }
  async get(key: string) {
    guard();
    return live(key)?.value ?? null;
  }
  async set(key: string, value: string, _px?: string, ttlMs?: number, nx?: string) {
    guard();
    if (nx === 'NX' && live(key)) return null;
    put(key, value, ttlMs);
    return 'OK';
  }
  async setex(key: string, seconds: number, value: string) {
    guard();
    put(key, value, seconds * 1000);
    return 'OK';
  }
  async del(key: string) {
    guard();
    return store.delete(key) ? 1 : 0;
  }
  async incr(key: string) {
    guard();
    const next = Number(live(key)?.value ?? 0) + 1;
    store.set(key, { value: String(next), expiresAt: store.get(key)?.expiresAt });
    return next;
  }
  async expire(key: string, seconds: number) {
    guard();
    const entry = live(key);
    if (entry) entry.expiresAt = Date.now() + seconds * 1000;
    return entry ? 1 : 0;
  }
  // Only the two scripts in utils/redis. The real Lua is exercised against a real Redis separately.
  async eval(script: string, _numKeys: number, ...args: (string | number)[]) {
    guard();
    if (script.includes("'setex'")) {
      const [key, genKey, generation, seconds, value] = args.map(String);
      return (live(genKey)?.value ?? '') === generation ? this.setex(key, Number(seconds), value) : null;
    }
    const [key, token] = args.map(String);
    return live(key)?.value === token ? this.del(key) : 0;
  }
}
