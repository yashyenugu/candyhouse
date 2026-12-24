import express from "express";
import * as jsonwebtoken from "jsonwebtoken";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server-core";
import request from "supertest";
import * as jwt from "../lib/jwt";
import { RefreshTokenModel } from "../models/refresh-token.model";
import { UserModel } from "../models/user.model";
import userRouter from "../routers/user.router";

jest.mock("../lib/kafka", () => ({ producer: { connect: jest.fn(), send: jest.fn() } }));

const app = express();
app.use(express.json());
app.use("/users", userRouter);

const credentials = { email: "person@example.com", password: "secret123" };
let mongo: MongoMemoryServer;

beforeAll(async () => {
  process.env.JWT_SECRET = "test-secret";
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  await Promise.all([UserModel.init(), RefreshTokenModel.init()]);
});
afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});
beforeEach(async () => {
  await Promise.all([UserModel.deleteMany({}), RefreshTokenModel.deleteMany({})]);
  await UserModel.create({ ...credentials, name: "p", appId: "app-1" });
});

const login = async () => (await request(app).post("/users/login").send(credentials)).body;
const refresh = (refreshToken: string) => request(app).post("/users/refresh").send({ refreshToken });
const verify = (token: string) => request(app).get("/users/verify").set("Authorization", `Bearer ${token}`);
const claims = (token: string) => jsonwebtoken.decode(token) as { aud: string; exp: number; iat: number };

describe("sign in", () => {
  it("returns a 15 minute access token and a 30 day refresh token", async () => {
    const { accessToken, refreshToken, user } = await login();

    expect(user.email).toBe(credentials.email);
    expect(claims(accessToken).exp - claims(accessToken).iat).toBe(15 * 60);
    expect(claims(refreshToken).exp - claims(refreshToken).iat).toBe(30 * 24 * 60 * 60);
    expect((await verify(accessToken)).status).toBe(200);
  });

  it("accepts the email typed in capitals", async () => {
    const response = await request(app)
      .post("/users/login")
      .send({ ...credentials, email: credentials.email.toUpperCase() });

    expect(response.status).toBe(201);
    expect(response.body.user.email).toBe(credentials.email);
  });

  it("stores only a hash of the refresh token", async () => {
    const { refreshToken } = await login();

    const stored = await RefreshTokenModel.find().lean();
    expect(stored).toHaveLength(1);
    expect(JSON.stringify(stored)).not.toContain(refreshToken);
  });

  it("does not accept either kind of token in place of the other", async () => {
    const { accessToken, refreshToken } = await login();

    expect((await verify(refreshToken)).status).toBe(401);
    expect((await refresh(accessToken)).status).toBe(401);
  });

  it("rejects an expired access token and a token without an audience", async () => {
    const old = jsonwebtoken.sign({ appId: "app-1" }, "test-secret");
    const expired = jsonwebtoken.sign({ appId: "app-1", exp: 1 }, "test-secret", { audience: jwt.ACCESS_AUDIENCE });

    expect((await verify(old)).status).toBe(401);
    expect((await verify(expired)).status).toBe(401);
  });
});

describe("POST /users/refresh", () => {
  it("exchanges a refresh token for a new working pair", async () => {
    const first = await login();

    const res = await refresh(first.refreshToken);

    expect(res.status).toBe(200);
    expect(res.body.refreshToken).not.toBe(first.refreshToken);
    expect((await verify(res.body.accessToken)).status).toBe(200);
    expect((await refresh(res.body.refreshToken)).status).toBe(200);
  });

  it("revokes the whole chain when a used token is presented again", async () => {
    const first = await login();
    const second = (await refresh(first.refreshToken)).body;
    const third = (await refresh(second.refreshToken)).body;

    expect((await refresh(first.refreshToken)).status).toBe(401);

    expect((await refresh(third.refreshToken)).status).toBe(401);
    expect(await RefreshTokenModel.countDocuments({ revokedAt: null })).toBe(0);
  });

  it("leaves other sign-ins alone when one chain is revoked", async () => {
    const stolen = await login();
    const other = await login();
    await refresh(stolen.refreshToken);
    await refresh(stolen.refreshToken);

    expect((await refresh(other.refreshToken)).status).toBe(200);
  });

  it("lets only one of two simultaneous uses win, and then revokes the chain", async () => {
    const { refreshToken } = await login();

    const results = await Promise.all([refresh(refreshToken), refresh(refreshToken), refresh(refreshToken)]);

    expect(results.filter((r) => r.status === 200).length).toBeLessThanOrEqual(1);
    expect(await RefreshTokenModel.countDocuments({ revokedAt: null })).toBe(0);
  });

  it("refuses a token for a user who no longer exists, an unknown token and a missing one", async () => {
    const { refreshToken } = await login();

    expect((await refresh(jwt.signRefresh("app-1"))).status).toBe(401);
    expect((await refresh("garbage")).status).toBe(401);
    expect((await request(app).post("/users/refresh").send({})).status).toBe(400);
    await UserModel.deleteMany({});
    expect((await refresh(refreshToken)).status).toBe(401);
  });
});

describe("POST /users/logout", () => {
  it("revokes the chain, so a revoked token is refused", async () => {
    const first = await login();
    const second = (await refresh(first.refreshToken)).body;

    expect((await request(app).post("/users/logout").send({ refreshToken: second.refreshToken })).status).toBe(204);

    expect((await refresh(second.refreshToken)).status).toBe(401);
  });

  it("succeeds for a token that is already invalid", async () => {
    expect((await request(app).post("/users/logout").send({ refreshToken: "garbage" })).status).toBe(204);
  });
});
