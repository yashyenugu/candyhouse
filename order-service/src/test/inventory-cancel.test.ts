import { OrderController } from '@/controllers/order.controller';
import InventoryModel from '@/models/inventory.model';
import StockLedgerModel from '@/models/stock-ledger.model';
import {
  buyer,
  checkoutReq,
  clearStockDb,
  connectStockDb,
  disconnectStockDb,
  inventoryEvents,
  ledgerSum,
  onHandOf,
  run,
  seedStockedCandy,
} from './helpers/stock-db';

const mockRetrieve = jest.fn();
jest.mock('stripe', () => jest.fn().mockImplementation(() => ({ paymentIntents: { retrieve: mockRetrieve }, refunds: { create: jest.fn() } })));

const controller = new OrderController();

beforeAll(connectStockDb);
afterAll(disconnectStockDb);
beforeEach(async () => {
  mockRetrieve.mockResolvedValue({ status: 'succeeded', amount: 400 });
  await clearStockDb();
});

const buy = async (qty: number) => {
  const { res } = await run(controller.confirmAndCreate, checkoutReq('c1', qty));
  return String(res.send.mock.calls[0][0]._id);
};
const cancel = (id: string) => run(controller.cancel, { user: buyer, params: { id } });

describe('cancelling an order', () => {
  it('returns the stock and records it', async () => {
    await seedStockedCandy('c1', 5);
    const id = await buy(2);

    const { next } = await cancel(id);

    expect(next).not.toHaveBeenCalled();
    expect(await onHandOf('c1')).toBe(5);
    const returned = await StockLedgerModel.findOne({ type: 'returned' });
    expect(returned).toMatchObject({ candyId: 'c1', delta: 2, refType: 'order', refId: id });
    expect(await ledgerSum('c1')).toBe(5);
    expect((await inventoryEvents())[1]).toMatchObject({ delta: 2, onHand: 5, version: 2 });
  });

  it('returns stock only once', async () => {
    await seedStockedCandy('c1', 5);
    const id = await buy(2);
    await cancel(id);

    const { next } = await cancel(id);

    expect(next).toHaveBeenCalledWith(expect.objectContaining({ status: 400 }));
    expect(await onHandOf('c1')).toBe(5);
  });

  it('recreates a missing inventory row rather than losing the returned stock', async () => {
    await seedStockedCandy('c1', 5);
    const id = await buy(2);
    await InventoryModel.deleteMany({});

    await cancel(id);

    expect(await InventoryModel.findOne({ candyId: 'c1' })).toMatchObject({ onHand: 2, vendorId: 'vendor-1' });
  });
});
