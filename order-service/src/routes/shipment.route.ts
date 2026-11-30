import { Router } from 'express';
import { Routes } from '@interfaces/routes.interface';
import { ShipmentController } from '@/controllers/shipment.controller';
import { AuthMiddleware } from '@/middlewares/auth.middleware';
import { ValidateBody, ValidateParams, ValidateQuery } from '@/middlewares/validation.middleware';
import { shipmentByIdSchema, shipmentCreateSchema, shipmentListSchema, shipmentReceiveSchema, shipmentRejectSchema } from '@/utils/schemas/shipment';
import { Role } from '@/utils/types/user';

export class ShipmentRoute implements Routes {
  public router = Router();
  public shipment = new ShipmentController();
  public path = '/shipments';

  constructor() {
    this.initializeRoutes();
  }

  // Authentication runs first, so a caller without access learns nothing from validation.
  private initializeRoutes() {
    const admin = AuthMiddleware([Role.Admin]);
    const vendorOrAdmin = AuthMiddleware([Role.Vendor, Role.Admin]);
    const byId = ValidateParams(shipmentByIdSchema);

    this.router.post(`${this.path}`, AuthMiddleware([Role.Vendor]), ValidateBody(shipmentCreateSchema), this.shipment.create);
    this.router.get(`${this.path}`, vendorOrAdmin, ValidateQuery(shipmentListSchema), this.shipment.list);
    this.router.get(`${this.path}/:id`, vendorOrAdmin, byId, this.shipment.oneById);
    this.router.post(`${this.path}/:id/receive`, admin, byId, ValidateBody(shipmentReceiveSchema), this.shipment.receive);
    this.router.post(`${this.path}/:id/reject`, admin, byId, ValidateBody(shipmentRejectSchema), this.shipment.reject);
  }
}
