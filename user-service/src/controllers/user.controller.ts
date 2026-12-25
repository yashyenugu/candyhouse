import { UserModel } from "../models/user.model";
import { ExpressResponse } from "../utils/types/express";
import { Role } from "../utils/types/user";
import * as jwt from "../lib/jwt";
import { endSession, issueSession, rotateSession } from "../services/session";
import {
  loginInputSchema,
  refreshInputSchema,
  registerInputSchema,
} from "../utils/schemas/user";
import { z } from "zod";
import mongoose from "mongoose";
import { addUserEvent } from "../models/outbox.model";
import { wakeOutboxRelay } from "../workers/outbox-relay";
import { v4 as uuidv4 } from "uuid";


const emailTaken = { message: "User with email already exists" };

// Duplicate key on the unique email index: another sign-up with this email committed first.
const isDuplicateEmail = (error: unknown): boolean => {
  const { code, keyPattern } = (error ?? {}) as { code?: number; keyPattern?: Record<string, unknown> };
  return code === 11000 && Boolean(keyPattern?.email);
};

// The role is bound here by the route, never read from the request body.
// Admins are not creatable over HTTP at all; see src/scripts/seed-admin.ts.
const registerAs = (role: Role.User | Role.Vendor): ExpressResponse => async (req, res, next) => {
  try {
    const { name, email, password }: z.infer<typeof registerInputSchema> =
      req.body;

    // Check if a user with the same name already exists
    const existingUser = await UserModel.findOne({ email });

    if (existingUser) {
      return res.status(400).json(emailTaken);
    }

    // createCookie(user._id, req, res);

    const appId = uuidv4();
    // The account and the event announcing it commit together. The relay publishes it, so sign-up
    // does not depend on Kafka being up.
    const session = await mongoose.startSession();
    let user!: InstanceType<typeof UserModel>;
    try {
      await session.withTransaction(async () => {
        // With a session, create() needs an array or the session is ignored.
        [user] = await UserModel.create([{ name, email, password, role, appId }], { session });
        await addUserEvent(user, session);
      });
    } finally {
      await session.endSession();
    }
    wakeOutboxRelay();

    res.status(201).json({
      ...(await issueSession(user.appId)),
      user,
    });
  } catch (err: any) {
    if (isDuplicateEmail(err)) {
      return res.status(400).json(emailTaken);
    }
    next(err);
  }
};

export const signup = registerAs(Role.User);

export const vendorSignup = registerAs(Role.Vendor);

export const login: ExpressResponse = async (req, res, next) => {
  try {
    const { email, password }: z.infer<typeof loginInputSchema> = req.body;

    // Check if a user with the same name already exists
    const user = await UserModel.findOne({
      email,
    }).select("+password");

    if (!user || !user.checkPassword(password, user.password)) {
      return res.status(400).json({
        message: "Invalid Credentials",
      });
    }

    res.status(201).json({
      ...(await issueSession(user.appId)),
      user,
    });
  } catch (err: any) {
    next(err);
  }
};

export const refresh: ExpressResponse = async (req, res, next) => {
  try {
    const { refreshToken }: z.infer<typeof refreshInputSchema> = req.body;

    const session = await rotateSession(refreshToken);
    if (!session) {
      return res.status(401).json({
        message: "Please sign in again",
      });
    }

    res.status(200).json(session);
  } catch (err: any) {
    next(err);
  }
};

// Signing out succeeds even for a token that is already invalid.
export const logout: ExpressResponse = async (req, res, next) => {
  try {
    const { refreshToken }: z.infer<typeof refreshInputSchema> = req.body;
    await endSession(refreshToken);
    res.status(204).end();
  } catch (err: any) {
    next(err);
  }
};

export const getUser: ExpressResponse = async (req, res, next) => {
  try {
    const header = req.headers.authorization;
    const token = header?.startsWith("Bearer ") ? header.split(" ")[1] : undefined;

    if (!token) {
      return res.status(401).json({
        message: "Token not provided",
      });
    }

    // Verify the token; a bad or expired token is the caller's problem (401), not a server error.
    let decodedToken: any;
    try {
      decodedToken = jwt.verifyAccess(token);
    } catch {
      return res.status(401).json({
        message: "Invalid token",
      });
    }

    if (!decodedToken || typeof decodedToken === "string") {
      return res.status(401).json({
        message: "Invalid token",
      });
    }

    // Assuming that `decodedToken` contains the user data or user ID
    const userId = decodedToken.appId;

    // Retrieve user data from the database using the user ID
    const user = await UserModel.findOne({appId: userId});

    if (!user) {
      return res.status(404).json({
        message: "User not found",
      });
    }

    // Return user data in the response
    res.status(200).json({
      user,
    });
  } catch (err: any) {
    next(err);
  }
};
