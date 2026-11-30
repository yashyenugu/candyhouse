import mongoose from 'mongoose';
import OrderModel from '@/models/order.model';
import ShipmentModel from '@/models/shipment.model';
import StockLedgerModel from '@/models/stock-ledger.model';
import { afterPosition, decodeCursor, encodeCursor, NEWEST_FIRST, pageSize, paginate } from '@/utils/pagination';
import { orderApi, signInCustomer } from './helpers/order-api';
import { signInAs } from './helpers/shipment-api';
import { clearStockDb, connectStockDb, disconnectStockDb, item } from './helpers/stock-db';

jest.mock('@config', () => ({ SECRET_KEY: 'test-secret', LOG_FORMAT: 'dev', ORIGIN: '*', NODE_ENV: 'test' }));

const model = OrderModel as unknown as mongoose.Model<unknown>;
const user = new mongoose.Types.ObjectId();
let n = 0;
const order = (createdAt: Date, owner: unknown = user) => ({
  user: owner,
  items: [item('c', 1)],
  address: String(++n),
  price: 1,
  paymentId: `pi_page_${n}`,
  createdAt,
});

beforeAll(connectStockDb);
afterAll(disconnectStockDb);
beforeEach(clearStockDb);

type OrderPage = { items: { address: string }[]; nextCursor: string | null };

// Walks every page and returns the addresses in the order they came.
const walk = async (limit: number, filter: Record<string, unknown> = {}) => {
  const seen: string[] = [];
  let cursor: string | null = null;
  for (let pages = 0; pages < 20; pages++) {
    const page: OrderPage = await paginate(model, filter, { cursor, limit });
    seen.push(...page.items.map(o => o.address));
    cursor = page.nextCursor;
    if (!cursor) return seen;
  }
  throw new Error('pagination did not finish');
};
const newestFirst = async () => (await OrderModel.collection.find().sort(NEWEST_FIRST).toArray()).map(o => o.address);

describe('paginate', () => {
  it('returns every row once, newest first, even when timestamps tie', async () => {
    const same = new Date('2026-01-01');
    await OrderModel.insertMany([order(same), order(same), order(same), order(new Date('2026-01-02')), order(new Date('2025-12-31'))]);

    expect(await walk(2)).toEqual(await newestFirst());
    expect(new Set(await walk(1)).size).toBe(5);
  });

  it('includes rows without createdAt, last', async () => {
    await OrderModel.insertMany([order(new Date('2026-01-01')), order(new Date('2026-01-02'))]);
    await OrderModel.collection.insertMany([
      { address: 'legacy-a', user, paymentId: 'pi_legacy_a' },
      { address: 'legacy-b', user, paymentId: 'pi_legacy_b' },
    ]);

    const seen = await walk(1);

    expect(seen).toHaveLength(4);
    expect(seen.slice(2).sort()).toEqual(['legacy-a', 'legacy-b']);
  });

  it('does not shift or repeat rows when new ones arrive between pages', async () => {
    await OrderModel.insertMany([1, 2, 3, 4].map(day => order(new Date(`2026-01-0${day}`))));
    const first = await paginate<{ address: string }>(model, {}, { limit: 2 });

    await OrderModel.create(order(new Date('2026-02-01')));
    const second = await paginate<{ address: string }>(model, {}, { limit: 2, cursor: first.nextCursor });

    const addresses = [...first.items, ...second.items].map(o => o.address);
    expect(new Set(addresses).size).toBe(4);
    expect(second.nextCursor).toBeNull();
  });

  it('keeps the filter on later pages', async () => {
    const other = new mongoose.Types.ObjectId();
    await OrderModel.insertMany([order(new Date('2026-01-01')), order(new Date('2026-01-02'), other), order(new Date('2026-01-03'))]);

    expect(await walk(1, { user })).toHaveLength(2);
  });

  it('round-trips a cursor and rejects a bad one', () => {
    const at = new Date('2026-01-01T10:00:00.123Z');
    expect(decodeCursor(encodeCursor({ createdAt: at, _id: user }))).toEqual({ createdAt: at, _id: user });
    for (const bad of ['', 'abc', Buffer.from('{"_id":"x"}').toString('base64url'), Buffer.from('null').toString('base64url')]) {
      expect(() => decodeCursor(bad)).toThrow('Invalid cursor');
    }
  });

  it('clamps the page size', () => {
    expect([undefined, '0', '-3', 'abc', '5', '5000'].map(v => pageSize(v))).toEqual([6, 6, 1, 6, 5, 100]);
  });
});

describe('order list routes', () => {
  it('serves cursor pages, still accepts page numbers, and rejects a bad cursor', async () => {
    const customer = await signInCustomer();
    const admin = await signInAs('admin-1', 'admin');
    await OrderModel.insertMany([1, 2, 3].map(day => order(new Date(`2026-01-0${day}`), customer.id)));
    const get = (url: string, token: string) => orderApi().get(url).set('Authorization', token);

    const first = await get('/order/user?limit=2', customer.token);
    const second = await get(`/order/user?limit=2&cursor=${first.body.nextCursor}`, customer.token);

    expect(first.body.items).toHaveLength(2);
    expect(second.body).toMatchObject({ nextCursor: null });
    expect(second.body.items).toHaveLength(1);
    expect((await get('/order?limit=2', admin)).body.items).toHaveLength(2);
    expect((await get('/order?limit=2&page=2', admin)).body).toMatchObject({ hasMore: false });
    expect((await get('/order?cursor=nonsense', admin)).status).toBe(400);
  });
});

type Plan = { stage: string; inputStage?: Plan; inputStages?: Plan[] };
// The plan Mongo picks, flattened to its stage names.
const stages = (plan: Plan): string[] => [
  plan.stage,
  ...[plan.inputStage, ...(plan.inputStages ?? [])].flatMap(child => (child ? stages(child) : [])),
];
const planOf = (explained: unknown) => stages((explained as { queryPlanner: { winningPlan: Plan } }).queryPlanner.winningPlan);

describe('query plans', () => {
  const position = { createdAt: new Date(), _id: new mongoose.Types.ObjectId() };

  it.each([
    ['admin orders', OrderModel, {}],
    ['the orders of one customer', OrderModel, { user }],
    ['admin shipments', ShipmentModel, {}],
    ['the shipments of one vendor', ShipmentModel, { vendorId: 'v' }],
    ['pending shipments', ShipmentModel, { status: 'pending' }],
  ])('reads %s from an index without sorting in memory', async (_name, target, filter) => {
    const { collection } = target as unknown as mongoose.Model<unknown>;
    for (const query of [filter, { $and: [filter, afterPosition(position)] }]) {
      const plan = planOf(await collection.find(query).sort(NEWEST_FIRST).limit(10).explain('queryPlanner'));

      expect(plan).toContain('IXSCAN');
      expect(plan).not.toContain('COLLSCAN');
      expect(plan).not.toContain('SORT');
    }
  });

  it('reads the ledger of one candy from an index', async () => {
    const plan = planOf(await StockLedgerModel.collection.find({ candyId: 'c' }).sort({ at: -1 }).explain('queryPlanner'));

    expect(plan).toContain('IXSCAN');
    expect(plan).not.toContain('SORT');
  });
});
