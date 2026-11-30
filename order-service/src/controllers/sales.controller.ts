import { NextFunction, Response } from 'express';
import { z } from 'zod';
import { RequestWithUser } from '@/interfaces/auth.interface';
import { vendorSales } from '@/services/sales';
import { salesQuerySchema } from '@/utils/schemas/sales';

export class SalesController {
  public vendor = async (req: RequestWithUser, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { from, to }: z.infer<typeof salesQuerySchema> = req.query;
      // The vendor comes from the token, so nobody can ask for another vendor's figures.
      res.send(await vendorSales(req.user.appId, { from, to }));
    } catch (error) {
      next(error);
    }
  };
}
