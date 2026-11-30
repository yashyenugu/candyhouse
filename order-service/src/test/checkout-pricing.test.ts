import { OrderController } from '@/controllers/order.controller';
import CandyModel from '@/models/candy.model';
import OrderModel from '@/models/order.model';
import { cartDigest } from '@/services/cart';
import { buyer, clearStockDb, connectStockDb, disconnectStockDb, item, onHandOf, paidIntent, run, seedStockedCandy } from './helpers/stock-db';
import { stripeMock } from './helpers/stripe-mock';

jest.mock('stripe', () => require('./helpers/stripe-mock').stripeModule);

const controller = new OrderController();

beforeAll(connectStockDb);
afterAll(disconnectStockDb);
beforeEach(async () => {
  stripeMock.createIntent.mockReset().mockResolvedValue({ client_secret: 'cs_test' });
  stripeMock.retrieve.mockReset();
  await clearStockDb();
  // Both cost 2.
  await seedStockedCandy('mint', 5);
  await seedStockedCandy('fudge', 5);
});

const start = (items: object[]) => run(controller.create, { user: buyer, body: { address: 'a', items } });
const confirm = (items: object[], user: object = buyer) =>
  run(controller.confirmAndCreate, { user, body: { paymentIntentId: 'pi_1', address: 'a', items } });
const paid = (lines = [item('mint', 2)]) => stripeMock.retrieve.mockResolvedValue(paidIntent(buyer._id, lines));

const expectNothingSold = async () => {
  expect(await OrderModel.countDocuments()).toBe(0);
  expect(await onHandOf('mint')).toBe(5);
  expect(await onHandOf('fudge')).toBe(5);
};

describe('starting a payment', () => {
  it('charges the catalog price and records the cart on the payment', async () => {
    const items = [item('mint', 2), item('fudge', 1)];

    await start(items);

    expect(stripeMock.createIntent).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 600, metadata: expect.objectContaining({ userId: String(buyer._id), cart: cartDigest(items) }) }),
    );
  });

  it.each([0.01, 3])('refuses a cart showing %s for a candy that costs 2', async price => {
    const { next } = await start([{ ...item('mint', 2), price }]);

    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({ status: 409, message: 'The price of mint is now $2.00. Remove it from your cart and add it again.' }),
    );
    expect(stripeMock.createIntent).not.toHaveBeenCalled();
  });
});

describe('confirming a payment', () => {
  it.each([
    ['more units', [item('mint', 5)]],
    ['another candy', [item('fudge', 2)]],
    ['an extra line', [item('mint', 2), item('fudge', 1)]],
    ['a lower price', [{ ...item('mint', 2), price: 1 }]],
  ])('refuses %s than was paid for', async (_, items) => {
    paid();

    const { next } = await confirm(items);

    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({ status: 400, message: expect.stringContaining('These items do not match what was paid for') }),
    );
    await expectNothingSold();
  });

  it('refuses prices moved between lines, even when the total is the same', async () => {
    paid([item('mint', 1), item('fudge', 1)]);

    const { next } = await confirm([
      { ...item('mint', 1), price: 3 },
      { ...item('fudge', 1), price: 1 },
    ]);

    expect(next).toHaveBeenCalledWith(expect.objectContaining({ status: 400 }));
    await expectNothingSold();
  });

  it('accepts the paid lines in any order', async () => {
    paid([item('mint', 2), item('fudge', 1)]);

    const { next } = await confirm([item('fudge', 1), item('mint', 2)]);

    expect(next).not.toHaveBeenCalled();
    expect(await onHandOf('mint')).toBe(3);
  });

  it('keeps the paid price when the catalog price changed after payment', async () => {
    paid();
    await CandyModel.updateOne({ appId: 'mint' }, { price: 9 });

    const { next } = await confirm([item('mint', 2)]);

    expect(next).not.toHaveBeenCalled();
    expect(await OrderModel.findOne()).toMatchObject({ price: 4, items: [expect.objectContaining({ price: 2 })] });
  });

  it('takes the name, description and photo from the catalog', async () => {
    paid();

    await confirm([{ ...item('mint', 2), name: 'gold bar', description: 'heavy', photo: { url: 'elsewhere' } }]);

    const line = (await OrderModel.findOne())?.items[0];
    expect(line).toMatchObject({ name: 'mint', description: 'd' });
    expect(line?.photo?.url).toBe('u');
  });

  it('does not let another customer use or read the payment, before or after the order exists', async () => {
    paid();
    const other = { _id: 'someone-else', role: 'user' };

    const before = await confirm([item('mint', 2)], other);
    expect(before.next).toHaveBeenCalledWith(expect.objectContaining({ status: 404 }));
    await expectNothingSold();

    await confirm([item('mint', 2)]);
    const after = await confirm([item('mint', 2)], other);
    expect(after.next).toHaveBeenCalledWith(expect.objectContaining({ status: 404 }));
    expect(after.res.send).not.toHaveBeenCalled();
  });
});

describe('a payment started before carts were recorded', () => {
  const legacy = (amount: number) => stripeMock.retrieve.mockResolvedValue({ status: 'succeeded', amount, metadata: { userId: String(buyer._id) } });

  it('is accepted when the items cost exactly what was paid', async () => {
    legacy(400);

    const { next } = await confirm([item('mint', 2)]);

    expect(next).not.toHaveBeenCalled();
    expect(await onHandOf('mint')).toBe(3);
  });

  it.each([
    ['more is asked for than was paid', item('mint', 2), 400],
    ['the price differs from the catalog', { ...item('mint', 2), price: 1 }, 409],
  ])('is refused when %s', async (_, line, status) => {
    legacy(200);

    expect((await confirm([line])).next).toHaveBeenCalledWith(expect.objectContaining({ status }));
    await expectNothingSold();
  });
});
