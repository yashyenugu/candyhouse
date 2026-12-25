import { NextFunction, Response } from 'express';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { CandyController } from '@/controllers/candy.controller';
import { RequestWithUser } from '@/interfaces/auth.interface';
import CandyModel from '@/models/candy.model';
import OutboxModel from '@/models/outbox.model';

jest.mock('@/utils/redis', () => ({ invalidateCache: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/lib/kafka', () => ({ producer: {}, consumer: {} }));

const controller = new CandyController();
const user = { _id: new mongoose.Types.ObjectId(), appId: 'vendor-1' };
let mongod: MongoMemoryReplSet;

const run = async (handler: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>, req: object) => {
  const res = { send: jest.fn(), status: jest.fn().mockReturnThis() };
  const next = jest.fn();
  await handler(req as RequestWithUser, res as unknown as Response, next);
  return { res, next };
};
const body = { name: 'mint', description: 'd', price: 2, photo: { url: 'u', publicId: 'p' }, quantity: 99, displayStock: 99, stockVersion: 99 };

beforeAll(async () => {
  // Candy writes use a transaction, which needs a replica set.
  mongod = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(mongod.getUri());
  await Promise.all([CandyModel.init(), OutboxModel.init()]);
});
afterAll(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});
beforeEach(async () => {
  jest.clearAllMocks();
  await Promise.all([CandyModel.deleteMany({}), OutboxModel.deleteMany({})]);
});

describe('vendors cannot set stock', () => {
  it('creates a candy with no stock and publishes a listing without stock fields', async () => {
    const { next } = await run(controller.create, { user, body });

    expect(next).not.toHaveBeenCalled();
    expect((await CandyModel.findOne())?.displayStock).toBe(0);
    const [message] = (await OutboxModel.findOne())?.messages as { value: string }[];
    const published = JSON.parse(message.value);
    expect(published).toMatchObject({ name: 'mint', vendor: 'vendor-1' });
    expect(published).not.toHaveProperty('displayStock');
    expect(published).not.toHaveProperty('quantity');
  });

  it('ignores stock fields on update', async () => {
    await run(controller.create, { user, body });
    const candy = await CandyModel.findOne();

    await run(controller.update, { user, params: { id: String(candy?._id) }, body: { ...body, price: 3 } });

    const updated = await CandyModel.findById(candy?._id);
    expect(updated).toMatchObject({ price: 3, displayStock: 0, stockVersion: 0 });
  });
});
