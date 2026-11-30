import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import OutboxModel from '@/models/outbox.model';
import { drainOutbox, relayPendingRows, startOutboxRelay, stopOutboxRelay } from '@/workers/outbox-relay';

const mockSend = jest.fn();
jest.mock('@/lib/kafka', () => ({
  producer: { connect: jest.fn(), send: (...args: unknown[]) => mockSend(...args) },
}));
jest.mock('@utils/logger', () => ({ logger: { info: jest.fn(), error: jest.fn() } }));

type Sent = { topic: string; messages: { key: string; value: string; headers: { eventId: string } }[] };
const sentCalls = () => mockSend.mock.calls.map(call => call[0] as Sent);

let replset: MongoMemoryReplSet;

const message = (key: string, quantity: number) => ({ key, value: JSON.stringify({ quantity }) });
const seedRow = (fields: Record<string, unknown> = {}) => OutboxModel.create({ topic: 'quantity', messages: [message('c1', -1)], ...fields });
const reload = async (id: unknown) => {
  const row = await OutboxModel.findById(id);
  if (!row) throw new Error(`outbox row ${String(id)} not found`);
  return row;
};
const now = { minAgeMs: 0 };

beforeAll(async () => {
  replset = await MongoMemoryReplSet.create({
    replSet: { count: 1 },
    // MongoDB looks for expired documents once a minute; every second is enough to test expiry.
    instanceOpts: [{ args: ['--setParameter', 'ttlMonitorSleepSecs=1'] }],
  });
  await mongoose.connect(replset.getUri());
  await OutboxModel.init();
});

afterAll(async () => {
  await mongoose.disconnect();
  await replset.stop();
});

beforeEach(async () => {
  mockSend.mockReset();
  mockSend.mockResolvedValue([]);
  await OutboxModel.deleteMany({});
});

afterEach(async () => {
  await stopOutboxRelay();
});

describe('relayPendingRows', () => {
  it('publishes a pending row with stable event ids and marks it sent', async () => {
    const row = await seedRow({ messages: [message('c1', -2), message('c2', -1)] });
    await relayPendingRows(now);

    expect(sentCalls()).toEqual([
      {
        topic: 'quantity',
        messages: [
          { ...message('c1', -2), headers: { eventId: `${String(row._id)}:0` } },
          { ...message('c2', -1), headers: { eventId: `${String(row._id)}:1` } },
        ],
      },
    ]);
    const stored = await reload(row._id);
    expect(stored.status).toBe('sent');
    expect(stored.sentAt).toBeInstanceOf(Date);
    expect(stored.leasedAt).toBeUndefined();
  });

  it('marks a row sent only after the send resolves', async () => {
    const row = await seedRow();
    let statusDuringSend: string | undefined;
    mockSend.mockImplementation(async () => {
      statusDuringSend = (await reload(row._id)).status;
    });

    await relayPendingRows(now);

    expect(statusDuringSend).toBe('pending');
    expect((await reload(row._id)).status).toBe('sent');
  });

  it('leaves a row pending with the error when Kafka fails', async () => {
    const row = await seedRow();
    mockSend.mockRejectedValue(new Error('kafka down'));

    await relayPendingRows(now);

    const stored = await reload(row._id);
    expect(stored.status).toBe('pending');
    expect(stored.attempts).toBe(1);
    expect(stored.lastError).toBe('kafka down');
    expect(stored.sentAt).toBeUndefined();
  });

  it('retries a failed row once its lease has run out, with the same event id', async () => {
    const row = await seedRow();
    mockSend.mockRejectedValueOnce(new Error('kafka down'));
    await relayPendingRows({ ...now, leaseMs: 60000 });

    await relayPendingRows({ ...now, leaseMs: 60000 });
    expect(mockSend).toHaveBeenCalledTimes(1);

    await OutboxModel.updateOne({ _id: row._id }, { leasedAt: new Date(Date.now() - 61000) });
    await relayPendingRows({ ...now, leaseMs: 60000 });

    expect(mockSend).toHaveBeenCalledTimes(2);
    expect(sentCalls()[1]).toEqual(sentCalls()[0]);
    const stored = await reload(row._id);
    expect(stored.status).toBe('sent');
    expect(stored.attempts).toBe(1);
    expect(stored.lastError).toBeUndefined();
  });

  it('does not let a row that keeps failing block newer rows', async () => {
    const stuck = await seedRow({ messages: [message('stuck', -1)], createdAt: new Date(Date.now() - 10000) });
    const next = await seedRow();
    mockSend.mockImplementation(async ({ messages }: Sent) => {
      if (messages[0].key === 'stuck') throw new Error('message too large');
    });

    await relayPendingRows(now);

    expect((await reload(stuck._id)).status).toBe('pending');
    expect((await reload(next._id)).status).toBe('sent');
  });

  it('takes over a row whose holder died, and leaves a freshly leased one alone', async () => {
    const abandoned = await seedRow({ leasedAt: new Date(Date.now() - 31000) });
    const held = await seedRow({ leasedAt: new Date() });

    await relayPendingRows({ ...now, leaseMs: 30000 });

    expect((await reload(abandoned._id)).status).toBe('sent');
    expect((await reload(held._id)).status).toBe('pending');
    expect(mockSend).toHaveBeenCalledTimes(1);
  });

  it('never publishes a row twice when two relays run at once', async () => {
    const rows = await Promise.all(Array.from({ length: 10 }, () => seedRow()));
    // Slow sends keep both passes in flight together.
    mockSend.mockImplementation(() => new Promise(resolve => setTimeout(resolve, 20)));

    await Promise.all([relayPendingRows(now), relayPendingRows(now)]);

    const publishedIds = sentCalls().map(call => call.messages[0].headers.eventId);
    expect(publishedIds.sort()).toEqual(rows.map(row => `${String(row._id)}:0`).sort());
    expect(await OutboxModel.countDocuments({ status: 'sent' })).toBe(10);
  });

  it('publishes oldest first, up to the batch size', async () => {
    await seedRow({ messages: [message('newest', -1)], createdAt: new Date(Date.now() - 1000) });
    await seedRow({ messages: [message('oldest', -1)], createdAt: new Date(Date.now() - 3000) });
    await seedRow({ messages: [message('middle', -1)], createdAt: new Date(Date.now() - 2000) });

    await relayPendingRows({ ...now, batchSize: 2 });

    expect(sentCalls().map(call => call.messages[0].key)).toEqual(['oldest', 'middle']);
  });

  it('waits until a row is old enough (2s by default) and ignores sent rows', async () => {
    await seedRow();
    await seedRow({ status: 'sent', createdAt: new Date(Date.now() - 10000) });

    await relayPendingRows();
    expect(mockSend).not.toHaveBeenCalled();

    await seedRow({ createdAt: new Date(Date.now() - 2500) });
    await relayPendingRows();
    expect(mockSend).toHaveBeenCalledTimes(1);
  });

  it('publishes rows written before the relay added its fields', async () => {
    const { insertedId } = await OutboxModel.collection.insertOne({
      topic: 'quantity',
      messages: [message('c1', -1)],
      status: 'pending',
      createdAt: new Date(Date.now() - 60000),
    });

    await relayPendingRows(now);

    expect((await reload(insertedId)).status).toBe('sent');
  });
});

describe('a backlog', () => {
  it('is cleared in one go, however many batches it takes', async () => {
    await Promise.all(Array.from({ length: 11 }, () => seedRow()));

    await drainOutbox({ ...now, batchSize: 2 });

    expect(await OutboxModel.countDocuments({ status: 'sent' })).toBe(11);
    expect(mockSend).toHaveBeenCalledTimes(11);
  });

  it('ends even when every publish fails', async () => {
    await Promise.all(Array.from({ length: 5 }, () => seedRow()));
    mockSend.mockRejectedValue(new Error('kafka down'));

    await drainOutbox({ ...now, batchSize: 2 });

    expect(mockSend).toHaveBeenCalledTimes(5);
    expect(await OutboxModel.countDocuments({ status: 'pending', attempts: 1 })).toBe(5);
  });

  it('is not limited to one batch per tick', async () => {
    await Promise.all(Array.from({ length: 10 }, () => seedRow()));

    // One tick only within the time allowed.
    startOutboxRelay({ ...now, batchSize: 2, intervalMs: 1000 });
    await new Promise(resolve => setTimeout(resolve, 1800));

    expect(await OutboxModel.countDocuments({ status: 'sent' })).toBe(10);
  });
});

describe('startOutboxRelay', () => {
  const waitFor = async (condition: () => Promise<boolean>) => {
    for (let i = 0; i < 100; i++) {
      if (await condition()) return;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    throw new Error('condition not met');
  };

  it('publishes on its interval until stopped', async () => {
    const first = await seedRow();
    startOutboxRelay({ ...now, intervalMs: 10 });
    await waitFor(async () => (await reload(first._id)).status === 'sent');

    await stopOutboxRelay();
    const later = await seedRow();
    await new Promise(resolve => setTimeout(resolve, 100));

    expect((await reload(later._id)).status).toBe('pending');
  });

  it('finishes the row in flight before stop resolves, and takes no further rows', async () => {
    const first = await seedRow({ createdAt: new Date(Date.now() - 2000) });
    const second = await seedRow();
    let release: () => void = () => undefined;
    mockSend.mockImplementation(() => new Promise<void>(resolve => (release = resolve)));

    startOutboxRelay({ ...now, intervalMs: 10 });
    await waitFor(async () => mockSend.mock.calls.length === 1);
    const stopped = stopOutboxRelay();
    release();
    await stopped;

    expect((await reload(first._id)).status).toBe('sent');
    expect((await reload(second._id)).status).toBe('pending');
  });
});

describe('published rows', () => {
  it('are removed after a week, while recent and pending rows stay', async () => {
    const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    const old = await seedRow({ status: 'sent', sentAt: daysAgo(8) });
    const recent = await seedRow({ status: 'sent', sentAt: daysAgo(6) });
    const stuck = await OutboxModel.collection.insertOne({ topic: 'quantity', messages: [], status: 'pending', createdAt: daysAgo(30) });

    for (let i = 0; i < 100 && (await OutboxModel.exists({ _id: old._id })); i++) await new Promise(resolve => setTimeout(resolve, 200));

    expect(await OutboxModel.exists({ _id: old._id })).toBeNull();
    expect(await OutboxModel.exists({ _id: recent._id })).not.toBeNull();
    expect(await OutboxModel.exists({ _id: stuck.insertedId })).not.toBeNull();
  }, 60000);
});
