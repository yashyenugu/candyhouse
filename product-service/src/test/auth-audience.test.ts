import { NextFunction, Response } from 'express';
import { sign } from 'jsonwebtoken';
import { AuthMiddleware } from '@/middlewares/auth.middleware';
import { RequestWithUser } from '@/interfaces/auth.interface';
import { UserModel } from '@/models/user.model';

jest.mock('@config', () => ({ SECRET_KEY: 'test-secret' }));

const authenticate = async (audience?: string) => {
  const token = sign({ appId: 'v1' }, 'test-secret', audience ? { audience } : {});
  const next = jest.fn();
  const req = { cookies: {}, header: () => `Bearer ${token}` } as unknown as RequestWithUser;
  await AuthMiddleware(['vendor'])(req, {} as Response, next as NextFunction);
  return next.mock.calls[0][0];
};

beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(UserModel, 'findOne').mockResolvedValue({ toObject: () => ({ appId: 'v1', role: 'vendor' }) } as never);
});

describe('product-service authentication', () => {
  it('accepts an access token', async () => {
    expect(await authenticate('candyhouse:access')).toBeUndefined();
  });

  it.each(['candyhouse:refresh', undefined])('refuses a token with audience %s', async audience => {
    expect(await authenticate(audience)).toMatchObject({ status: 401 });
  });
});
