import { Router } from 'express';
import { Routes } from '@interfaces/routes.interface';
import { SalesController } from '@/controllers/sales.controller';
import { AuthMiddleware } from '@/middlewares/auth.middleware';
import { ValidateQuery } from '@/middlewares/validation.middleware';
import { salesQuerySchema } from '@/utils/schemas/sales';
import { Role } from '@/utils/types/user';

export class SalesRoute implements Routes {
  public router = Router();
  public sales = new SalesController();
  public path = '/sales';

  constructor() {
    // The schema has a cross-field rule, which makes it a ZodEffects rather than a plain object.
    this.router.get(`${this.path}/vendor`, AuthMiddleware([Role.Vendor]), ValidateQuery(salesQuerySchema), this.sales.vendor);
  }
}
