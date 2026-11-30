import request from 'supertest';
import mongoose from 'mongoose';
import { App } from '@/app';
import { OrderController } from '@/controllers/order.controller';
import OrderModel from '@/models/order.model';
import { SalesRoute } from '@/routes/sales.route';
import { backfillOrderItemVendor } from '@/scripts/backfill-order-item-vendor';
import { signInAs } from './helpers/shipment-api';
import { buyerId, checkoutReq, clearStockDb, connectStockDb, disconnectStockDb, item, run, seedStockedCandy } from './helpers/stock-db';

jest.mock('@config', () => ({ SECRET_KEY: 'test-secret', ORIGIN: '*', NODE_ENV: 'test' }));
const mockRetrieve = jest.fn();
jest.mock('stripe', () => jest.fn().mockImplementation(() => ({ paymentIntents: { retrieve: mockRetrieve } })));

const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (n: number) => new Date(Date.now() - n * DAY);
const dayOf = (date: Date) => date.toISOString().slice(0, 10);
let payment = 0;

const sale = (lines: { candy: string; vendorId: string; qty: number; price: number }[], createdAt = new Date(), status = 'placed') =>
  OrderModel.create({
    user: buyerId,
    items: lines.map(line => ({ ...item(line.candy, line.qty), ...line })),
    address: 'a',
    price: 1,
    status,
    createdAt,
    paymentId: `pi_sale_${++payment}`,
  });
const mint = (qty: number, price = 2) => ({ candy: 'mint', vendorId: 'vendor-1', qty, price });
const toffee = (qty: number) => ({ candy: 'toffee', vendorId: 'vendor-2', qty, price: 5 });

const sales = async (vendor: string, query = '') =>
  request(new App([new SalesRoute()]).getServer())
    .get(`/sales/vendor${query}`)
    .set('Authorization', await signInAs(vendor, 'vendor'));

beforeAll(connectStockDb);
afterAll(disconnectStockDb);
beforeEach(async () => {
  await clearStockDb();
  await seedStockedCandy('mint', 9, 'vendor-1');
  await seedStockedCandy('fudge', 4, 'vendor-1');
  await seedStockedCandy('toffee', 7, 'vendor-2');
});

describe('GET /sales/vendor', () => {
  it('counts only the vendor’s own items, and lists candies that sold nothing', async () => {
    await sale([mint(2), toffee(3)]);
    await sale([mint(1, 2.5)]);
    await sale([toffee(1)]);

    const res = await sales('vendor-1');

    expect(res.status).toBe(200);
    expect(res.body.map(({ daily, ...row }: { daily: number[] }) => row)).toEqual([
      { candy: 'mint', name: 'mint', unitsSold: 3, revenue: 6.5, onHand: 9 },
      { candy: 'fudge', name: 'fudge', unitsSold: 0, revenue: 0, onHand: 4 },
    ]);
  });

  it('shows a second vendor different figures', async () => {
    await sale([mint(2), toffee(3)]);

    const res = await sales('vendor-2');

    expect(res.body).toEqual([expect.objectContaining({ candy: 'toffee', unitsSold: 3, revenue: 15, onHand: 7 })]);
  });

  it('leaves out cancelled and refunded orders', async () => {
    await sale([mint(1)], new Date(), 'delivered');
    for (const status of ['cancelled', 'refund_pending', 'refunded']) await sale([mint(5)], new Date(), status);

    expect((await sales('vendor-1')).body[0]).toMatchObject({ unitsSold: 1 });
  });

  it('filters totals by whole days, inclusive', async () => {
    await sale([mint(1)], new Date('2026-03-01T00:00:00.000Z'));
    await sale([mint(2)], new Date('2026-03-02T23:59:59.999Z'));
    await sale([mint(4)], new Date('2026-03-03T00:00:00.000Z'));
    const units = async (query: string) => (await sales('vendor-1', query)).body[0].unitsSold;

    expect(await units('?from=2026-03-01&to=2026-03-02')).toBe(3);
    expect(await units('?from=2026-03-02')).toBe(6);
    expect(await units('?to=2026-03-01')).toBe(1);
    expect(await units('?from=2026-04-01')).toBe(0);
  });

  it('gives a 30 day trend that the date filter does not narrow', async () => {
    await sale([mint(3)]);
    await sale([mint(2)], daysAgo(29));
    await sale([mint(9)], daysAgo(31));

    const [row] = (await sales('vendor-1', `?from=${dayOf(daysAgo(0))}`)).body;

    expect(row.daily).toHaveLength(30);
    expect(row.daily[29]).toBe(3);
    expect(row.daily[0]).toBe(2);
    expect(row.daily.reduce((a: number, b: number) => a + b)).toBe(5);
  });

  it.each(['?from=yesterday', '?from=2026-02-30', '?from=2026-03-02&to=2026-03-01'])('rejects %s', async query => {
    expect((await sales('vendor-1', query)).status).toBe(400);
  });

  it('is for vendors only', async () => {
    const app = new App([new SalesRoute()]).getServer();

    for (const role of ['user', 'admin'] as const) {
      const res = await request(app)
        .get('/sales/vendor')
        .set('Authorization', await signInAs(`${role}-1`, role));
      expect(res.status).toBe(401);
    }
  });
});

describe('vendor on order items', () => {
  it('is taken from the catalog at checkout, whatever the client sends', async () => {
    mockRetrieve.mockResolvedValue({ status: 'succeeded', amount: 200 });
    const req = checkoutReq('mint', 1, 'pi_vendor');
    req.body.items = [{ ...item('mint', 1), vendorId: 'vendor-2' }];

    await run(new OrderController().confirmAndCreate, req);

    expect((await OrderModel.findOne({ paymentId: 'pi_vendor' }))?.items[0].vendorId).toBe('vendor-1');
  });

  it('is backfilled on older orders, once', async () => {
    await OrderModel.collection.insertMany([
      {
        items: [
          { candy: 'mint', qty: 1 },
          { candy: 'toffee', qty: 1 },
        ],
        paymentId: 'pi_old',
      },
      { items: [{ candy: 'gone', qty: 1 }], paymentId: 'pi_gone' },
      { items: [{ candy: 'mint', qty: 1, vendorId: 'kept' }], paymentId: 'pi_new', _id: new mongoose.Types.ObjectId() },
    ]);

    expect(await backfillOrderItemVendor()).toEqual({ updated: 1, unknown: 1 });
    expect(await backfillOrderItemVendor()).toEqual({ updated: 0, unknown: 1 });

    const old = await OrderModel.collection.findOne({ paymentId: 'pi_old' });
    expect(old?.items.map((i: { vendorId: string }) => i.vendorId)).toEqual(['vendor-1', 'vendor-2']);
    expect((await OrderModel.collection.findOne({ paymentId: 'pi_new' }))?.items[0].vendorId).toBe('kept');
  });
});
