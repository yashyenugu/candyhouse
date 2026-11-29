import OrderModel from '@/models/order.model';
import ProcessedStripeEventModel from '@/models/processed-stripe-event.model';
import { seedOrder, signInCustomer } from './helpers/order-api';
import { stripeMock } from './helpers/stripe-mock';
import { signedWebhook } from './helpers/webhook-api';
import { clearStockDb, connectStockDb, disconnectStockDb, onHandOf, seedStockedCandy } from './helpers/stock-db';

jest.mock('@config', () => ({ SECRET_KEY: 'test-secret', LOG_FORMAT: 'dev', ORIGIN: '*', NODE_ENV: 'test' }));
jest.mock('stripe', () => require('./helpers/stripe-mock').stripeModule);

let userId: string;

beforeAll(async () => {
  await connectStockDb();
  await ProcessedStripeEventModel.init();
});
afterAll(disconnectStockDb);
beforeEach(async () => {
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test_fixture';
  stripeMock.retrieve.mockReset().mockResolvedValue({ status: 'requires_payment_method' });
  stripeMock.refund.mockReset();
  await clearStockDb();
  await ProcessedStripeEventModel.deleteMany({});
  await seedStockedCandy('mint', 5);
  userId = (await signInCustomer()).id;
});

const failed = async (orderId: string, eventId = 'evt_fail') => {
  const paymentId = (await OrderModel.findById(orderId))?.paymentId;
  return signedWebhook({ id: eventId, type: 'payment_intent.payment_failed', data: { object: { id: paymentId } } });
};
const statusOf = async (id: string) => (await OrderModel.findById(id))?.status;

describe('payment_intent.payment_failed', () => {
  it.each(['placed', 'pending'])('cancels and restocks a %s order, without a refund', async status => {
    const id = await seedOrder(userId, status);

    expect((await failed(id)).body.result).toBe('processed');

    expect(await statusOf(id)).toBe('cancelled');
    expect(await onHandOf('mint')).toBe(7);
    expect(stripeMock.refund).not.toHaveBeenCalled();
  });

  it('restocks once when delivered many times at the same moment', async () => {
    const id = await seedOrder(userId, 'placed');

    const results = await Promise.all([1, 2, 3, 4, 5].map(() => failed(id)));

    expect(results.every(r => r.status === 200)).toBe(true);
    expect(await onHandOf('mint')).toBe(7);
  }, 60000);

  it('ignores a stale failure for a payment that has since succeeded', async () => {
    const id = await seedOrder(userId, 'placed');
    stripeMock.retrieve.mockResolvedValue({ status: 'succeeded' });

    expect((await failed(id)).body.result).toBe('ignored');

    expect(await statusOf(id)).toBe('placed');
    expect(await onHandOf('mint')).toBe(5);
  });

  it.each(['packed', 'shipped', 'cancelled'])('leaves a %s order alone', async status => {
    const id = await seedOrder(userId, status);

    await failed(id);

    expect(await statusOf(id)).toBe(status);
    expect(await onHandOf('mint')).toBe(5);
  });

  it('answers 200 for a payment with no order', async () => {
    const res = await signedWebhook({ id: 'evt_x', type: 'payment_intent.payment_failed', data: { object: { id: 'pi_unknown' } } });

    expect(res.body.result).toBe('ignored');
  });

  it('answers 500 and records nothing when Stripe cannot be reached, so the retry works', async () => {
    const id = await seedOrder(userId, 'placed');
    stripeMock.retrieve.mockRejectedValueOnce(new Error('network'));

    expect((await failed(id)).status).toBe(500);
    expect(await ProcessedStripeEventModel.countDocuments()).toBe(0);

    expect((await failed(id)).body.result).toBe('processed');
  });
});
