import OutboxModel from '@/models/outbox.model';
import ShipmentModel from '@/models/shipment.model';
import StockLedgerModel from '@/models/stock-ledger.model';
import { api, signInAs } from './helpers/shipment-api';
import { clearStockDb, connectStockDb, disconnectStockDb, inventoryEvents, ledgerSum, onHandOf, seedStockedCandy } from './helpers/stock-db';

jest.mock('@config', () => ({ SECRET_KEY: 'test-secret', LOG_FORMAT: 'dev', ORIGIN: '*', NODE_ENV: 'test' }));

let admin: string;
let shipmentId: string;

beforeAll(connectStockDb);
afterAll(disconnectStockDb);
beforeEach(async () => {
  await clearStockDb();
  await seedStockedCandy('mint', 2, 'vendor-1');
  admin = await signInAs('admin-1', 'admin');
  shipmentId = String((await ShipmentModel.create({ candyId: 'mint', vendorId: 'vendor-1', expectedQty: 50 }))._id);
});

const receive = (body: object, id = shipmentId) => api().post(`/shipments/${id}/receive`).set('Authorization', admin).send(body);
const reject = (body: object, id = shipmentId) => api().post(`/shipments/${id}/reject`).set('Authorization', admin).send(body);

describe('POST /shipments/:id/receive', () => {
  it('adds the counted quantity to stock, with a ledger row and an event', async () => {
    const res = await receive({ receivedQty: 48, notes: 'two crushed' });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'received', receivedQty: 48, expectedQty: 50, notes: 'two crushed' });
    expect(await onHandOf('mint')).toBe(50);
    expect(await ledgerSum('mint')).toBe(50);
    expect(await StockLedgerModel.findOne({ type: 'received' })).toMatchObject({ delta: 48, refType: 'shipment', refId: shipmentId });
    expect(await inventoryEvents()).toEqual([expect.objectContaining({ candyId: 'mint', delta: 48, onHand: 50 })]);
  });

  it('cannot be received twice', async () => {
    await receive({ receivedQty: 48 });

    const res = await receive({ receivedQty: 48 });

    expect(res.status).toBe(400);
    expect(res.body.message).toBe('Shipment is already received');
    expect(await onHandOf('mint')).toBe(50);
    expect(await OutboxModel.countDocuments()).toBe(1);
  });

  it('moves stock once when received many times at the same moment', async () => {
    const results = await Promise.all(Array.from({ length: 8 }, () => receive({ receivedQty: 10 })));

    expect(results.filter(r => r.status === 200)).toHaveLength(1);
    expect(results.filter(r => r.status === 400)).toHaveLength(7);
    expect(await onHandOf('mint')).toBe(12);
    expect(await StockLedgerModel.countDocuments({ type: 'received' })).toBe(1);
  }, 60000);

  it('accepts a count of zero', async () => {
    expect((await receive({ receivedQty: 0 })).status).toBe(200);
    expect(await onHandOf('mint')).toBe(2);
  });

  it('answers 400 to a bad body or id and 404 to an unknown shipment', async () => {
    expect((await receive({ receivedQty: -1 })).status).toBe(400);
    expect((await receive({})).status).toBe(400);
    expect((await receive({ receivedQty: 1 }, 'abc')).status).toBe(400);
    expect((await receive({ receivedQty: 1 }, '0123456789abcdef01234567')).status).toBe(404);
    expect(await onHandOf('mint')).toBe(2);
  });
});

describe('POST /shipments/:id/reject', () => {
  it('rejects with a reason and moves no stock, after which it cannot be received', async () => {
    expect((await reject({})).status).toBe(400);

    const res = await reject({ notes: 'wrong product' });

    expect(res.body).toMatchObject({ status: 'rejected', notes: 'wrong product' });
    expect(await onHandOf('mint')).toBe(2);
    expect((await receive({ receivedQty: 5 })).status).toBe(400);
    expect(await OutboxModel.countDocuments()).toBe(0);
  });
});
