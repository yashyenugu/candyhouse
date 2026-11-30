import { randomUUID } from 'crypto';
import { NextFunction, Request, Response } from 'express';
import { acceptedRequestId, withRequestId } from '../lib/context';
import { logger } from '../lib/logger';

const QUIET_PATHS = ['/health', '/healthz', '/readyz'];

// Gives every request an id (the caller's X-Request-Id if it sent a usable one), attaches it to every
// log line written while handling it, and logs the outcome. Must run after the body parsers, which
// would otherwise lose the context.
export const requestContext = (req: Request, res: Response, next: NextFunction) => {
  const requestId = acceptedRequestId(req.header('x-request-id')) ?? randomUUID();
  res.setHeader('X-Request-Id', requestId);

  withRequestId(requestId, () => {
    const startedAt = Date.now();
    const { method, path } = req;
    res.once('finish', () => {
      if (QUIET_PATHS.includes(path)) return;
      withRequestId(requestId, () =>
        logger.info({ method, path, status: res.statusCode, duration_ms: Date.now() - startedAt }, 'request completed'),
      );
    });
    next();
  });
};
