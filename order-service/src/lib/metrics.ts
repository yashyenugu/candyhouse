import http from 'http';
import { NextFunction, Request, Response } from 'express';
import { collectDefaultMetrics, Counter, Histogram, Registry } from 'prom-client';
import { logger } from './logger';

export const registry = new Registry();
registry.setDefaultLabels({ service: 'order-service' });
collectDefaultMetrics({ register: registry });

const labelNames = ['method', 'route', 'status'] as const;

export const httpDuration = new Histogram({
  name: 'http_request_duration_seconds',
  help: 'Time to answer a request',
  labelNames,
  // 2 is the checkout latency objective, so it must be a bucket boundary.
  buckets: [0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10],
  registers: [registry],
});

export const httpRequests = new Counter({ name: 'http_requests_total', help: 'Requests answered', labelNames, registers: [registry] });

export const metricsMiddleware = (req: Request, res: Response, next: NextFunction) => {
  const stop = httpDuration.startTimer();
  res.once('finish', () => {
    // The route pattern, never the raw path: ids in labels would create endless series.
    const path = req.route?.path;
    const route = path ? `${req.baseUrl}${Array.isArray(path) ? path[0] : path}` : 'unmatched';
    const labels = { method: req.method, route, status: String(res.statusCode) };
    stop(labels);
    httpRequests.inc(labels);
  });
  next();
};

// Served on its own port, which is not exposed through the ingress.
// host is left unset in a deployment, so the scraper can reach it from outside the container.
export const startMetricsServer = (port: number, host?: string) => {
  const server = http.createServer((req, res) => {
    if (req.url?.split('?')[0] !== '/metrics') {
      res.statusCode = 404;
      res.end();
      return;
    }
    registry
      .metrics()
      .then(body => {
        res.setHeader('Content-Type', registry.contentType);
        res.end(body);
      })
      .catch(error => {
        logger.error(`collecting metrics failed: ${error instanceof Error ? error.message : String(error)}`);
        res.statusCode = 500;
        res.end();
      });
  });
  server.on('error', error => logger.error(`metrics server failed: ${error.message}`));
  server.listen(port, host);
  return server;
};
