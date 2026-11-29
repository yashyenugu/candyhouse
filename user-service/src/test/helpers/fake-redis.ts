// Stands in for the one command the limiter uses: its sliding-window script. The real Lua is
// exercised against a real Redis separately.
export const windows = new Map<string, number[]>();

export const fakeRedis = {
  async eval(_script: string, _keys: number, key: string, now: number, windowMs: number, limit: number) {
    const times = (windows.get(key) ?? []).filter((at) => at > now - windowMs);
    windows.set(key, times);
    if (times.length >= limit) return times[0] + windowMs - now;
    times.push(now);
    return 0;
  },
};
