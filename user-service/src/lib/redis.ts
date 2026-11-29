import Redis, { RedisOptions } from "ioredis";

// Redis is used only for rate limiting. It is off unless REDIS_HOST or REDIS_USE_SENTINEL=true is set.
const options = (): RedisOptions | undefined => {
  // Fail fast rather than queue commands while disconnected: a limiter must not stall requests.
  const failFast = { enableOfflineQueue: false, maxRetriesPerRequest: 1, commandTimeout: 500 };
  if (process.env.REDIS_USE_SENTINEL === "true") {
    const port = parseInt(process.env.REDIS_SENTINEL_PORT || "26379");
    return {
      ...failFast,
      sentinels: [
        { host: process.env.REDIS_SENTINEL_1 || "candyhouse-redis-sentinel-0.candyhouse-redis-headless", port },
        { host: process.env.REDIS_SENTINEL_2 || "candyhouse-redis-sentinel-1.candyhouse-redis-headless", port },
      ],
      name: process.env.REDIS_MASTER_NAME || "mymaster",
      password: process.env.REDIS_PASSWORD,
    };
  }
  if (!process.env.REDIS_HOST) return undefined;
  return {
    ...failFast,
    host: process.env.REDIS_HOST,
    port: parseInt(process.env.REDIS_PORT || "6379"),
    password: process.env.REDIS_PASSWORD || undefined,
  };
};

let client: Redis | undefined;

export const getRedis = (): Redis | undefined => {
  if (client) return client;
  const config = options();
  if (!config) return undefined;
  client = new Redis(config);
  client.on("error", (error) => console.error("Redis error:", error.message));
  return client;
};
