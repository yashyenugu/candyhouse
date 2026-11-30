import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { NextFunction, Response } from 'express';
import { RequestWithUser } from '@/interfaces/auth.interface';
import AwaitingOrderModel from '@/models/awaiting-order.model';
import CandyModel from '@/models/candy.model';
import InventoryModel from '@/models/inventory.model';
import OrderModel from '@/models/order.model';
import OutboxModel from '@/models/outbox.model';
import PaymentOutcomeModel from '@/models/payment-outcome.model';
import ProcessedStripeEventModel from '@/models/processed-stripe-event.model';
import ShipmentModel from '@/models/shipment.model';
import StockLedgerModel from '@/models/stock-ledger.model';
import { UserModel } from '@/models/user.model';
import { CartLine, cartDigest, cartTotalCents } from '@/services/cart';

const models = [
  AwaitingOrderModel,
  CandyModel,
  InventoryModel,
  OrderModel,
  OutboxModel,
  PaymentOutcomeModel,
  ProcessedStripeEventModel,
  ShipmentModel,
  StockLedgerModel,
  UserModel,
];

let replset: MongoMemoryReplSet;

export const connectStockDb = async () => {
  replset = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replset.getUri());
  await Promise.all(models.map(model => (model as mongoose.Model<unknown>).init()));
};

export const disconnectStockDb = async () => {
  await mongoose.disconnect();
  await replset.stop();
};

export const clearStockDb = () => Promise.all(models.map(model => (model as mongoose.Model<unknown>).deleteMany({})));

export const buyerId = new mongoose.Types.ObjectId();
export const buyer = { _id: buyerId, role: 'user' };

export const seedStockedCandy = async (candyId: string, onHand: number, vendorAppId = 'vendor-1') => {
  const vendor = await UserModel.findOneAndUpdate(
    { appId: vendorAppId },
    { appId: vendorAppId, name: vendorAppId, email: `${vendorAppId}@test.dev`, role: 'vendor' },
    { upsert: true, new: true },
  );
  await CandyModel.create({
    name: candyId,
    description: 'd',
    price: 2,
    appId: candyId,
    vendor: vendor._id,
    photo: { url: 'u', publicId: 'p' },
  });
  await InventoryModel.create({ candyId, vendorId: vendorAppId, onHand });
  if (onHand > 0) await StockLedgerModel.create({ candyId, type: 'adjusted', delta: onHand, refType: 'seed', refId: candyId });
};

export const item = (candy: string, qty: number) => ({
  candy,
  name: candy,
  price: 2,
  description: 'd',
  qty,
  vendorId: 'vendor-1',
  photo: { url: 'u' },
});

// What Stripe holds for a succeeded payment: the amount, and what order-service attached when starting it.
export const paidIntent = (userId: unknown, lines: CartLine[]) => ({
  status: 'succeeded',
  amount: cartTotalCents(lines),
  metadata: { userId: String(userId), cart: cartDigest(lines) },
});

const checkouts = new Map<string, { user: { _id: unknown }; body: { items: CartLine[] } }>();

export const checkoutReq = (candy: string, qty: number, paymentIntentId = 'pi_1') => {
  const req = { user: buyer, body: { paymentIntentId, address: 'addr', items: [item(candy, qty)] } };
  checkouts.set(paymentIntentId, req);
  return req;
};

// A Stripe lookup for requests made with checkoutReq: each was paid for exactly what it asks to confirm.
export const retrievePaid = async (paymentIntentId: string) => {
  const req = checkouts.get(paymentIntentId);
  if (!req) throw new Error(`no checkout for ${paymentIntentId}`);
  return paidIntent(req.user._id, req.body.items);
};

export const run = async (handler: (req: RequestWithUser, res: Response, next: NextFunction) => Promise<void>, req: object) => {
  const res = { send: jest.fn(), status: jest.fn().mockReturnThis(), json: jest.fn() };
  const next = jest.fn();
  await handler(req as RequestWithUser, res as unknown as Response, next);
  return { res, next };
};

export const onHandOf = async (candyId: string) => (await InventoryModel.findOne({ candyId }))?.onHand;

export const ledgerSum = async (candyId: string) => (await StockLedgerModel.find({ candyId })).reduce((sum, row) => sum + row.delta, 0);

// The inventory.changed events waiting in the outbox, oldest version first.
export const inventoryEvents = async () =>
  (await OutboxModel.find({ topic: 'inventory.changed' }))
    .flatMap(row => row.messages as { key: string; value: string }[])
    .map(message => ({ key: message.key, ...JSON.parse(message.value) }))
    .sort((a, b) => a.version - b.version);
