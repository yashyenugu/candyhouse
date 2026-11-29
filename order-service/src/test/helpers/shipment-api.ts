import { sign } from 'jsonwebtoken';
import request from 'supertest';
import { App } from '@/app';
import { UserModel } from '@/models/user.model';
import { ShipmentRoute } from '@/routes/shipment.route';

export const TEST_SECRET = 'test-secret';

// The real routes, auth middleware included. Test files mock @config to supply TEST_SECRET.
export const api = () => request(new App([new ShipmentRoute()]).getServer());

export const signInAs = async (appId: string, role: 'user' | 'vendor' | 'admin') => {
  await UserModel.findOneAndUpdate({ appId }, { appId, name: appId, email: `${appId}@test.dev`, role }, { upsert: true });
  return `Bearer ${sign({ appId }, TEST_SECRET, { audience: 'candyhouse:access' })}`;
};
