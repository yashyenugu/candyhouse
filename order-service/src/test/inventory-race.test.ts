import { OrderController } from '@/controllers/order.controller';
import OrderModel from '@/models/order.model';
import StockLedgerModel from '@/models/stock-ledger.model';
import {
  checkoutReq,
  clearStockDb,
  connectStockDb,
  disconnectStockDb,
  inventoryEvents,
  ledgerSum,
  onHandOf,
  retrievePaid,
  run,
  seedStockedCandy,
} from './helpers/stock-db';

const mockRetrieve = jest.fn();
const mockRefund = jest.fn();
jest.mock('stripe', () => jest.fn().mockImplementation(() => ({ paymentIntents: { retrieve: mockRetrieve }, refunds: { create: mockRefund } })));

const controller = new OrderController();

beforeAll(connectStockDb);
afterAll(disconnectStockDb);
beforeEach(async () => {
  mockRetrieve.mockImplementation(retrievePaid);
  mockRefund.mockReset();
  await clearStockDb();
});

const race = (buyers: number) =>
  Promise.all(Array.from({ length: buyers }, (_, i) => run(controller.confirmAndCreate, checkoutReq('c1', 1, `pi_race_${i}`))));

describe('concurrent checkouts', () => {
  it('sells the last unit to exactly one of 25 buyers', async () => {
    await seedStockedCandy('c1', 1);

    const results = await race(25);

    const sold = results.filter(r => r.next.mock.calls.length === 0);
    const refused = results.filter(r => r.next.mock.calls[0]?.[0]?.status === 400);
    expect(sold).toHaveLength(1);
    expect(refused).toHaveLength(24);
    expect(await OrderModel.countDocuments()).toBe(1);
    expect(await onHandOf('c1')).toBe(0);
    expect(await ledgerSum('c1')).toBe(0);
    expect(await StockLedgerModel.countDocuments({ type: 'sold' })).toBe(1);
    // Everyone else paid and gets the money back; the buyer does not.
    const refunded = mockRefund.mock.calls.map(([args]) => args.payment_intent);
    expect(new Set(refunded).size).toBe(24);
    expect(refunded).not.toContain((await OrderModel.findOne())?.paymentId);
  }, 60000);

  it('keeps the ledger, the count and the event versions consistent when many succeed', async () => {
    await seedStockedCandy('c1', 10);

    const results = await race(20);

    expect(results.filter(r => r.next.mock.calls.length === 0)).toHaveLength(10);
    expect(await onHandOf('c1')).toBe(0);
    expect(await ledgerSum('c1')).toBe(0);
    const events = await inventoryEvents();
    expect(events.map(e => e.version)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(events.map(e => e.onHand)).toEqual([9, 8, 7, 6, 5, 4, 3, 2, 1, 0]);
  }, 60000);
});
