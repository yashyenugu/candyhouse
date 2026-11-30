import request from 'supertest';
import { App } from '@/app';
import { currentRequestId } from '@/lib/context';
import { handlingMessage } from '@/lib/messaging';
import { registry } from '@/lib/metrics';
import { CandyRoute } from '@/routes/candy.route';

jest.mock('@/utils/redis', () => ({}));
jest.mock('@/lib/kafka', () => ({ producer: {}, consumer: {} }));

describe('product-service observability', () => {
  it('returns the request id and times the route', async () => {
    const app = new App([new CandyRoute()]).getServer();

    const res = await request(app).get('/candy/vendor').set('X-Request-Id', 'abc');

    expect(res.headers['x-request-id']).toBe('abc');
    expect(await registry.metrics()).toContain('http_requests_total{method="GET",route="/candy/vendor",status="401"');
  });

  it('handles a message under the request id that produced it', async () => {
    const seen = await handlingMessage('candy', { 'x-request-id': Buffer.from('from-producer') }, async () => currentRequestId());

    expect(seen).toBe('from-producer');
  });
});
