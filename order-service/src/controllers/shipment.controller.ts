import { NextFunction, Response } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { HttpException } from '@/exceptions/HttpException';
import { RequestWithUser } from '@/interfaces/auth.interface';
import CandyModel from '@/models/candy.model';
import ShipmentModel, { Shipment } from '@/models/shipment.model';
import { applyStockChange } from '@/services/inventory';
import { shipmentCreateSchema, shipmentListSchema, shipmentReceiveSchema, shipmentRejectSchema } from '@/utils/schemas/shipment';
import { Role } from '@/utils/types/user';

const MAX_PAGE_SIZE = 100;

// Adds each shipment's candy name, for display.
const withCandyNames = async (shipments: (Shipment & { toObject: () => object })[]) => {
  const candies = await CandyModel.find({ appId: { $in: shipments.map(s => s.candyId) } });
  return shipments.map(shipment => ({
    ...shipment.toObject(),
    candyName: candies.find(candy => candy.appId === shipment.candyId)?.name,
  }));
};

// Explains why a pending-only update matched nothing.
const notPending = async (id: string): Promise<HttpException> => {
  const shipment = await ShipmentModel.findById(id);
  return shipment ? new HttpException(400, `Shipment is already ${shipment.status}`) : new HttpException(404, 'Shipment not found');
};

export class ShipmentController {
  public create = async (req: RequestWithUser, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { candyId, expectedQty }: z.infer<typeof shipmentCreateSchema> = req.body;

      // Someone else's candy answers the same as a missing one.
      const candy = await CandyModel.findOne({ appId: candyId, vendor: req.user._id });
      if (!candy) throw new HttpException(404, 'Candy not found in your catalog');

      const shipment = await ShipmentModel.create({ candyId, vendorId: req.user.appId, expectedQty });
      res.status(201).send(shipment);
    } catch (error) {
      next(error);
    }
  };

  public list = async (req: RequestWithUser, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { page, limit, status }: z.infer<typeof shipmentListSchema> = req.query;
      const pageNum = Math.max(1, Number(page) || 1);
      const limitNum = Math.min(MAX_PAGE_SIZE, Number(limit) || 10);

      const filter = {
        ...(req.user.role === Role.Admin ? {} : { vendorId: req.user.appId }),
        ...(status ? { status } : {}),
      };
      const shipments = await ShipmentModel.find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((pageNum - 1) * limitNum)
        .limit(limitNum + 1);

      res.send({
        hasMore: shipments.length > limitNum,
        shipments: await withCandyNames(shipments.slice(0, limitNum)),
      });
    } catch (error) {
      next(error);
    }
  };

  public oneById = async (req: RequestWithUser, res: Response, next: NextFunction): Promise<void> => {
    try {
      const shipment = await ShipmentModel.findById(req.params.id);
      if (!shipment || (req.user.role !== Role.Admin && shipment.vendorId !== req.user.appId)) {
        throw new HttpException(404, 'Shipment not found');
      }
      res.send((await withCandyNames([shipment]))[0]);
    } catch (error) {
      next(error);
    }
  };

  public receive = async (req: RequestWithUser, res: Response, next: NextFunction): Promise<void> => {
    const session = await mongoose.startSession();
    try {
      const { receivedQty, notes }: z.infer<typeof shipmentReceiveSchema> = req.body;
      const { id } = req.params;

      let received;
      await session.withTransaction(async () => {
        // Matching on "pending" makes receiving happen at most once, even for simultaneous requests.
        received = await ShipmentModel.findOneAndUpdate(
          { _id: id, status: 'pending' },
          { status: 'received', receivedQty, receivedAt: new Date(), ...(notes ? { notes } : {}) },
          { session, new: true },
        );
        if (!received) throw await notPending(id);

        await applyStockChange(
          {
            candyId: received.candyId,
            delta: receivedQty,
            type: 'received',
            refType: 'shipment',
            refId: id,
            vendorId: received.vendorId,
          },
          session,
        );
      });

      res.send(received);
    } catch (error) {
      next(error);
    } finally {
      await session.endSession();
    }
  };

  public reject = async (req: RequestWithUser, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { notes }: z.infer<typeof shipmentRejectSchema> = req.body;
      const { id } = req.params;

      const rejected = await ShipmentModel.findOneAndUpdate({ _id: id, status: 'pending' }, { status: 'rejected', notes }, { new: true });
      if (!rejected) throw await notPending(id);

      res.send(rejected);
    } catch (error) {
      next(error);
    }
  };
}
