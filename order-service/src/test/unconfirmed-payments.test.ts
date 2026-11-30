import { OrderController } from '@/controllers/order.controller';
import AwaitingOrderModel from '@/models/awaiting-order.model';
import OrderModel from '@/models/order.model';
import PaymentOutcomeModel from '@/models/payment-outcome.model';
import { refundUnconfirmedPayments, retryDueRefunds } from '@/services/checkout-refunds';
import { startRefundRetries, stopRefundRetries } from '@/workers/refund-retry';
import {
  buyer,
  buyerId,
  clearStockDb,
  connectStockDb,
  disconnectStockDb,
  item,
  onHandOf,
  paidIntent,
  run,
  seedStockedCandy,
} from './helpers/stock-db';
import { stripeMock } from './helpers/stripe-mock';
import { signedWebhook } from './helpers/webhook-api';

jest.mock('stripe', () => require('./helpers/stripe-mock').stripeModule);
jest.mock('@config', () => ({ SECRET_KEY: 'test-secret', LOG_FORMAT: 'dev', ORIGIN: '*', NODE_ENV: 'test' }));

const controller = new OrderController();
const lines = [item('mint', 1)];

beforeAll(async () => {
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test';
  await connectStockDb();
});
afterAll(disconnectStockDb);
beforeEach(async () => {
  delete process.env.UNCONFIRMED_PAYMENT_REFUND_MINUTES;
  stripeMock.retrieve.mockReset().mockResolvedValue(paidIntent(buyerId, lines));
  stripeMock.refund.mockReset().mockResolvedValue({ id: 're_1' });
  await clearStockDb();
  await seedStockedCandy('mint', 5);
});

const succeeded = (paymentId = 'pi_1', metadata: Record<string, string> = paidIntent(buyerId, lines).metadata, eventId = `evt_${paymentId}`) =>
  signedWebhook({ id: eventId, type: 'payment_intent.succeeded', data: { object: { id: paymentId, status: 'succeeded', metadata } } });
const confirm = (paymentIntentId = 'pi_1') =>
  run(controller.confirmAndCreate, { user: buyer, body: { paymentIntentId, address: 'a', items: lines } });
const minutesFromNow = (minutes: number) => new Date(Date.now() + minutes * 60 * 1000);

describe('a payment that succeeds', () => {
  it('is given 30 minutes to be confirmed, then refunded once', async () => {
    expect((await succeeded()).body).toMatchObject({ result: 'processed' });

    expect(await refundUnconfirmedPayments(minutesFromNow(29))).toBe(0);
    expect(stripeMock.refund).not.toHaveBeenCalled();

    expect(await refundUnconfirmedPayments(minutesFromNow(31))).toBe(1);
    expect(await refundUnconfirmedPayments(minutesFromNow(32))).toBe(0);

    expect(stripeMock.refund).toHaveBeenCalledTimes(1);
    expect(stripeMock.refund).toHaveBeenCalledWith({ payment_intent: 'pi_1' });
    expect(await PaymentOutcomeModel.findById('pi_1')).toMatchObject({ kind: 'refund', userId: String(buyerId) });
    expect(await AwaitingOrderModel.countDocuments()).toBe(0);
  });

  it('cannot be confirmed after it has been refunded', async () => {
    await succeeded();
    await refundUnconfirmedPayments(minutesFromNow(31));

    const late = await confirm();

    expect(late.next.mock.calls[0][0]).toMatchObject({
      status: 409,
      message: 'No order was confirmed for this payment in time. Your payment is being refunded.',
      refund: 'started',
    });
    expect(await OrderModel.countDocuments()).toBe(0);
    expect(await onHandOf('mint')).toBe(5);
    expect(stripeMock.refund).toHaveBeenCalledTimes(1);
  });

  it('is left alone when it was confirmed', async () => {
    await confirm();
    await succeeded();

    await refundUnconfirmedPayments(minutesFromNow(31));

    expect(stripeMock.refund).not.toHaveBeenCalled();
    expect(await AwaitingOrderModel.countDocuments()).toBe(0);
    expect(await OrderModel.countDocuments()).toBe(1);
  });

  it('is left alone when its order predates recorded outcomes', async () => {
    await OrderModel.create({ user: buyerId, items: lines, address: 'a', price: 2, paymentId: 'pi_1' });
    await succeeded();

    await refundUnconfirmedPayments(minutesFromNow(31));

    expect(stripeMock.refund).not.toHaveBeenCalled();
  });

  it('keeps its first deadline when Stripe reports it again', async () => {
    await succeeded();
    const first = (await AwaitingOrderModel.findById('pi_1'))?.refundAt;

    expect((await succeeded('pi_1', undefined, 'evt_again')).body).toMatchObject({ result: 'processed' });
    expect((await succeeded()).body).toMatchObject({ result: 'duplicate' });

    expect((await AwaitingOrderModel.findById('pi_1'))?.refundAt).toEqual(first);
  });

  it.each([
    ['no metadata', {}],
    ["another product's metadata", { userId: 'u' }],
  ])('is ignored with %s: it was not started here', async (_name, metadata) => {
    expect((await succeeded('pi_other', metadata)).body).toMatchObject({ result: 'ignored' });

    expect(await AwaitingOrderModel.countDocuments()).toBe(0);
  });

  it('uses the configured time to confirm', async () => {
    process.env.UNCONFIRMED_PAYMENT_REFUND_MINUTES = '2';
    await succeeded();

    expect(await refundUnconfirmedPayments(minutesFromNow(1))).toBe(0);
    expect(await refundUnconfirmedPayments(minutesFromNow(3))).toBe(1);
  });

  it('retries a refund Stripe does not accept at once', async () => {
    stripeMock.refund.mockRejectedValueOnce(Object.assign(new Error('down'), { type: 'StripeCardError' }));
    await succeeded();

    await refundUnconfirmedPayments(minutesFromNow(31));
    expect((await PaymentOutcomeModel.findById('pi_1'))?.refundStartedAt).toBeUndefined();
    await retryDueRefunds(minutesFromNow(33));

    expect(stripeMock.refund).toHaveBeenCalledTimes(2);
    expect((await PaymentOutcomeModel.findById('pi_1'))?.refundStartedAt).toBeInstanceOf(Date);
  });

  it('ends with an order or a refund, never both, when the confirm arrives as the time runs out', async () => {
    for (let round = 0; round < 10; round++) {
      const paymentId = `pi_race_${round}`;
      await succeeded(paymentId);

      await Promise.all([confirm(paymentId), refundUnconfirmedPayments(minutesFromNow(31))]);

      const orders = await OrderModel.countDocuments({ paymentId });
      const refunds = stripeMock.refund.mock.calls.filter(([args]) => args.payment_intent === paymentId).length;
      expect([orders, Math.min(refunds, 1)].sort()).toEqual([0, 1]);
    }
  }, 60000);

  it('is picked up by the background worker', async () => {
    await AwaitingOrderModel.create({ _id: 'pi_1', userId: String(buyerId), refundAt: new Date() });

    startRefundRetries(20);
    try {
      for (let i = 0; i < 100 && stripeMock.refund.mock.calls.length === 0; i++) await new Promise(r => setTimeout(r, 20));
    } finally {
      await stopRefundRetries();
    }

    expect(stripeMock.refund).toHaveBeenCalledWith({ payment_intent: 'pi_1' });
  });
});
