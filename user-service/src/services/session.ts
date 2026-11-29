import { createHash } from "crypto";
import { v4 as uuidv4 } from "uuid";
import * as jwt from "../lib/jwt";
import { RefreshTokenModel } from "../models/refresh-token.model";
import { UserModel } from "../models/user.model";

const hash = (token: string) => createHash("sha256").update(token).digest("hex");

// A new access and refresh token pair. A sign-in starts a new family; a refresh continues one.
export const issueSession = async (appId: string, familyId: string = uuidv4()) => {
  const refreshToken = jwt.signRefresh(appId);
  await RefreshTokenModel.create({
    userId: appId,
    familyId,
    tokenHash: hash(refreshToken),
    expiresAt: new Date(Date.now() + jwt.REFRESH_TTL_SECONDS * 1000),
  });
  return { accessToken: jwt.signAccess(appId), refreshToken };
};

const revokeFamily = (familyId: string) =>
  RefreshTokenModel.updateMany({ familyId, revokedAt: null }, { revokedAt: new Date() });

const findRecord = async (refreshToken: string) => {
  try {
    jwt.verifyRefresh(refreshToken);
  } catch {
    return null;
  }
  return RefreshTokenModel.findOne({ tokenHash: hash(refreshToken) });
};

// Exchanges a refresh token for a new pair, or returns null. Each token works once: seeing one
// again means it was copied, so everything descended from that sign-in is revoked.
export const rotateSession = async (refreshToken: string) => {
  const record = await findRecord(refreshToken);
  if (!record) return null;

  if (record.revokedAt || record.replacedBy) {
    await revokeFamily(record.familyId);
    return null;
  }
  if (!(await UserModel.exists({ appId: record.userId }))) return null;

  // The replacement exists before the old token is marked used, so that revoking the family at any
  // moment after that mark also revokes the replacement.
  const next = await issueSession(record.userId, record.familyId);
  const claimed = await RefreshTokenModel.findOneAndUpdate(
    { _id: record._id, revokedAt: null, replacedBy: null },
    { replacedBy: hash(next.refreshToken) }
  );
  if (!claimed) {
    // Another request used this token first.
    await revokeFamily(record.familyId);
    return null;
  }
  return next;
};

export const endSession = async (refreshToken: string): Promise<void> => {
  const record = await findRecord(refreshToken);
  if (record) await revokeFamily(record.familyId);
};
