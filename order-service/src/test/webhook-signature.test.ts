import { signedWebhook, webhookApi } from './helpers/webhook-api';
import { clearStockDb, connectStockDb, disconnectStockDb } from './helpers/stock-db';

jest.mock('@config', () => ({ SECRET_KEY: 'test-secret', LOG_FORMAT: 'dev', ORIGIN: '*', NODE_ENV: 'test' }));

const event = { id: 'evt_1', type: 'customer.created', data: { object: {} } };

beforeAll(connectStockDb);
afterAll(disconnectStockDb);
beforeEach(async () => {
  await clearStockDb();
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test_fixture';
});

describe('POST /webhooks/stripe', () => {
  it('accepts a correctly signed event', async () => {
    const res = await signedWebhook(event);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ received: true, result: 'ignored' });
  });

  it('answers 400 without a signature', async () => {
    const res = await webhookApi().post('/webhooks/stripe').set('Content-Type', 'application/json').send(JSON.stringify(event));

    expect(res.status).toBe(400);
  });

  it('answers 400 to a signature made with another secret', async () => {
    expect((await signedWebhook(event, 'whsec_wrong')).status).toBe(400);
  });

  it('answers 400 when the body was changed after signing', async () => {
    expect((await signedWebhook(event, undefined, JSON.stringify({ ...event, id: 'evt_2' }))).status).toBe(400);
  });

  it('answers 400 to an old signature', async () => {
    expect((await signedWebhook(event, undefined, undefined, Math.floor(Date.now() / 1000) - 3600)).status).toBe(400);
  });

  it('accepts nothing when no secret is configured', async () => {
    delete process.env.STRIPE_WEBHOOK_SECRET;

    expect((await signedWebhook(event, 'whsec_anything')).status).toBe(503);
  });
});
