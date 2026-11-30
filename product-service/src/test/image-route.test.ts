import cookieParser from 'cookie-parser';
import express from 'express';
import { sign } from 'jsonwebtoken';
import request from 'supertest';
import { ErrorMiddleware } from '@/middlewares/error.middleware';
import { UserModel } from '@/models/user.model';
import { ImageRoutes } from '@/routes/image.route';

jest.mock('@config', () => ({
  SECRET_KEY: 'test-secret',
  CLOUDINARY_API_KEY: 'key',
  CLOUDINARY_API_SECRET: 'secret',
  CLOUDINARY_CLOUD_NAME: 'cloud',
}));

const app = express().use(cookieParser()).use('/', new ImageRoutes().router).use(ErrorMiddleware);

const tokenFor = (role: string) => {
  jest.spyOn(UserModel, 'findOne').mockResolvedValue({ toObject: () => ({ appId: 'u1', role }) } as never);
  return `Bearer ${sign({ appId: 'u1' }, 'test-secret', { audience: 'candyhouse:access' })}`;
};

beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

describe('GET /image', () => {
  it('refuses a visitor who is not signed in', async () => {
    const res = await request(app).get('/image');

    expect(res.status).toBe(401);
    expect(res.body.signature).toBeUndefined();
  });

  it.each(['user', 'admin'])('refuses a %s', async role => {
    const res = await request(app).get('/image').set('Authorization', tokenFor(role));

    expect(res.status).toBe(401);
    expect(res.body.signature).toBeUndefined();
  });

  it('gives a vendor a signed upload', async () => {
    const res = await request(app).get('/image').set('Authorization', tokenFor('vendor'));

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      folder: 'candies',
      api_key: 'key',
      url: 'https://api.cloudinary.com/v1_1/cloud/image/upload',
      signature: expect.any(String),
    });
  });
});
