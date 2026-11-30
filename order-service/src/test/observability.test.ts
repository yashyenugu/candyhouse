import express from 'express';
import request from 'supertest';
import { Writable } from 'stream';
import { context, trace } from '@opentelemetry/api';
import { InMemorySpanExporter, SimpleSpanProcessor } from '@opentelemetry/sdk-trace-base';
import { NodeTracerProvider } from '@opentelemetry/sdk-trace-node';
import { App } from '@/app';
import { OrderController } from '@/controllers/order.controller';
import { WebhookRoute } from '@/routes/webhook.route';
import { OrderRoute } from '@/routes/order.route';
import { currentRequestId, withRequestId } from '@/lib/context';
import { createLogger } from '@/lib/logger';
import { handlingMessage } from '@/lib/messaging';
import { registry, startMetricsServer } from '@/lib/metrics';
import { requestContext } from '@/middlewares/request-context.middleware';
import OutboxModel from '@/models/outbox.model';
import { relayPendingRows } from '@/workers/outbox-relay';
import { checkoutReq, clearStockDb, connectStockDb, disconnectStockDb, retrievePaid, run, seedStockedCandy } from './helpers/stock-db';
import { signedWebhook } from './helpers/webhook-api';

jest.mock('@config', () => ({ SECRET_KEY: 'test-secret', ORIGIN: '*', NODE_ENV: 'test' }));
jest.mock('stripe', () => require('./helpers/stripe-mock').stripeModule);
const mockSend = jest.fn();
jest.mock('@/lib/kafka', () => ({ producer: { connect: jest.fn(), send: (...args: unknown[]) => mockSend(...args) } }));

const { stripeMock } = require('./helpers/stripe-mock');
const spans = new InMemorySpanExporter();
const provider = new NodeTracerProvider();

beforeAll(async () => {
  provider.addSpanProcessor(new SimpleSpanProcessor(spans));
  provider.register();
  await connectStockDb();
});
afterAll(async () => {
  await disconnectStockDb();
  await provider.shutdown();
});
beforeEach(async () => {
  spans.reset();
  mockSend.mockReset().mockResolvedValue([]);
  stripeMock.retrieve.mockReset().mockImplementation(retrievePaid);
  await clearStockDb();
});

const metric = async (name: string, labels: Record<string, string> = {}) => {
  const found = (await registry.getMetricsAsJSON()).find(m => name === m.name || name.startsWith(`${m.name}_`));
  const values = (found as { values: { value: number; metricName?: string; labels: Record<string, string> }[] } | undefined)?.values ?? [];
  return values
    .filter(v => (v.metricName ?? name) === name && Object.entries(labels).every(([key, value]) => String(v.labels[key]) === value))
    .reduce((sum, v) => sum + v.value, 0);
};

describe('request ids and logs', () => {
  const app = express();
  app.use(express.json());
  app.use(requestContext);
  app.post('/echo', async (_req, res) => {
    await new Promise(resolve => setTimeout(resolve, 5));
    res.send({ requestId: currentRequestId() });
  });

  it('keeps the caller’s id through an asynchronous handler and returns it', async () => {
    const res = await request(app).post('/echo').set('X-Request-Id', 'abc-123').send({ a: 1 });

    expect(res.body.requestId).toBe('abc-123');
    expect(res.headers['x-request-id']).toBe('abc-123');
  });

  it('makes one up when none, or an unusable one, is sent', async () => {
    for (const header of ['', 'has spaces', 'x'.repeat(200)]) {
      const res = await request(app).post('/echo').set('X-Request-Id', header).send({});

      expect(res.body.requestId).toMatch(/^[0-9a-f-]{36}$/);
    }
  });

  it('writes JSON lines that carry req_id', () => {
    const lines: string[] = [];
    const log = createLogger(new Writable({ write: (chunk, _encoding, done) => (lines.push(String(chunk)), done()) }));

    log.info('outside');
    withRequestId('req-9', () => log.error('inside'));

    expect(lines.map(line => JSON.parse(line))).toEqual([
      expect.objectContaining({ level: 'info', msg: 'outside', req_id: 'none', service: 'order-service' }),
      expect.objectContaining({ level: 'error', msg: 'inside', req_id: 'req-9' }),
    ]);
  });
});

describe('metrics', () => {
  it('times each route by its pattern and counts it', async () => {
    const app = new App([new OrderRoute()]).getServer();
    const labels = { method: 'GET', route: '/order/:id', status: '401' };
    const before = await metric('http_requests_total', labels);

    await request(app).get('/order/0123456789abcdef01234567').expect(401);

    expect(await metric('http_requests_total', labels)).toBe(before + 1);
    expect(await metric('http_request_duration_seconds_count', labels)).toBe(before + 1);
    expect(await registry.metrics()).toContain('http_request_duration_seconds_bucket{le="2"');
  });

  it('counts a new order once, however often the payment is confirmed', async () => {
    await seedStockedCandy('mint', 5);
    const controller = new OrderController();
    const before = await metric('orders_created_total');

    await run(controller.confirmAndCreate, checkoutReq('mint', 1, 'pi_metrics'));
    await run(controller.confirmAndCreate, checkoutReq('mint', 1, 'pi_metrics'));

    expect(await metric('orders_created_total')).toBe(before + 1);
    expect(await metric('outbox_pending_gauge')).toBe(1);

    const changed = await metric('inventory_changed_total');
    await relayPendingRows({ minAgeMs: 0 });
    expect(await metric('inventory_changed_total')).toBe(changed + 1);
    expect(await metric('outbox_pending_gauge')).toBe(0);
  });

  it('counts verified webhooks by kind', async () => {
    process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test_fixture';
    const before = await metric('webhook_received_total', { kind: 'customer.created' });

    await signedWebhook({ id: 'evt_m', type: 'customer.created', data: { object: {} } });
    await signedWebhook({ id: 'evt_n', type: 'customer.created', data: { object: {} } }, 'whsec_wrong');

    expect(await metric('webhook_received_total', { kind: 'customer.created' })).toBe(before + 1);
    expect(new WebhookRoute().path).toBe('/webhooks/stripe');
  });

  it('serves /metrics on its own port and nothing else', async () => {
    const server = startMetricsServer(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

    expect((await request(url).get('/metrics')).text).toContain('orders_created_total');
    expect((await request(url).get('/')).status).toBe(404);
    server.close();
  });
});

describe('tracing a checkout', () => {
  it('carries one trace and request id from the request, through the outbox, to the consumer', async () => {
    await seedStockedCandy('mint', 5);
    const root = trace.getTracer('test').startSpan('POST /order/confirm');

    await context.with(trace.setSpan(context.active(), root), () =>
      withRequestId('req-checkout', () => run(new OrderController().confirmAndCreate, checkoutReq('mint', 1, 'pi_trace'))),
    );
    root.end();
    expect((await OutboxModel.findOne())?.requestId).toBe('req-checkout');

    await relayPendingRows({ minAgeMs: 0 });
    const { headers } = mockSend.mock.calls[0][0].messages[0];
    expect(headers).toMatchObject({ 'x-request-id': 'req-checkout', eventId: expect.any(String) });

    // The consumer receives header values as buffers.
    const received = Object.fromEntries(Object.entries(headers as Record<string, string>).map(([k, v]) => [k, Buffer.from(v)]));
    const seen = await handlingMessage('inventory.changed', received, async () => currentRequestId());

    expect(seen).toBe('req-checkout');
    const named = (name: string) => spans.getFinishedSpans().find(span => span.name === name);
    const publish = named('inventory.changed publish');
    const consume = named('inventory.changed process');
    expect(publish?.spanContext().traceId).toBe(root.spanContext().traceId);
    expect(consume?.spanContext().traceId).toBe(root.spanContext().traceId);
    expect(consume?.parentSpanId).toBe(publish?.spanContext().spanId);
  });
});
