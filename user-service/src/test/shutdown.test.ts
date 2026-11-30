import express from 'express';
import http from 'http';
import { AddressInfo } from 'net';
import { Lifecycle } from '../lib/lifecycle';
import { healthRouter } from '../routers/health.route';

const start = async (checks: Record<string, () => boolean> = {}) => {
  const lifecycle = new Lifecycle();
  const app = express();
  app.use(lifecycle.middleware);
  app.use(healthRouter(checks, lifecycle));
  let release: () => void = () => undefined;
  let arrived: () => void = () => undefined;
  // Resolves when the slow request is being handled. A fixed pause is not enough on a busy machine.
  const reached = new Promise<void>(resolve => (arrived = resolve));
  app.get('/slow', (_req, res) => {
    release = () => res.send('done');
    arrived();
  });
  app.get('/fast', (_req, res) => res.send('ok'));
  const server = await new Promise<http.Server>(resolve => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  lifecycle.track(server);
  const port = (server.address() as AddressInfo).port;
  const agent = new http.Agent({ keepAlive: false });
  const get = (path: string) =>
    new Promise<{ status: number; body: string }>((resolve, reject) => {
      http
        .get({ host: '127.0.0.1', port, path, agent }, res => {
          let body = '';
          res.on('data', chunk => (body += chunk));
          res.on('end', () => resolve({ status: res.statusCode as number, body }));
        })
        .on('error', reject);
    });
  return { lifecycle, server, get, reached, release: () => release() };
};

beforeEach(() => {
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('graceful shutdown', () => {
  it('lets a request in flight finish while refusing new ones, then closes everything in order', async () => {
    const app = await start();
    const closed: string[] = [];
    const slow = app.get('/slow');
    await app.reached;

    const stopping = app.lifecycle.shutdown(app.server, [
      { name: 'consumer', close: async () => void closed.push('consumer') },
      { name: 'mongo', close: async () => void closed.push('mongo') },
    ]);

    expect((await app.get('/fast')).status).toBe(503);
    expect((await app.get('/healthz')).status).toBe(200);
    expect(closed).toEqual([]);

    app.release();
    expect(await slow).toEqual({ status: 200, body: 'done' });
    expect(await stopping).toBe(true);
    expect(closed).toEqual(['consumer', 'mongo']);
    await expect(app.get('/fast')).rejects.toThrow();
  });

  it('gives up on a request that never finishes, and still closes the rest', async () => {
    const app = await start();
    const mongo = jest.fn().mockResolvedValue(undefined);
    const stuck = app.get('/slow').catch(() => 'cut off');
    await app.reached;

    expect(await app.lifecycle.shutdown(app.server, [{ name: 'mongo', close: mongo }], 200)).toBe(false);

    expect(await stuck).toBe('cut off');
    expect(mongo).toHaveBeenCalled();
  });

  it('carries on past a dependency that fails to close', async () => {
    const app = await start();
    const mongo = jest.fn().mockResolvedValue(undefined);

    const clean = await app.lifecycle.shutdown(app.server, [
      { name: 'kafka', close: () => Promise.reject(new Error('no broker')) },
      { name: 'mongo', close: mongo },
    ]);

    expect(clean).toBe(false);
    expect(mongo).toHaveBeenCalled();
  });
});

describe('health endpoints', () => {
  it('is alive at once, and ready only when every dependency is', async () => {
    let kafka = false;
    const app = await start({ mongo: () => true, kafka: () => kafka });

    expect((await app.get('/healthz')).status).toBe(200);
    const notReady = await app.get('/readyz');
    expect(notReady.status).toBe(503);
    expect(JSON.parse(notReady.body)).toEqual({ ready: false, checks: { mongo: true, kafka: false } });

    kafka = true;
    expect((await app.get('/readyz')).status).toBe(200);
    await app.lifecycle.shutdown(app.server, []);
  });
});
