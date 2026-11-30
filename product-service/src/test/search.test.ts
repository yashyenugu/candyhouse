import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { App } from '@/app';
import CandyModel from '@/models/candy.model';
import { UserModel } from '@/models/user.model';
import { CandyRoute } from '@/routes/candy.route';

jest.mock('@/utils/redis', () => ({}));
jest.mock('@/lib/kafka', () => ({ producer: {}, consumer: {} }));

let mongod: MongoMemoryServer;
const api = () => request(new App([new CandyRoute()]).getServer());

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all([CandyModel.init(), UserModel.init()]);
  const vendor = await UserModel.create({ appId: 'v', name: 'v', email: 'v@test.dev', role: 'vendor' });
  const candy = (name: string, description: string, price: number, displayStock: number) => ({
    name,
    description,
    price,
    displayStock,
    appId: name,
    vendor: vendor._id,
    photo: { url: 'u', publicId: 'p' },
  });
  for (const entry of [
    candy('mint chews', 'soft and fresh', 2, 5),
    candy('dark bar', 'chocolate with mint filling', 6, 0),
    candy('toffee', 'butter toffee', 4, 3),
    candy('peppermint drops', 'hard sweets', 3, 9),
  ]) {
    await CandyModel.create(entry);
    await new Promise(resolve => setTimeout(resolve, 5));
  }
});
afterAll(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

const names = async (query: Record<string, unknown>) => {
  const res = await api().get('/candy').query(query).expect(200);
  return res.body.items.map((c: { name: string }) => c.name).sort();
};

describe('GET /candy search and filters', () => {
  it('finds a word in the name or the description', async () => {
    expect(await names({ q: 'mint' })).toEqual(['dark bar', 'mint chews']);
  });

  it('ignores a blank search', async () => {
    expect(await names({ q: '   ' })).toHaveLength(4);
  });

  it('hides candies that are out of stock when asked', async () => {
    expect(await names({ inStockOnly: 'true' })).toEqual(['mint chews', 'peppermint drops', 'toffee']);
    expect(await names({ inStockOnly: 'false' })).toHaveLength(4);
  });

  it('filters by an inclusive price range', async () => {
    expect(await names({ minPrice: 3, maxPrice: 4 })).toEqual(['peppermint drops', 'toffee']);
    expect(await names({ minPrice: 6 })).toEqual(['dark bar']);
    expect(await names({ maxPrice: 0 })).toEqual([]);
    expect(await names({ minPrice: '', maxPrice: '' })).toHaveLength(4);
  });

  it('combines search with filters', async () => {
    expect(await names({ q: 'mint', inStockOnly: 'true' })).toEqual(['mint chews']);
    expect(await names({ q: 'mint', minPrice: 5 })).toEqual(['dark bar']);
  });

  it('pages through search results with a cursor', async () => {
    const first = await api().get('/candy').query({ q: 'mint', limit: 1 }).expect(200);
    const second = await api().get('/candy').query({ q: 'mint', limit: 1, cursor: first.body.nextCursor }).expect(200);

    expect([...first.body.items, ...second.body.items].map(c => c.name)).toEqual(['dark bar', 'mint chews']);
    expect(second.body.nextCursor).toBeNull();
  });

  it('applies filters to the deprecated page form too', async () => {
    const res = await api().get('/candy').query({ page: 1, q: 'toffee' }).expect(200);

    expect(res.body.candies).toHaveLength(1);
  });

  it.each([{ minPrice: 'cheap' }, { minPrice: -1 }, { minPrice: 5, maxPrice: 2 }, { inStockOnly: 'yes' }, { q: 'x'.repeat(101) }])(
    'rejects %p',
    async query => {
      await api().get('/candy').query(query).expect(400);
    },
  );
});
