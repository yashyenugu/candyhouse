import { OrderController } from '@/controllers/order.controller';
import OrderModel from '@/models/order.model';
import OutboxModel from '@/models/outbox.model';
import StockLedgerModel from '@/models/stock-ledger.model';
import {
  checkoutReq,
  clearStockDb,
  connectStockDb,
  disconnectStockDb,
  inventoryEvents,
  item,
  ledgerSum,
  onHandOf,
  retrievePaid,
  run,
  seedStockedCandy,
} from './helpers/stock-db';

const mockRetrieve = jest.fn();
jest.mock('stripe', () => jest.fn().mockImplementation(() => ({ paymentIntents: { retrieve: mockRetrieve }, refunds: { create: jest.fn() } })));

const controller = new OrderController();

beforeAll(connectStockDb);
afterAll(disconnectStockDb);
beforeEach(async () => {
  mockRetrieve.mockImplementation(retrievePaid);
  await clearStockDb();
});

describe('selling stock', () => {
  it('decrements onHand and writes a ledger row and an inventory.changed event', async () => {
    await seedStockedCandy('c1', 5);

    const { res, next } = await run(controller.confirmAndCreate, checkoutReq('c1', 2));

    expect(next).not.toHaveBeenCalled();
    const order = res.send.mock.calls[0][0];
    expect(await onHandOf('c1')).toBe(3);
    const sale = await StockLedgerModel.findOne({ type: 'sold' });
    expect(sale).toMatchObject({ candyId: 'c1', delta: -2, refType: 'order', refId: String(order._id) });
    expect(await ledgerSum('c1')).toBe(3);
    expect(await inventoryEvents()).toEqual([expect.objectContaining({ key: 'c1', candyId: 'c1', delta: -2, onHand: 3, version: 1 })]);
  });

  it('adds up repeated lines for one candy and writes one event per candy', async () => {
    await seedStockedCandy('c1', 5);
    await seedStockedCandy('c2', 5);
    const req = checkoutReq('c1', 1);
    req.body.items = [item('c1', 1), item('c2', 1), item('c1', 2)];

    await run(controller.confirmAndCreate, req);

    expect(await onHandOf('c1')).toBe(2);
    expect(await onHandOf('c2')).toBe(4);
    expect(await inventoryEvents()).toHaveLength(2);
  });

  it('writes nothing at all when any item is short', async () => {
    await seedStockedCandy('c1', 5);
    await seedStockedCandy('c2', 1);
    const req = checkoutReq('c1', 1);
    req.body.items = [item('c1', 1), item('c2', 2)];

    const { next } = await run(controller.confirmAndCreate, req);

    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({ status: 400, message: 'Insufficient stock for c2: only 1 left. Your payment is being refunded.' }),
    );
    expect(await onHandOf('c1')).toBe(5);
    expect(await OrderModel.countDocuments()).toBe(0);
    expect(await OutboxModel.countDocuments()).toBe(0);
    expect(await StockLedgerModel.countDocuments({ type: 'sold' })).toBe(0);
  });

  it('does not sell twice when the same payment is confirmed again', async () => {
    await seedStockedCandy('c1', 5);

    await run(controller.confirmAndCreate, checkoutReq('c1', 2));
    await run(controller.confirmAndCreate, checkoutReq('c1', 2));

    expect(await onHandOf('c1')).toBe(3);
    expect(await StockLedgerModel.countDocuments({ type: 'sold' })).toBe(1);
    expect(await OutboxModel.countDocuments()).toBe(1);
  });
});
