import request from 'supertest';
import { App } from '@/app';
import OrderModel from '@/models/order.model';
import { OrderRoute } from '@/routes/order.route';
import { UserModel } from '@/models/user.model';
import { signInAs } from './shipment-api';
import { item } from './stock-db';

export const orderApi = () => request(new App([new OrderRoute()]).getServer());

export const signInCustomer = async (appId = 'buyer-1') => {
  const token = await signInAs(appId, 'user');
  const user = await UserModel.findOne({ appId });
  return { token, id: String(user?._id) };
};

let payments = 0;

// An order for two units of the candy, written directly in the given status.
export const seedOrder = async (userId: string, status: string, candyId = 'mint') =>
  String(
    (await OrderModel.create({ user: userId, items: [item(candyId, 2)], address: 'a', price: 4, status, paymentId: `pi_seed_${++payments}` }))._id,
  );
