import * as jwt from "jsonwebtoken";
import { v4 as uuidv4 } from "uuid";

// The audience separates the two kinds of token: services accept only access tokens, and only
// /users/refresh accepts refresh tokens. product-service and order-service check the same value.
export const ACCESS_AUDIENCE = "candyhouse:access";
export const REFRESH_AUDIENCE = "candyhouse:refresh";
export const ACCESS_TTL_SECONDS = 15 * 60;
export const REFRESH_TTL_SECONDS = 30 * 24 * 60 * 60;

export interface TokenPayload {
  appId: string;
}

const sign = (appId: string, audience: string, expiresIn: number) =>
  // The unique id makes every token distinct, even two issued in the same second.
  jwt.sign({ appId }, process.env.JWT_SECRET!, { audience, expiresIn, jwtid: uuidv4() });

const verify = (token: string, audience: string) =>
  jwt.verify(token, process.env.JWT_SECRET!, { audience }) as TokenPayload;

export const signAccess = (appId: string) => sign(appId, ACCESS_AUDIENCE, ACCESS_TTL_SECONDS);
export const signRefresh = (appId: string) => sign(appId, REFRESH_AUDIENCE, REFRESH_TTL_SECONDS);
export const verifyAccess = (token: string) => verify(token, ACCESS_AUDIENCE);
export const verifyRefresh = (token: string) => verify(token, REFRESH_AUDIENCE);
