import { randomUUID } from "crypto";
import { NextFunction, Request, Response } from "express";
import { getRedis } from "../lib/redis";

// A sliding window kept as a sorted set of request times. Returns 0 if the request is allowed,
// otherwise the milliseconds until the oldest one leaves the window. Refused requests are not counted.
const SLIDING_WINDOW = `
redis.call('zremrangebyscore', KEYS[1], 0, ARGV[1] - ARGV[2])
if redis.call('zcard', KEYS[1]) >= tonumber(ARGV[3]) then
  local oldest = redis.call('zrange', KEYS[1], 0, 0, 'WITHSCORES')
  return tonumber(oldest[2]) + tonumber(ARGV[2]) - tonumber(ARGV[1])
end
redis.call('zadd', KEYS[1], ARGV[1], ARGV[4])
redis.call('pexpire', KEYS[1], ARGV[2])
return 0
`;

export interface RateLimit {
  // Part of the Redis key, shared by every route that should count together.
  name: string;
  limit: number;
  windowMs: number;
  // Who is being limited. Requests without one are not limited by this rule.
  id: (req: Request) => string | undefined;
}

// If Redis is unavailable the request is let through: an outage must not take sign-in or checkout down.
export const rateLimit =
  ({ name, limit, windowMs, id }: RateLimit) =>
  async (req: Request, res: Response, next: NextFunction) => {
    const who = id(req);
    const redis = getRedis();
    if (!redis || !who) return next();

    let waitMs: number;
    try {
      waitMs = Number(await redis.eval(SLIDING_WINDOW, 1, `rl:${name}:${who}`, Date.now(), windowMs, limit, randomUUID()));
    } catch (error) {
      console.error("Rate limit skipped, Redis unavailable:", error instanceof Error ? error.message : error);
      return next();
    }

    if (waitMs <= 0) return next();
    res.setHeader("Retry-After", Math.ceil(waitMs / 1000));
    return res.status(429).json({ message: "Too many requests. Try again shortly." });
  };
