import { OrderController } from '@/controllers/order.controller';
import CandyModel from '@/models/candy.model';
import InventoryModel from '@/models/inventory.model';
import OrderModel from '@/models/order.model';
import PaymentOutcomeModel from '@/models/payment-outcome.model';
import { retryDueRefunds } from '@/services/checkout-refunds';
import { startRefundRetries, stopRefundRetries } from '@/workers/refund-retry';
import { orderApi, signInCustomer } from './helpers/order-api';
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

beforeAll(async () => {
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test';
  await connectStockDb();
});
afterAll(disconnectStockDb);
beforeEach(async () => {
  stripeMock.retrieve.mockReset();
  stripeMock.refund.mockReset().mockResolvedValue({ id: 're_1' });
  await clearStockDb();
  await seedStockedCandy('mint', 1);
});

const paid = (qty: number, userId: unknown = buyerId) => stripeMock.retrieve.mockResolvedValue(paidIntent(userId, [item('mint', qty)]));
const confirm = (qty: number, paymentIntentId = 'pi_1', user: object = buyer) =>
  run(controller.confirmAndCreate, { user, body: { paymentIntentId, address: 'a', items: [item('mint', qty)] } });
const errorOf = (result: Awaited<ReturnType<typeof confirm>>) => result.next.mock.calls[0]?.[0];
const outcomeOf = (paymentId = 'pi_1') => PaymentOutcomeModel.findById(paymentId);
const restock = (onHand: number) => InventoryModel.updateOne({ candyId: 'mint' }, { onHand });
const soldOutRefusal = async () => {
  paid(2);
  return confirm(2);
};
const later = (ms: number) => new Date(Date.now() + ms);

describe('a paid order that is refused', () => {
  it('is refunded when there is not enough stock', async () => {
    const result = await soldOutRefusal();

    expect(errorOf(result)).toMatchObject({
      status: 400,
      message: 'Insufficient stock for mint: only 1 left. Your payment is being refunded.',
      refund: 'started',
    });
    expect(stripeMock.refund).toHaveBeenCalledTimes(1);
    expect(stripeMock.refund).toHaveBeenCalledWith({ payment_intent: 'pi_1' });
    expect(await OrderModel.countDocuments()).toBe(0);
    expect(await onHandOf('mint')).toBe(1);
    const outcome = await outcomeOf();
    expect(outcome).toMatchObject({ kind: 'refund', userId: String(buyerId) });
    expect(outcome?.refundStartedAt).toBeInstanceOf(Date);
    expect(outcome?.retryAt).toBeUndefined();
  });

  it('is refunded when the items do not match what was paid for', async () => {
    paid(1);

    const result = await confirm(2);

    expect(errorOf(result)).toMatchObject({ status: 400, message: 'These items do not match what was paid for. Your payment is being refunded.' });
    expect(stripeMock.refund).toHaveBeenCalledWith({ payment_intent: 'pi_1' });
  });

  it('is refunded when a candy has been removed', async () => {
    paid(1);
    await CandyModel.deleteMany({});

    const result = await confirm(1);

    expect(errorOf(result)).toMatchObject({ status: 400, refund: 'started' });
    expect(stripeMock.refund).toHaveBeenCalledTimes(1);
  });

  it('cannot be placed afterwards, even once the stock is back, and is not refunded twice', async () => {
    await soldOutRefusal();
    await restock(10);

    const again = await confirm(2);

    expect(errorOf(again)).toMatchObject({ status: 400, message: 'Insufficient stock for mint: only 1 left. Your payment is being refunded.' });
    expect(await OrderModel.countDocuments()).toBe(0);
    expect(await onHandOf('mint')).toBe(10);
    expect(stripeMock.refund).toHaveBeenCalledTimes(1);
  });

  it('tells the client about the refund in the response', async () => {
    const { token, id } = await signInCustomer();
    paid(2, id);

    const res = await orderApi()
      .post('/order/confirm')
      .set('Authorization', token)
      .send({ paymentIntentId: 'pi_1', address: 'a', items: [item('mint', 2)] });

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ message: 'Insufficient stock for mint: only 1 left. Your payment is being refunded.', refund: 'started' });
  });
});

describe('payments that are left alone', () => {
  const expectNoRefund = async () => {
    expect(stripeMock.refund).not.toHaveBeenCalled();
    expect(await PaymentOutcomeModel.countDocuments({ kind: 'refund' })).toBe(0);
  };

  it('one that produced an order, even when it is confirmed again with other items', async () => {
    paid(1);
    await confirm(1);

    const again = await confirm(5);

    expect(again.next).not.toHaveBeenCalled();
    expect(again.res.send).toHaveBeenCalledWith(expect.objectContaining({ paymentId: 'pi_1' }));
    expect(await outcomeOf()).toMatchObject({ kind: 'order' });
    await expectNoRefund();
  });

  it('one whose order was placed before outcomes were recorded', async () => {
    paid(1);
    await OrderModel.create({ user: buyerId, items: [item('mint', 1)], address: 'a', price: 2, paymentId: 'pi_1' });

    const again = await confirm(5);

    expect(again.next).not.toHaveBeenCalled();
    await expectNoRefund();
  });

  it("another customer's", async () => {
    paid(2);

    const result = await confirm(2, 'pi_1', { _id: 'someone-else', role: 'user' });

    expect(errorOf(result)).toMatchObject({ status: 404 });
    await expectNoRefund();
  });

  it('one that has not succeeded', async () => {
    stripeMock.retrieve.mockResolvedValue({ status: 'processing', amount: 400, metadata: { userId: String(buyerId) } });

    const result = await confirm(2);

    expect(result.res.status).toHaveBeenCalledWith(400);
    await expectNoRefund();
  });

  it('one whose confirm failed for a passing reason, so a retry places the order', async () => {
    paid(1);
    const create = jest.spyOn(OrderModel, 'create').mockRejectedValueOnce(new Error('connection lost'));

    const failed = await confirm(1);
    create.mockRestore();

    expect(errorOf(failed)).toMatchObject({ message: 'connection lost' });
    await expectNoRefund();
    expect((await confirm(1)).next).not.toHaveBeenCalled();
    expect(await OrderModel.countDocuments()).toBe(1);
  });
});

describe('one payment confirmed several times at once', () => {
  it('returns the same order to each, without a refund, when it takes the last unit', async () => {
    for (let round = 0; round < 5; round++) {
      await restock(1);
      paid(1);

      const results = await Promise.all([1, 2, 3, 4].map(() => confirm(1, `pi_${round}`)));

      expect(results.flatMap(r => r.next.mock.calls)).toEqual([]);
      expect(await OrderModel.countDocuments({ paymentId: `pi_${round}` })).toBe(1);
    }
    expect(stripeMock.refund).not.toHaveBeenCalled();
  }, 60000);

  it('ends with an order or a refund, never both, when only some requests are acceptable', async () => {
    const refunded = () => stripeMock.refund.mock.calls.map(([args]) => args.payment_intent);
    for (let round = 0; round < 10; round++) {
      const paymentId = `pi_${round}`;
      await restock(1);
      paid(1);

      // The right items and the wrong ones, in both orders.
      await Promise.all((round % 2 ? [1, 2, 1, 2] : [2, 1, 2, 1]).map(qty => confirm(qty, paymentId)));

      const orders = await OrderModel.countDocuments({ paymentId });
      expect([orders, refunded().includes(paymentId) ? 1 : 0].sort()).toEqual([0, 1]);
      expect((await outcomeOf(paymentId))?.kind).toBe(orders ? 'order' : 'refund');
      expect(await onHandOf('mint')).toBe(orders ? 0 : 1);
    }
  }, 60000);
});

describe('a refund Stripe does not accept at once', () => {
  const failRefund = () => stripeMock.refund.mockRejectedValueOnce(Object.assign(new Error('card network down'), { type: 'StripeCardError' }));

  it('is reported as pending and sent again later', async () => {
    failRefund();

    const result = await soldOutRefusal();

    expect(errorOf(result)).toMatchObject({
      message: 'Insufficient stock for mint: only 1 left. Your payment will be refunded automatically.',
      refund: 'pending',
    });
    expect(await outcomeOf()).toMatchObject({ attempts: 1 });
    expect(await retryDueRefunds()).toBe(0);

    expect(await retryDueRefunds(later(31000))).toBe(1);

    expect(stripeMock.refund).toHaveBeenCalledTimes(2);
    const outcome = await outcomeOf();
    expect(outcome?.refundStartedAt).toBeInstanceOf(Date);
    expect(outcome?.retryAt).toBeUndefined();
    expect(await retryDueRefunds(later(7200000))).toBe(0);
  });

  it('is retried by the next confirm', async () => {
    failRefund();
    await soldOutRefusal();

    const again = await confirm(2);

    expect(errorOf(again)).toMatchObject({ refund: 'started' });
    expect(stripeMock.refund).toHaveBeenCalledTimes(2);
  });

  it('waits longer after each failure', async () => {
    stripeMock.refund.mockRejectedValue(Object.assign(new Error('refused'), { type: 'StripeInvalidRequestError' }));
    await soldOutRefusal();
    const waits: number[] = [];

    let now = later(31000);
    for (let attempt = 0; attempt < 10; attempt++) {
      await retryDueRefunds(now);
      const retryAt = (await outcomeOf())?.retryAt as Date;
      waits.push((retryAt.getTime() - now.getTime()) / 1000);
      now = retryAt;
    }

    expect(waits).toEqual([60, 120, 240, 480, 960, 1920, 3600, 3600, 3600, 3600]);
  });

  it('counts as done if Stripe says the charge is already refunded', async () => {
    stripeMock.refund.mockRejectedValue(Object.assign(new Error('already'), { code: 'charge_already_refunded' }));

    const result = await soldOutRefusal();

    expect(errorOf(result)).toMatchObject({ refund: 'started' });
    expect((await outcomeOf())?.retryAt).toBeUndefined();
  });

  it('stops being retried once Stripe reports the money refunded', async () => {
    failRefund();
    await soldOutRefusal();

    const res = await signedWebhook({
      id: 'evt_1',
      type: 'charge.refunded',
      data: { object: { id: 'ch_1', payment_intent: 'pi_1', refunded: true } },
    });

    expect(res.body).toMatchObject({ result: 'processed' });
    const outcome = await outcomeOf();
    expect(outcome?.refundStartedAt).toBeInstanceOf(Date);
    expect(outcome?.retryAt).toBeUndefined();
  });

  it('is sent by the background worker when the request never got to it', async () => {
    await PaymentOutcomeModel.create({ _id: 'pi_orphan', kind: 'refund', userId: 'u', reason: 'r', httpStatus: 400, retryAt: new Date() });

    startRefundRetries(20);
    try {
      for (let i = 0; i < 100 && !(await outcomeOf('pi_orphan'))?.refundStartedAt; i++) await new Promise(r => setTimeout(r, 20));
    } finally {
      await stopRefundRetries();
    }

    expect(stripeMock.refund).toHaveBeenCalledWith({ payment_intent: 'pi_orphan' });
    expect((await outcomeOf('pi_orphan'))?.refundStartedAt).toBeInstanceOf(Date);
  });
});
