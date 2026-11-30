import OrderModel from '@/models/order.model';
import PaymentOutcomeModel from '@/models/payment-outcome.model';
import StockLedgerModel from '@/models/stock-ledger.model';
import { refundsFailed } from '@/lib/business-metrics';
import { retryDueRefunds } from '@/services/checkout-refunds';
import { seedOrder, signInCustomer } from './helpers/order-api';
import { stripeMock } from './helpers/stripe-mock';
import { signedWebhook } from './helpers/webhook-api';
import { clearStockDb, connectStockDb, disconnectStockDb, ledgerSum, onHandOf, seedStockedCandy } from './helpers/stock-db';

jest.mock('@config', () => ({ SECRET_KEY: 'test-secret', LOG_FORMAT: 'dev', ORIGIN: '*', NODE_ENV: 'test' }));
jest.mock('stripe', () => require('./helpers/stripe-mock').stripeModule);

let userId: string;

beforeAll(connectStockDb);
afterAll(disconnectStockDb);
beforeEach(async () => {
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test_fixture';
  stripeMock.refund.mockReset();
  refundsFailed.reset();
  await clearStockDb();
  await seedStockedCandy('mint', 5);
  userId = (await signInCustomer()).id;
});

const failed = (paymentId: string, { eventId = 'evt_failed', type = 'refund.failed', status = 'failed', created = 2000 } = {}) =>
  signedWebhook({
    id: eventId,
    type,
    created,
    data: { object: { id: 're_1', payment_intent: paymentId, status, failure_reason: 'expired_or_canceled_card' } },
  });
const refunded = (paymentId: string, eventId: string, created: number) =>
  signedWebhook({ id: eventId, type: 'charge.refunded', created, data: { object: { id: 'ch_1', payment_intent: paymentId, refunded: true } } });

const seeded = async (status: string) => {
  const id = await seedOrder(userId, status);
  const paymentId = (await OrderModel.findById(id))?.paymentId as string;
  return { id, paymentId };
};
const failureCount = async () => (await refundsFailed.get()).values[0]?.value ?? 0;

describe('a refund that fails after Stripe accepted it', () => {
  it.each(['cancelled', 'refund_pending', 'refunded'])('leaves a %s order waiting for its refund, with a trace', async status => {
    const { id, paymentId } = await seeded(status);
    const stock = await onHandOf('mint');
    const ledger = await ledgerSum('mint');

    expect((await failed(paymentId)).body).toMatchObject({ result: 'processed' });

    const order = await OrderModel.findById(id);
    expect(order).toMatchObject({ status: 'refund_pending' });
    expect(order?.refundFailedAt).toEqual(new Date(2000 * 1000));
    expect(await StockLedgerModel.countDocuments({ type: 'refund_failed', refId: id })).toBe(1);
    expect(await onHandOf('mint')).toBe(stock);
    expect(await ledgerSum('mint')).toBe(ledger);
    expect(await failureCount()).toBe(1);
  });

  it('is recorded once however many events describe it', async () => {
    const { id, paymentId } = await seeded('refunded');

    await failed(paymentId);
    await failed(paymentId, { eventId: 'evt_2', type: 'refund.updated' });
    await failed(paymentId, { eventId: 'evt_3', type: 'charge.refund.updated' });

    expect(await StockLedgerModel.countDocuments({ type: 'refund_failed', refId: id })).toBe(1);
    expect(await failureCount()).toBe(1);
  });

  it('is not undone by an earlier success delivered late, but a later one counts', async () => {
    const { id, paymentId } = await seeded('refund_pending');
    await failed(paymentId);

    await refunded(paymentId, 'evt_old', 1000);
    expect((await OrderModel.findById(id))?.status).toBe('refund_pending');

    await refunded(paymentId, 'evt_new', 3000);
    expect((await OrderModel.findById(id))?.status).toBe('refunded');
  });

  it('ignores updates for refunds that have not failed', async () => {
    const { id, paymentId } = await seeded('refunded');

    expect((await failed(paymentId, { type: 'refund.updated', status: 'succeeded' })).body).toMatchObject({ result: 'ignored' });

    expect((await OrderModel.findById(id))?.status).toBe('refunded');
  });

  it('is recorded for a refused checkout and not retried', async () => {
    await PaymentOutcomeModel.create({ _id: 'pi_refused', kind: 'refund', userId, reason: 'r', httpStatus: 400, retryAt: new Date() });

    await failed('pi_refused');

    expect((await PaymentOutcomeModel.findById('pi_refused'))?.refundFailedAt).toBeInstanceOf(Date);
    expect(await retryDueRefunds(new Date(Date.now() + 7200000))).toBe(0);
    expect(await failureCount()).toBe(1);
  });

  it('is ignored for a payment this service knows nothing about', async () => {
    await failed('pi_unknown');

    expect(await failureCount()).toBe(0);
  });
});
