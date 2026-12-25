import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import CandyModel from '@/models/candy.model';

let mongo: MongoMemoryServer;

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  await CandyModel.init();
});
afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});
beforeEach(async () => {
  await CandyModel.deleteMany({});
});

const create = (name: string, appId: string) =>
  CandyModel.create({ name, appId, description: 'chewy', price: 2, vendor: new mongoose.Types.ObjectId(), photo: { url: 'u', publicId: 'p' } });

describe('candy names', () => {
  it('keeps the capitals the vendor typed', async () => {
    const candy = await create('Dark Chocolate Truffles', 'candy-1');

    expect((await CandyModel.findById(candy._id))?.name).toBe('Dark Chocolate Truffles');
  });

  it('does not allow two names that differ only in case', async () => {
    await create('Gummy Bears', 'candy-1');

    await expect(create('gummy bears', 'candy-2')).rejects.toMatchObject({ code: 11000 });
    expect(await CandyModel.countDocuments()).toBe(1);
  });
});
