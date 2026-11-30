import OrderModel from '@/models/order.model';
import StockLedgerModel from '@/models/stock-ledger.model';
import { migrateOrderStatus } from '@/scripts/migrate-order-status';
import { orderApi, seedOrder, signInCustomer } from './helpers/order-api';
import { signInAs } from './helpers/shipment-api';
import { clearStockDb, connectStockDb, disconnectStockDb, onHandOf, seedStockedCandy } from './helpers/stock-db';

jest.mock('@config', () => ({ SECRET_KEY: 'test-secret', LOG_FORMAT: 'dev', ORIGIN: '*', NODE_ENV: 'test' }));
jest.mock('stripe', () => require('./helpers/stripe-mock').stripeModule);

let admin: string;
let customer: { token: string; id: string };

beforeAll(connectStockDb);
afterAll(disconnectStockDb);
beforeEach(async () => {
  await clearStockDb();
  await seedStockedCandy('mint', 5);
  admin = await signInAs('admin-1', 'admin');
  customer = await signInCustomer();
});

const cancel = (token: string, id: string) => orderApi().patch(`/order/${id}/cancel`).set('Authorization', token);
const adminCancel = (id: string) => orderApi().patch(`/order/${id}/status`).set('Authorization', admin).send({ to: 'cancelled' });

describe('cancelling by status', () => {
  it.each(['placed', 'pending'])('lets the customer cancel a %s order and restocks', async status => {
    const id = await seedOrder(customer.id, status);

    expect((await cancel(customer.token, id)).body.status).toBe('refund_pending');
    expect(await onHandOf('mint')).toBe(7);
  });

  it('does not let the customer cancel a packed order, but an admin can and it restocks', async () => {
    const id = await seedOrder(customer.id, 'packed');

    expect((await cancel(customer.token, id)).status).toBe(403);
    expect(await onHandOf('mint')).toBe(5);

    expect((await adminCancel(id)).body.status).toBe('refund_pending');
    expect(await onHandOf('mint')).toBe(7);
  });

  it.each(['shipped', 'delivered'])('refuses to cancel a %s order for anyone', async status => {
    const id = await seedOrder(customer.id, status);

    expect((await cancel(customer.token, id)).status).toBe(400);
    expect((await adminCancel(id)).status).toBe(400);
    expect(await onHandOf('mint')).toBe(5);
  });

  it('restocks once when cancelled many times at the same moment', async () => {
    const id = await seedOrder(customer.id, 'placed');

    const results = await Promise.all([cancel(customer.token, id), adminCancel(id), cancel(customer.token, id), adminCancel(id)]);

    expect(results.filter(r => r.status === 200)).toHaveLength(1);
    expect(await onHandOf('mint')).toBe(7);
    expect(await StockLedgerModel.countDocuments({ type: 'returned' })).toBe(1);
  }, 60000);

  it('moves no stock on the refund steps', async () => {
    const id = await seedOrder(customer.id, 'cancelled');

    for (const to of ['refund_pending', 'refunded']) {
      await orderApi().patch(`/order/${id}/status`).set('Authorization', admin).send({ to });
    }

    expect((await OrderModel.findById(id))?.status).toBe('refunded');
    expect(await onHandOf('mint')).toBe(5);
  });
});

describe('migrateOrderStatus', () => {
  it('renames pending to placed, leaves the rest, and is safe to re-run', async () => {
    const pending = await seedOrder(customer.id, 'pending');
    const delivered = await seedOrder(customer.id, 'delivered');

    expect(await migrateOrderStatus()).toBe(1);
    expect(await migrateOrderStatus()).toBe(0);

    expect((await OrderModel.findById(pending))?.status).toBe('placed');
    expect((await OrderModel.findById(delivered))?.status).toBe('delivered');
  });
});
