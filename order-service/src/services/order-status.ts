import { ClientSession } from 'mongoose';
import CandyModel from '@/models/candy.model';
import OrderModel, { Order } from '@/models/order.model';
import { HttpException } from '@/exceptions/HttpException';
import { applyStockChange } from '@/services/inventory';
import { Status } from '@/utils/types/order';
import { Role } from '@/utils/types/user';

type Actor = Role.User | Role.Admin;

// Every legal move, and who may make it. Anything not listed is illegal.
const TRANSITIONS: Partial<Record<Status, Partial<Record<Status, Actor[]>>>> = {
  [Status.Placed]: { [Status.Packed]: [Role.Admin], [Status.Cancelled]: [Role.User, Role.Admin] },
  [Status.Packed]: { [Status.Shipped]: [Role.Admin], [Status.Cancelled]: [Role.Admin] },
  [Status.Shipped]: { [Status.Delivered]: [Role.Admin] },
  [Status.Cancelled]: { [Status.RefundPending]: [Role.Admin] },
  [Status.RefundPending]: { [Status.Refunded]: [Role.Admin] },
};

export const normalizeStatus = (status: string): Status => (status === Status.Pending ? Status.Placed : (status as Status));

const allowedActors = (from: string, to: string): Actor[] => TRANSITIONS[normalizeStatus(from)]?.[to as Status] ?? [];

export const canTransition = (from: string, to: string, role: string): boolean => allowedActors(from, to).includes(role as Actor);

// Cancelling an order that has not left the warehouse puts its units back into stock.
const restock = async (order: Order, session: ClientSession): Promise<void> => {
  const totals = new Map<string, number>();
  for (const { candy, qty } of order.items) totals.set(candy, (totals.get(candy) ?? 0) + (qty ?? 0));

  for (const [candyId, count] of totals) {
    const candy = await CandyModel.findOne({ appId: candyId }).populate<{ vendor: { appId: string } }>('vendor').session(session);
    await applyStockChange(
      { candyId, delta: count, type: 'returned', refType: 'order', refId: String(order._id), vendorId: candy?.vendor?.appId },
      session,
    );
  }
};

// Loads the order and refuses the move unless this user may make it. Customers can only act on their own orders.
export const assertCanTransition = async (
  orderId: string,
  to: Status,
  user: { _id: unknown; role: string },
  session: ClientSession | null = null,
) => {
  const order = await OrderModel.findOne({ _id: orderId }).session(session);

  // Someone else's order answers like a missing one, so its existence is not leaked.
  if (!order || (user.role !== Role.Admin && String(order.user) !== String(user._id))) {
    throw new HttpException(404, 'Order not found');
  }

  const from = normalizeStatus(order.status);
  if (from === to) throw new HttpException(400, `Order is already ${to}`);
  if (allowedActors(from, to).length === 0) throw new HttpException(400, `An order that is ${from} cannot become ${to}`);
  if (!canTransition(from, to, user.role)) {
    throw new HttpException(403, `You cannot move an order from ${from} to ${to}`);
  }
  return order;
};

// Moves an order to a new status inside the caller's transaction, with whatever stock change that move implies.
export const transitionOrder = async (orderId: string, to: Status, user: { _id: unknown; role: string }, session: ClientSession): Promise<void> => {
  const order = await assertCanTransition(orderId, to, user, session);

  // Matching on the status we just checked stops two simultaneous moves from both applying.
  const moved = await OrderModel.updateOne({ _id: orderId, status: order.status }, { status: to }, { session });
  if (moved.modifiedCount === 0) throw new HttpException(409, 'The order changed while you were updating it; try again');

  if (to === Status.Cancelled) await restock(order, session);
};
