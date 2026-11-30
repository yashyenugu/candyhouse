import { Router } from 'express';
import { Routes } from '@interfaces/routes.interface';

import { CandyController } from '@/controllers/candy.controller';
import { AuthMiddleware } from '@/middlewares/auth.middleware';
import { ImageController } from '@/controllers/image.controller';
import { Role } from '@/utils/types/user';

export class ImageRoutes implements Routes {
  public router = Router();
  public image = new ImageController();
  public path = '/image';

  constructor() {
    this.initializeRoutes();
  }

  private initializeRoutes() {
    // The signature lets its holder upload to our media account, so only vendors get one.
    this.router.get(`${this.path}`, AuthMiddleware([Role.Vendor]), this.image.signedUrl);
  }
}
