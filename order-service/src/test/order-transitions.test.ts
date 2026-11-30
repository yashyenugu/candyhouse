import OrderModel from '@/models/order.model';
import { canTransition } from '@/services/order-status';
import { Status } from '@/utils/types/order';
import { orderApi, seedOrder, signInCustomer } from './helpers/order-api';
import { signInAs } from './helpers/shipment-api';
import { clearStockDb, connectStockDb, disconnectStockDb, onHandOf, seedStockedCandy } from './helpers/stock-db';

jest.mock('@config', () => ({ SECRET_KEY: 'test-secret', LOG_FORMAT: 'dev', ORIGIN: '*', NODE_ENV: 'test' }));
jest.mock('stripe', () => require('./helpers/stripe-mock').stripeModule);

const STATUSES = ['placed', 'packed', 'shipped', 'delivered', 'cancelled', 'refund_pending', 'refunded'];
// The whole table from the task, written out independently of the implementation.
const ADMIN_MOVES = [
  'placed>packed',
  'packed>shipped',
  'shipped>delivered',
  'placed>cancelled',
  'packed>cancelled',
  'cancelled>refund_pending',
  'refund_pending>refunded',
];
const CUSTOMER_MOVES = ['placed>cancelled'];

const expectedStatus = (from: string, to: string, role: string) => {
  if ((role === 'admin' ? ADMIN_MOVES : CUSTOMER_MOVES).includes(`${from}>${to}`)) return 200;
  // A move somebody may make, but not this role.
  return ADMIN_MOVES.includes(`${from}>${to}`) ? 403 : 400;
};

const matrix = STATUSES.flatMap(from => STATUSES.flatMap(to => ['admin', 'user'].map(role => [from, to, role] as const)));

let admin: string;
let customer: { token: string; id: string };

beforeAll(async () => {
  await connectStockDb();
  await clearStockDb();
  await seedStockedCandy('mint', 100);
  admin = await signInAs('admin-1', 'admin');
  customer = await signInCustomer();
});
afterAll(disconnectStockDb);

const move = (token: string, id: string, to: string, base = '/order') =>
  orderApi().patch(`${base}/${id}/status`).set('Authorization', token).send({ to });

describe('canTransition', () => {
  it.each(matrix)('%s -> %s as %s', (from, to, role) => {
    expect(canTransition(from, to, role)).toBe(expectedStatus(from, to, role) === 200);
  });
});

describe('PATCH /order/:id/status', () => {
  it.each(matrix)('%s -> %s as %s', async (from, to, role) => {
    const id = await seedOrder(customer.id, from);

    const res = await move(role === 'admin' ? admin : customer.token, id, to);

    const expected = expectedStatus(from, to, role);
    expect(res.status).toBe(expected);
    // Cancelling starts the refund straight away.
    const landsOn = to === 'cancelled' ? 'refund_pending' : to;
    expect((await OrderModel.findById(id))?.status).toBe(expected === 200 ? landsOn : from);
  });

  it('walks an order through all four forward states', async () => {
    const id = await seedOrder(customer.id, 'placed');

    for (const to of ['packed', 'shipped', 'delivered']) expect((await move(admin, id, to)).body.status).toBe(to);
  });

  it('treats a legacy pending order as placed, and also answers on /orders', async () => {
    const id = await seedOrder(customer.id, Status.Pending);

    const res = await move(admin, id, 'packed', '/orders');

    expect(res.body.status).toBe('packed');
  });

  it("hides another customer's order and refuses vendors", async () => {
    const id = await seedOrder(customer.id, 'placed');

    expect((await move((await signInCustomer('buyer-2')).token, id, 'cancelled')).status).toBe(404);
    expect((await move(await signInAs('vendor-9', 'vendor'), id, 'packed')).status).toBe(401);
    expect((await move(admin, id, 'pending')).status).toBe(400);
    expect((await move(admin, id, 'bogus')).status).toBe(400);
  });

  it('cannot change the status or items through the plain update route', async () => {
    const id = await seedOrder(customer.id, 'placed');
    const before = await onHandOf('mint');

    await orderApi().patch(`/order/${id}`).set('Authorization', admin).send({ status: 'delivered', items: [], address: 'new' });

    const order = await OrderModel.findById(id);
    expect(order).toMatchObject({ status: 'placed', address: 'new' });
    expect(order?.items).toHaveLength(1);
    expect(await onHandOf('mint')).toBe(before);
  });
});
