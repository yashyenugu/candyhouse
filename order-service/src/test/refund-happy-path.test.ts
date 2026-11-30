import OrderModel from '@/models/order.model';
import StockLedgerModel from '@/models/stock-ledger.model';
import { orderApi, seedOrder, signInCustomer } from './helpers/order-api';
import { signInAs } from './helpers/shipment-api';
import { stripeMock } from './helpers/stripe-mock';
import { signedWebhook } from './helpers/webhook-api';
import { clearStockDb, connectStockDb, disconnectStockDb, ledgerSum, onHandOf, seedStockedCandy } from './helpers/stock-db';

jest.mock('@config', () => ({ SECRET_KEY: 'test-secret', LOG_FORMAT: 'dev', ORIGIN: '*', NODE_ENV: 'test' }));
jest.mock('stripe', () => require('./helpers/stripe-mock').stripeModule);

let customer: { token: string; id: string };
let admin: string;

beforeAll(connectStockDb);
afterAll(disconnectStockDb);
beforeEach(async () => {
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test_fixture';
  stripeMock.refund.mockReset().mockResolvedValue({ id: 're_1' });
  await clearStockDb();
  await seedStockedCandy('mint', 5);
  customer = await signInCustomer();
  admin = await signInAs('admin-1', 'admin');
});

const cancel = (id: string) => orderApi().patch(`/order/${id}/cancel`).set('Authorization', customer.token);
const statusOf = async (id: string) => (await OrderModel.findById(id))?.status;
const paymentOf = async (id: string) => (await OrderModel.findById(id))?.paymentId;
const refunded = (paymentId: string | undefined, eventId = 'evt_ref', full = true) =>
  signedWebhook({ id: eventId, type: 'charge.refunded', data: { object: { id: 'ch_1', payment_intent: paymentId, refunded: full } } });

describe('refund on cancel', () => {
  it('cancels, restocks, starts a refund, and the webhook finishes it', async () => {
    const id = await seedOrder(customer.id, 'placed');
    const paymentId = await paymentOf(id);

    const res = await cancel(id);

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('refund_pending');
    expect(stripeMock.refund).toHaveBeenCalledWith({ payment_intent: paymentId });
    expect(await onHandOf('mint')).toBe(7);

    expect((await refunded(paymentId)).body.result).toBe('processed');
    expect(await statusOf(id)).toBe('refunded');
  });

  it('processes a repeated webhook once', async () => {
    const id = await seedOrder(customer.id, 'placed');
    await cancel(id);
    const paymentId = await paymentOf(id);
    await refunded(paymentId);
    await OrderModel.updateOne({ _id: id }, { status: 'refund_pending' });

    expect((await refunded(paymentId)).body.result).toBe('duplicate');
    expect(await statusOf(id)).toBe('refund_pending');
  });

  it('leaves the order pending after a partial refund', async () => {
    const id = await seedOrder(customer.id, 'placed');
    await cancel(id);

    await refunded(await paymentOf(id), 'evt_partial', false);

    expect(await statusOf(id)).toBe('refund_pending');
  });

  it('does not overwrite "refunded" when the webhook beats the status update', async () => {
    const id = await seedOrder(customer.id, 'placed');
    const paymentId = await paymentOf(id);
    stripeMock.refund.mockImplementation(async () => {
      await refunded(paymentId);
      return { id: 're_1' };
    });

    await cancel(id);

    expect(await statusOf(id)).toBe('refunded');
  });

  it('keeps the cancellation and records it when Stripe refuses, and an admin can retry', async () => {
    const id = await seedOrder(customer.id, 'placed');
    stripeMock.refund.mockRejectedValueOnce(new Error('stripe is down'));

    const res = await cancel(id);

    expect(res.status).toBe(500);
    expect(res.body.message).toContain('refund could not be started');
    expect(await statusOf(id)).toBe('cancelled');
    expect(await onHandOf('mint')).toBe(7);
    expect(await StockLedgerModel.findOne({ type: 'refund_failed' })).toMatchObject({ candyId: 'mint', delta: 0, refId: id });
    expect(await ledgerSum('mint')).toBe(7);

    const retry = await orderApi().patch(`/order/${id}/status`).set('Authorization', admin).send({ to: 'refund_pending' });

    expect(retry.body.status).toBe('refund_pending');
    expect(await onHandOf('mint')).toBe(7);
  });

  it('marks the order refunded if Stripe says it already was', async () => {
    const id = await seedOrder(customer.id, 'placed');
    stripeMock.refund.mockRejectedValueOnce(Object.assign(new Error('done'), { code: 'charge_already_refunded' }));

    expect((await cancel(id)).body.status).toBe('refunded');
  });

  it('does not let a customer trigger the retry', async () => {
    const id = await seedOrder(customer.id, 'cancelled');

    const res = await orderApi().patch(`/order/${id}/status`).set('Authorization', customer.token).send({ to: 'refund_pending' });

    expect(res.status).toBe(403);
    expect(stripeMock.refund).not.toHaveBeenCalled();
  });
});
