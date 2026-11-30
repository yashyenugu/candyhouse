import { HttpException } from '@/exceptions/HttpException';
import { RequestWithUser } from '@/interfaces/auth.interface';
import CandyModel from '@/models/candy.model';
import InventoryModel from '@/models/inventory.model';
import OrderModel from '@/models/order.model';
import PaymentOutcomeModel from '@/models/payment-outcome.model';
import {
  orderByIdSchema,
  orderInputSchema,
  orderUpdateSchema,
  orderStatusSchema,
  orderConfirmSchema,
  paginatedOrderFetchSchema,
} from '@/utils/schemas/order';
import { applyStockChange } from '@/services/inventory';
import { CartLine, assertCatalogPrices, assertPaidFor, cartDigest, cartTotalCents } from '@/services/cart';
import { assertCanTransition, transitionOrder } from '@/services/order-status';
import { refundOrder } from '@/services/refunds';
import { settleFailedCheckout } from '@/services/checkout-refunds';
import { withStripe } from '@/lib/stripe';
import { ordersCreated } from '@/lib/business-metrics';
import { NEWEST_FIRST, pageSize, paginate } from '@/utils/pagination';
import { Status } from '@/utils/types/order';
import { Role } from '@/utils/types/user';
import { NextFunction, Response } from 'express';
import mongoose, { Model } from 'mongoose';
import { z } from 'zod';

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
    await this.listOrders(req, res, next, {});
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

      // The schema requires every field; without strict mode the inferred type does not say so.
      const lines = items as CartLine[];
      assertCatalogPrices(lines, candies);

      // Create Stripe PaymentIntent
      const paymentIntent = await withStripe(stripe =>
        stripe.paymentIntents.create({
          amount: cartTotalCents(lines), // Stripe expects amount in cents
          currency: 'usd',
          metadata: {
            address,
            userId: req.user._id.toString(),
            cart: cartDigest(lines),
          },
        }),
      );
      res.send({ clientSecret: paymentIntent.client_secret });
    } catch (error) {
      next(error);
    }
  };

  public getOrdersOfUser = async (req: RequestWithUser, res: Response, next: NextFunction): Promise<void> => {
    await this.listOrders(req, res, next, { user: req.user._id });
  };

  private async listOrders(req: RequestWithUser, res: Response, next: NextFunction, filter: Record<string, unknown>): Promise<void> {
    try {
      const { page, limit, cursor }: z.infer<typeof paginatedOrderFetchSchema> = req.query;
      if (!page) {
        res.send(await paginate(OrderModel as unknown as Model<unknown>, filter, { cursor, limit }));
        return;
      }

      // Deprecated: page numbers, kept for one release so older clients keep working.
      const pageNum = parseInt(page);
      const limitNum = pageSize(limit);
      const orders = await OrderModel.find(filter)
        .sort(NEWEST_FIRST)
        .skip((pageNum - 1) * limitNum)
        .limit(limitNum + 1);

      res.send({
        hasMore: orders.length === limitNum + 1,
        orders: orders.slice(0, limitNum),
      });
    } catch (error) {
      next(error);
    }
  }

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

  // A customer cancelling their own order. Only possible before it is packed.
  public cancel = async (req: RequestWithUser, res: Response, next: NextFunction): Promise<void> => {
    await this.changeStatus(req, res, next, Status.Cancelled);
  };

  public transition = async (req: RequestWithUser, res: Response, next: NextFunction): Promise<void> => {
    const { to }: z.infer<typeof orderStatusSchema> = req.body;
    await this.changeStatus(req, res, next, to);
  };

  private async changeStatus(req: RequestWithUser, res: Response, next: NextFunction, to: Status): Promise<void> {
    const session = await mongoose.startSession();
    try {
      const { id }: z.infer<typeof orderByIdSchema> = req.params;
      if (to === Status.RefundPending) {
        // An administrator retrying a refund: Stripe is called first, and the status follows.
        await assertCanTransition(id, to, req.user);
        await refundOrder(id);
      } else {
        await session.withTransaction(() => transitionOrder(id, to, req.user, session));
        // After the commit: the stock is back even if Stripe is unreachable.
        if (to === Status.Cancelled) await refundOrder(id);
      }
      res.send(await OrderModel.findById(id));
    } catch (error) {
      next(error);
    } finally {
      await session.endSession();
    }
  }

  public update = async (req: RequestWithUser, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { address }: z.infer<typeof orderUpdateSchema> = req.body;

      const { id } = req.params;

      // Status moves through /status, and items are fixed once paid: changing either here would skip the stock rules.
      const order = await OrderModel.findByIdAndUpdate(id, { address }, { new: true });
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
        candy: (item.candy || item.appId) as string, // Use candy if present, otherwise use appId
      }));
      // Verify payment status with Stripe. External calls stay outside the transaction.
      const paymentIntent = await withStripe(stripe => stripe.paymentIntents.retrieve(paymentIntentId));
      if (paymentIntent.status !== 'succeeded') {
        res.status(400).json({ error: 'Payment not confirmed' });
        return;
      }
      // Also covers replays: nobody else learns what an order contains by knowing its payment id.
      if (paymentIntent.metadata?.userId !== String(req.user._id)) {
        throw new HttpException(404, 'Payment not found');
      }

      let order;
      let isNewOrder = false;
      const placeOrder = async () => {
        isNewOrder = false;
        // Idempotency: a payment that already produced an order returns that order.
        const existing = await OrderModel.findOne({ paymentId: paymentIntentId }).session(session);
        if (existing) {
          order = existing;
          return;
        }
        // Refunded money buys nothing, even if the stock has since come back.
        const refund = await PaymentOutcomeModel.findOne({ _id: paymentIntentId, kind: 'refund' }).session(session);
        if (refund) throw new HttpException(refund.httpStatus as number, refund.reason as string);

        // What each item is and who sold it comes from the catalog, never from the client. Its quantity
        // and price must be the ones paid for.
        const candies = await CandyModel.find({ appId: { $in: transformedItems.map(i => i.candy) } })
          .populate<{ vendor: { appId: string } }>('vendor')
          .session(session);
        const items = transformedItems.map(orderItem => {
          const candy = candies.find(c => c.appId === orderItem.candy);
          if (!candy?.vendor) throw new HttpException(400, 'Candy is no longer available');
          const { name, description, photo } = candy;
          return {
            candy: candy.appId,
            qty: orderItem.qty,
            price: orderItem.price,
            name,
            description,
            photo: { url: photo.url },
            vendorId: candy.vendor.appId,
          };
        });
        assertPaidFor(paymentIntent, transformedItems as CartLine[], candies);

        // With a session, create() needs an array or the session is ignored.
        const [created] = await OrderModel.create(
          [
            {
              user: req.user._id,
              items,
              price: paymentIntent.amount / 100, // Stripe amount is in cents (dollars now)
              address,
              paymentId: paymentIntentId,
            },
          ],
          { session },
        );
        order = created;
        isNewOrder = true;
        // Collides with a refund claimed for this payment by a concurrent request.
        await PaymentOutcomeModel.create([{ _id: paymentIntentId, kind: 'order', userId: String(req.user._id) }], { session });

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
      };

      try {
        await session.withTransaction(placeOrder);
      } catch (error) {
        // Refunds the payment if the order was refused; resolves if a concurrent request placed it.
        order = await settleFailedCheckout(paymentIntentId, String(req.user._id), error);
        isNewOrder = false;
      }

      // Counted after the commit, and not for a replayed payment.
      if (isNewOrder) ordersCreated.inc();

      res.send(order);
    } catch (error) {
      next(error);
    } finally {
      await session.endSession();
    }
  };
}
