import { orderApi, signInCustomer } from './helpers/order-api';
import { signInAs } from './helpers/shipment-api';
import { clearStockDb, connectStockDb, disconnectStockDb } from './helpers/stock-db';

jest.mock('@config', () => ({ SECRET_KEY: 'test-secret', LOG_FORMAT: 'dev', ORIGIN: '*', NODE_ENV: 'test' }));
jest.mock('stripe', () => require('./helpers/stripe-mock').stripeModule);

beforeAll(connectStockDb);
afterAll(disconnectStockDb);
beforeEach(clearStockDb);

describe('an order id that cannot be one', () => {
  it.each(['undefined', 'abc', '0123456789abcdef0123456z'])('answers 400 for %s, not a server error', async id => {
    const customer = (await signInCustomer()).token;
    const admin = await signInAs('admin-1', 'admin');
    const api = orderApi();

    expect((await api.get(`/order/${id}`).set('Authorization', customer)).status).toBe(400);
    expect((await orderApi().patch(`/order/${id}/cancel`).set('Authorization', customer)).status).toBe(400);
    expect((await orderApi().patch(`/order/${id}/status`).set('Authorization', admin).send({ to: 'packed' })).status).toBe(400);
    expect((await orderApi().patch(`/order/${id}`).set('Authorization', admin).send({ address: 'a' })).status).toBe(400);
  });

  it('still answers 404 for a well-formed id that matches nothing', async () => {
    const { token } = await signInCustomer();

    expect((await orderApi().get('/order/0123456789abcdef01234567').set('Authorization', token)).status).toBe(404);
  });
});
