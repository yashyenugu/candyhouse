import { HttpException } from '@/exceptions/HttpException';
import { RequestWithUser } from '@/interfaces/auth.interface';
import CandyModel from '@/models/candy.model';
import InventoryModel from '@/models/inventory.model';
import OrderModel from '@/models/order.model';
import { orderByIdSchema, orderInputSchema, orderUpdateSchema, orderConfirmSchema, paginatedOrderFetchSchema } from '@/utils/schemas/order';
import { applyStockChange } from '@/services/inventory';
import { Status } from '@/utils/types/order';
import { Role } from '@/utils/types/user';
import { NextFunction, Response } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import Stripe from 'stripe';

// Total requested per candy (the same candy can appear on more than one line).
const quantitiesByCandy = (items: { candy?: string; qty?: number }[]): Map<string, number> => {
  const totals = new Map<string, number>();
  for (const { candy, qty } of items) {
    if (candy) totals.set(candy, (totals.get(candy) ?? 0) + (qty ?? 0));
  }
  return totals;
};

const ownsOrder = (order: { user: unknown }, user: { _id: unknown }): boolean => String(order.user) === String(user._id);

export class OrderController {
  public allForAdmin = async (req: RequestWithUser, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { page, limit }: z.infer<typeof paginatedOrderFetchSchema> = req.query;
      let pageNum;
      let limitNum = parseInt(limit);

      if (!page) {
        pageNum = 1;
      } else {
        pageNum = parseInt(page);
      }

      if (!limit) {
        limitNum = 6;
      } else {
        limitNum = parseInt(limit);
      }
      const orders = await OrderModel.find()
        .skip((pageNum - 1) * limitNum)
        .limit(limitNum + 1);

      res.send({
        hasMore: orders.length === limitNum + 1,
        orders: orders.slice(0, limitNum),
      });
    } catch (error) {
      next(error);
    }
  };

  public create = async (req: RequestWithUser, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { items, address }: z.infer<typeof orderInputSchema> = req.body;

      // Refuse before any payment is started: a charge we cannot fulfil is the worst outcome.
      const requested = quantitiesByCandy(items);
      const candyIds = [...requested.keys()];
      const [candies, inventories] = await Promise.all([
        CandyModel.find({ appId: { $in: candyIds } }),
        InventoryModel.find({ candyId: { $in: candyIds } }),
      ]);
      for (const [appId, wanted] of requested) {
        const candy = candies.find(c => c.appId === appId);
        if (!candy) throw new HttpException(400, 'One of the candies in your cart is no longer available');
        const onHand = inventories.find(i => i.candyId === appId)?.onHand ?? 0;
        if (onHand < wanted) {
          throw new HttpException(400, `Insufficient stock for ${candy.name}: only ${onHand} left`);
        }
      }

      // Calculate total
      let total = 0;
      for (const x of items) {
        total += x.price * x.qty;
      }
      // Create Stripe PaymentIntent
      const stripe = new Stripe(process.env.STRIPE_SECRET_KEY as string, { apiVersion: '2025-07-30.basil' });
      const paymentIntent = await stripe.paymentIntents.create({
        amount: Math.round(total * 100), // Stripe expects amount in cents
        currency: 'usd',
        metadata: {
          address,
          userId: req.user._id.toString(),
        },
      });
      res.send({ clientSecret: paymentIntent.client_secret });
    } catch (error) {
      next(error);
    }
  };

  public getOrdersOfUser = async (req: RequestWithUser, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { page, limit }: z.infer<typeof paginatedOrderFetchSchema> = req.query;
      let pageNum;
      let limitNum = parseInt(limit);

      if (!page) {
        pageNum = 1;
      } else {
        pageNum = parseInt(page);
      }

      if (!limit) {
        limitNum = 6;
      } else {
        limitNum = parseInt(limit);
      }

      const orders = await OrderModel.find({ user: req.user._id })
        .skip((pageNum - 1) * limitNum)
        .limit(limitNum + 1);

      res.send({
        hasMore: orders.length === limitNum + 1,
        orders: orders.slice(0, limitNum),
      });

      //******************************************* */
    } catch (error) {
      next(error);
    }
  };

  public oneById = async (req: RequestWithUser, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { id }: z.infer<typeof orderByIdSchema> = req.params;

      const order = await OrderModel.findOne({ _id: id });

      // Customers may only see their own orders; answer 404 for others so existence is not leaked.
      if (!order || (req.user.role !== Role.Admin && !ownsOrder(order, req.user))) {
        throw new HttpException(404, 'Order not found');
      }

      res.send(order);
    } catch (error) {
      next(error);
    }
  };

  public cancel = async (req: RequestWithUser, res: Response, next: NextFunction): Promise<void> => {
    const session = await mongoose.startSession();
    try {
      const { id }: z.infer<typeof orderByIdSchema> = req.params;

      await session.withTransaction(async () => {
        const order = await OrderModel.findOne({ _id: id }).session(session);

        if (!order || !ownsOrder(order, req.user)) {
          throw new HttpException(404, 'order not found');
        }

        if (order.status === Status.Cancelled) {
          throw new HttpException(400, 'Order is already cancelled');
        }

        if (order.status !== Status.Pending) {
          throw new HttpException(400, `Only pending orders can be cancelled (this order is ${order.status})`);
        }

        await OrderModel.findByIdAndUpdate(id, { status: Status.Cancelled }, { session });

        // Return the stock in the same transaction. The outbox relay announces it after the commit.
        for (const [appId, count] of quantitiesByCandy(order.items.map(i => ({ candy: i.candy, qty: i.qty })))) {
          const candy = await CandyModel.findOne({ appId }).populate<{ vendor: { appId: string } }>('vendor').session(session);
          await applyStockChange(
            { candyId: appId, delta: count, type: 'returned', refType: 'order', refId: String(order._id), vendorId: candy?.vendor?.appId },
            session,
          );
        }
      });

      res.send(await OrderModel.findById(id));
    } catch (error) {
      next(error);
    } finally {
      await session.endSession();
    }
  };

  public update = async (req: RequestWithUser, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { address, items, status }: z.infer<typeof orderUpdateSchema> = req.body;

      const { id } = req.params;

      const order = await OrderModel.findByIdAndUpdate(id, { address, items, status });
      res.send(order);
    } catch (error) {
      next(error);
    }
  };

  public confirmAndCreate = async (req: RequestWithUser, res: Response, next: NextFunction): Promise<void> => {
    const session = await mongoose.startSession();
    try {
      const { paymentIntentId, items, address }: z.infer<typeof orderConfirmSchema> = req.body;

      // Transform items: ensure appId is mapped to candy
      const transformedItems = items.map(item => ({
        ...item,
        candy: item.candy || item.appId, // Use candy if present, otherwise use appId
      }));
      // Verify payment status with Stripe. External calls stay outside the transaction.
      const stripe = new Stripe(process.env.STRIPE_SECRET_KEY as string, { apiVersion: '2025-07-30.basil' });
      const paymentIntent = await stripe.paymentIntents.retrieve(paymentIntentId);
      if (paymentIntent.status !== 'succeeded') {
        res.status(400).json({ error: 'Payment not confirmed' });
        return;
      }

      let order;
      await session.withTransaction(async () => {
        // Idempotency: a payment that already produced an order returns that order.
        const existing = await OrderModel.findOne({ paymentId: paymentIntentId }).session(session);
        if (existing) {
          order = existing;
          return;
        }

        // With a session, create() needs an array or the session is ignored.
        const [created] = await OrderModel.create(
          [
            {
              user: req.user._id,
              items: transformedItems,
              price: paymentIntent.amount / 100, // Stripe amount is in cents (dollars now)
              address,
              paymentId: paymentIntentId,
            },
          ],
          { session },
        );
        order = created;

        // Take the stock. Each decrement matches only while enough is left, so two orders can never both
        // take the last item; throwing rolls the whole transaction back, including the order above.
        for (const [appId, wanted] of quantitiesByCandy(transformedItems)) {
          const taken = await applyStockChange(
            { candyId: appId, delta: -wanted, type: 'sold', refType: 'order', refId: String(created._id) },
            session,
          );
          if (!taken) {
            const candy = await CandyModel.findOne({ appId }).session(session);
            const left = (await InventoryModel.findOne({ candyId: appId }).session(session))?.onHand ?? 0;
            throw new HttpException(400, candy ? `Insufficient stock for ${candy.name}: only ${left} left` : 'Candy is no longer available');
          }
        }
      });

      res.send(order);
    } catch (error) {
      // 11000: a concurrent request for the same payment won the race; replay its order.
      if ((error as { code?: number })?.code === 11000) {
        const existing = await OrderModel.findOne({ paymentId: req.body.paymentIntentId });
        if (existing) {
          res.send(existing);
          return;
        }
      }
      next(error);
    } finally {
      await session.endSession();
    }
  };
}
