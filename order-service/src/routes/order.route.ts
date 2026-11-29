import { Router } from 'express';
import { Routes } from '@interfaces/routes.interface';
import { OrderController } from '@/controllers/order.controller';
import { ValidateBody, ValidateParams, ValidateQuery } from '@/middlewares/validation.middleware';
import {
  orderByIdSchema,
  orderInputSchema,
  orderUpdateSchema,
  orderStatusSchema,
  orderConfirmSchema,
  paginatedOrderFetchSchema,
} from '@/utils/schemas/order';
import { AuthMiddleware } from '@/middlewares/auth.middleware';
import { Role } from '@/utils/types/user';
import { rateLimit } from '@/middlewares/rate-limit.middleware';
import { RequestWithUser } from '@/interfaces/auth.interface';

export class OrderRoute implements Routes {
  public router = Router();
  public order = new OrderController();
  public path = '/order';

  constructor() {
    this.initializeRoutes();
  }

  private initializeRoutes() {
    // Per signed-in user, shared by every order route; it has to run after authentication.
    const limit = rateLimit({
      name: 'order',
      limit: 60,
      windowMs: 60 * 1000,
      id: req => (req as RequestWithUser).user?.appId,
    });
    const auth = (roles: Role[]) => [AuthMiddleware(roles), limit];

    this.router.get(`${this.path}`, ...auth([Role.Admin]), ValidateQuery(paginatedOrderFetchSchema), this.order.allForAdmin);
    this.router.post(`${this.path}`, ...auth([Role.User]), ValidateBody(orderInputSchema), this.order.create);
    this.router.post(`${this.path}/confirm`, ...auth([Role.User]), ValidateBody(orderConfirmSchema), this.order.confirmAndCreate);
    this.router.get(`${this.path}/user`, ...auth([Role.User]), ValidateQuery(paginatedOrderFetchSchema), this.order.getOrdersOfUser);
    this.router.get(`${this.path}/:id`, ...auth([Role.User, Role.Admin]), ValidateParams(orderByIdSchema), this.order.oneById);
    this.router.patch(`${this.path}/:id/cancel`, ...auth([Role.User]), ValidateParams(orderByIdSchema), this.order.cancel);
    this.router.patch(
      [`${this.path}/:id/status`, `${this.path}s/:id/status`],
      ...auth([Role.User, Role.Admin]),
      ValidateParams(orderByIdSchema),
      ValidateBody(orderStatusSchema),
      this.order.transition,
    );
    this.router.patch(`${this.path}/:id`, ...auth([Role.Admin]), ValidateParams(orderByIdSchema), ValidateBody(orderUpdateSchema), this.order.update);
  }
}
