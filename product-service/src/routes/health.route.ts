import { Request, Response, Router } from 'express';
import { Lifecycle } from '@/lib/lifecycle';
import { Routes } from '@interfaces/routes.interface';

// Each check says whether one dependency is usable right now.
export type ReadinessChecks = Record<string, () => boolean>;

// /healthz: the process is up. /readyz: it can serve traffic.
export const healthRouter = (checks: ReadinessChecks, lifecycle?: Lifecycle) => {
  const router = Router();
  router.get('/healthz', (_req: Request, res: Response) => {
    res.status(200).json({ status: 'ok' });
  });
  router.get('/readyz', (_req: Request, res: Response) => {
    const results = Object.fromEntries(Object.entries(checks).map(([name, check]) => [name, check()]));
    const ready = !lifecycle?.isDraining && Object.values(results).every(Boolean);
    res.status(ready ? 200 : 503).json({ ready, checks: results });
  });
  return router;
};

export class HealthRoute implements Routes {
  public router: Router;

  constructor(checks: ReadinessChecks, lifecycle?: Lifecycle) {
    this.router = healthRouter(checks, lifecycle);
  }
}
