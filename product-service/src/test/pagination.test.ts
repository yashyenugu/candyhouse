import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { App } from '@/app';
import CandyModel from '@/models/candy.model';
import { CandyRoute } from '@/routes/candy.route';
import { afterPosition, NEWEST_FIRST } from '@/utils/pagination';

jest.mock('@/utils/redis', () => ({}));
jest.mock('@/lib/kafka', () => ({ producer: {}, consumer: {} }));

let mongod: MongoMemoryServer;
const vendor = new mongoose.Types.ObjectId();
const candy = (name: string) => ({ name, description: 'd', price: 1, appId: name, vendor, photo: { url: 'u', publicId: 'p' } });
const api = () => request(new App([new CandyRoute()]).getServer());

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await CandyModel.init();
});
afterAll(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});
beforeEach(async () => {
  await CandyModel.deleteMany({});
});

describe('GET /candy', () => {
  it('pages newest first through new and older candies', async () => {
    // Candies saved before timestamps existed have no createdAt.
    await CandyModel.collection.insertMany([candy('older-a'), candy('older-b')]);
    await CandyModel.create(candy('first'));
    await new Promise(resolve => setTimeout(resolve, 5));
    await CandyModel.create(candy('second'));

    const seen: string[] = [];
    let cursor: string | null = null;
    for (let pages = 0; pages < 10; pages++) {
      const res: request.Response = await api()
        .get('/candy')
        .query(cursor ? { limit: 1, cursor } : { limit: 1 })
        .expect(200);
      seen.push(...res.body.items.map((c: { name: string }) => c.name));
      cursor = res.body.nextCursor;
      if (!cursor) break;
    }

    expect(seen).toEqual(['second', 'first', 'older-b', 'older-a']);
  });

  it('still accepts page numbers, and rejects a bad cursor', async () => {
    await CandyModel.create(candy('only'));

    const paged = await api().get('/candy').query({ page: 1 });

    expect(paged.body).toMatchObject({ hasMore: false, candies: [expect.objectContaining({ name: 'only' })] });
    expect((await api().get('/candy').query({ cursor: 'nonsense' })).status).toBe(400);
  });
});

type Plan = { stage: string; inputStage?: Plan; inputStages?: Plan[] };
const stages = (plan: Plan): string[] => [
  plan.stage,
  ...[plan.inputStage, ...(plan.inputStages ?? [])].flatMap(child => (child ? stages(child) : [])),
];

describe('query plans', () => {
  it.each([
    ['the store', {}],
    ['one vendor', { vendor }],
  ])('reads %s from an index without sorting in memory', async (_name, filter) => {
    const position = { createdAt: new Date(), _id: new mongoose.Types.ObjectId() };
    for (const query of [filter, { $and: [filter, afterPosition(position)] }]) {
      const explained = await CandyModel.collection.find(query).sort(NEWEST_FIRST).limit(10).explain('queryPlanner');
      const plan = stages((explained as unknown as { queryPlanner: { winningPlan: Plan } }).queryPlanner.winningPlan);

      expect(plan).toContain('IXSCAN');
      expect(plan).not.toContain('COLLSCAN');
      expect(plan).not.toContain('SORT');
    }
  });
});
