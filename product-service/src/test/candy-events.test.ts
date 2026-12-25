import { Response } from 'express';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { CandyController } from '@/controllers/candy.controller';
import { RequestWithUser } from '@/interfaces/auth.interface';
import { producer } from '@/lib/kafka';
import CandyModel from '@/models/candy.model';
import OutboxModel from '@/models/outbox.model';
import { UserModel } from '@/models/user.model';
import { republishCandies } from '@/scripts/republish-candies';
import { relayPendingRows } from '@/workers/outbox-relay';
import { fakeRedis } from './helpers/fake-redis';

jest.mock('ioredis', () => ({ __esModule: true, default: require('./helpers/fake-redis').FakeRedisClient }));
jest.mock('@/lib/kafka', () => ({ producer: { connect: jest.fn(), send: jest.fn(), disconnect: jest.fn() }, consumer: {} }));

const send = producer.send as jest.Mock;
const controller = new CandyController();
const vendorId = new mongoose.Types.ObjectId();
let replset: MongoMemoryReplSet;
let id: string;

// The events waiting in the outbox, oldest first.
const queued = async () =>
  (await OutboxModel.find().sort({ createdAt: 1, _id: 1 })).map(row => {
    const [{ key, value }] = row.messages as { key: string; value: string }[];
    return { topic: row.topic, key, event: JSON.parse(value) };
  });
const published = () => send.mock.calls.map(([{ topic, messages }]) => ({ topic, key: messages[0].key, event: JSON.parse(messages[0].value) }));

const edit = async (body: Record<string, unknown>) => {
  const res = { send: jest.fn() };
  const next = jest.fn();
  const req = { user: { _id: vendorId, appId: 'vendor-1' }, params: { id }, body };
  await controller.update(req as unknown as RequestWithUser, res as unknown as Response, next);
  return { res, next };
};

beforeAll(async () => {
  replset = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replset.getUri());
  await Promise.all([CandyModel.init(), OutboxModel.init()]);
});
afterEach(() => jest.restoreAllMocks());
afterAll(async () => {
  await mongoose.disconnect();
  await replset.stop();
});
beforeEach(async () => {
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  send.mockReset();
  fakeRedis.reset();
  await Promise.all([CandyModel.deleteMany({}), UserModel.deleteMany({}), OutboxModel.deleteMany({})]);
  await UserModel.create({ _id: vendorId, appId: 'vendor-1', email: 'v@example.com', name: 'v', role: 'vendor' });
  const candy = await CandyModel.create({
    name: 'gum',
    description: 'chewy',
    price: 2,
    appId: 'candy-1',
    vendor: vendorId,
    displayStock: 7,
    photo: { url: 'u', publicId: 'p' },
  });
  id = String(candy._id);
});

const listing = { appId: 'candy-1', name: 'gum', description: 'chewy', price: 2, photo: { url: 'u', publicId: 'p' }, vendor: 'vendor-1' };

describe('editing a candy', () => {
  it('announces the candy as it is after the edit, without its stock', async () => {
    const { res, next } = await edit({ price: 5 });

    expect(next).not.toHaveBeenCalled();
    expect(await queued()).toEqual([{ topic: 'candy', key: 'candy-1', event: { ...listing, price: 5 } }]);
    // The request only queues it; the relay sends it.
    expect(send).not.toHaveBeenCalled();
    expect(res.send.mock.calls[0][0]).toMatchObject({ price: 5, photo: { url: 'u' } });
    expect(res.send.mock.calls[0][0].photo.publicId).toBeUndefined();
  });

  it('keeps the stored photo ID when the edit sends the same photo back without it', async () => {
    const { next } = await edit({ price: 5, photo: { url: 'u' } });

    expect(next).not.toHaveBeenCalled();
    expect((await CandyModel.findById(id).select('+photo.publicId'))?.photo).toMatchObject({ url: 'u', publicId: 'p' });
    expect((await queued())[0].event.photo).toEqual({ url: 'u', publicId: 'p' });
  });

  it('replaces both the photo and its ID when a new one is uploaded', async () => {
    await edit({ photo: { url: 'u2', publicId: 'p2' } });

    expect((await queued())[0].event.photo).toEqual({ url: 'u2', publicId: 'p2' });
  });

  it('saves nothing when the outbox row cannot be written', async () => {
    jest.spyOn(OutboxModel, 'create').mockRejectedValueOnce(new Error('outbox write failed'));

    const { res, next } = await edit({ price: 5 });

    expect(next).toHaveBeenCalledWith(expect.any(Error));
    expect(res.send).not.toHaveBeenCalled();
    expect((await CandyModel.findById(id))?.price).toBe(2);
    expect(await OutboxModel.countDocuments()).toBe(0);
  });

  it('sends two price edits made during a Kafka outage in the order they were made', async () => {
    send.mockRejectedValue(new Error('kafka down'));
    const first = await edit({ price: 5 });
    await relayPendingRows();
    const second = await edit({ price: 9 });
    await relayPendingRows();

    // Both edits succeed, and only the older event has been tried.
    expect(first.next).not.toHaveBeenCalled();
    expect(second.next).not.toHaveBeenCalled();
    expect(published().map(({ event }) => event.price)).toEqual([5, 5]);
    expect(await OutboxModel.countDocuments({ status: 'pending' })).toBe(2);

    send.mockReset();
    await relayPendingRows();
    await relayPendingRows();

    expect(published().map(({ event }) => event.price)).toEqual([5, 9]);
    expect(await OutboxModel.countDocuments({ status: 'sent' })).toBe(2);
  });

  it('announces nothing for another vendor', async () => {
    const next = jest.fn();
    const req = { user: { _id: new mongoose.Types.ObjectId(), appId: 'vendor-2' }, params: { id }, body: { price: 1 } };

    await controller.update(req as unknown as RequestWithUser, { send: jest.fn() } as unknown as Response, next);

    expect(next).toHaveBeenCalledWith(expect.objectContaining({ status: 403 }));
    expect(await OutboxModel.countDocuments()).toBe(0);
  });
});

const create = async (name: string) => {
  const res = { send: jest.fn() };
  const next = jest.fn();
  const req = { user: { _id: vendorId, appId: 'vendor-1' }, body: { name, description: 'd', price: 3, photo: { url: 'u', publicId: 'p' } } };
  await controller.create(req as unknown as RequestWithUser, res as unknown as Response, next);
  return { res, next };
};

describe('creating a candy', () => {
  it('saves the candy and queues its event together', async () => {
    const { res, next } = await create('mint');

    expect(next).not.toHaveBeenCalled();
    const { appId } = res.send.mock.calls[0][0];
    expect(await queued()).toEqual([
      {
        topic: 'candy',
        key: appId,
        event: { appId, name: 'mint', description: 'd', price: 3, photo: { url: 'u', publicId: 'p' }, vendor: 'vendor-1' },
      },
    ]);
  });

  it('saves no candy when the outbox row cannot be written', async () => {
    jest.spyOn(OutboxModel, 'create').mockRejectedValueOnce(new Error('outbox write failed'));

    const { res, next } = await create('mint');

    expect(next).toHaveBeenCalledWith(expect.any(Error));
    expect(res.send).not.toHaveBeenCalled();
    expect(await CandyModel.countDocuments({ name: 'mint' })).toBe(0);
  });

  it('answers 409 when the name is taken, on create and on edit', async () => {
    const taken = expect.objectContaining({ status: 409, message: 'A candy with this name already exists' });

    expect((await create('gum')).next).toHaveBeenCalledWith(taken);

    await create('mint');
    await OutboxModel.deleteMany({});
    expect((await edit({ name: 'mint' })).next).toHaveBeenCalledWith(taken);
    expect(await OutboxModel.countDocuments()).toBe(0);
  });
});

describe('republishing the catalog', () => {
  it('queues every candy with its vendor, skipping unknown vendors', async () => {
    await CandyModel.create({
      name: 'orphan',
      description: 'd',
      price: 1,
      appId: 'candy-2',
      vendor: new mongoose.Types.ObjectId(),
      photo: { url: 'u' },
    });

    expect(await republishCandies()).toEqual({ published: 1, skipped: 1 });
    expect(await queued()).toEqual([{ topic: 'candy', key: 'candy-1', event: listing }]);
  });
});
