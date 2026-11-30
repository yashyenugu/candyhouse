import { sign } from 'jsonwebtoken';
import { getRedis } from '@/lib/redis';
import { orderApi, signInCustomer } from './helpers/order-api';
import { clearStockDb, connectStockDb, disconnectStockDb } from './helpers/stock-db';

jest.mock('@config', () => ({ SECRET_KEY: 'test-secret', LOG_FORMAT: 'dev', ORIGIN: '*', NODE_ENV: 'test' }));
jest.mock('@/lib/redis', () => ({ getRedis: jest.fn() }));

const windows = new Map<string, number>();
// Counts per key; the sliding window itself is tested in user-service and against a real Redis.
const redis = {
  eval: async (_script: string, _keys: number, key: string, _now: number, _windowMs: number, limit: number) => {
    const count = (windows.get(key) ?? 0) + 1;
    windows.set(key, count);
    return count > limit ? 1000 : 0;
  },
};

beforeAll(connectStockDb);
afterAll(disconnectStockDb);
beforeEach(async () => {
  windows.clear();
  (getRedis as jest.Mock).mockReturnValue(redis);
  await clearStockDb();
});

describe('order rate limit', () => {
  it('allows 60 requests a minute per user across the order routes', async () => {
    const first = await signInCustomer('buyer-1');
    const second = await signInCustomer('buyer-2');
    const get = (token: string, url = '/order/user') => orderApi().get(url).set('Authorization', token);

    for (let i = 0; i < 60; i++) expect((await get(first.token)).status).toBe(200);

    expect((await get(first.token)).status).toBe(429);
    expect((await get(first.token, '/order/0123456789abcdef01234567')).status).toBe(429);
    expect((await get(second.token)).status).toBe(200);
    expect([...windows.keys()]).toEqual(['rl:order:buyer-1', 'rl:order:buyer-2']);
  });

  it('refuses a refresh token', async () => {
    await signInCustomer('buyer-1');
    const refresh = sign({ appId: 'buyer-1' }, 'test-secret', { audience: 'candyhouse:refresh' });
    const unmarked = sign({ appId: 'buyer-1' }, 'test-secret');

    for (const token of [refresh, unmarked]) {
      expect((await orderApi().get('/order/user').set('Authorization', `Bearer ${token}`)).status).toBe(401);
    }
  });
});
