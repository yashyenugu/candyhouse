import express from "express";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server-core";
import request from "supertest";
import { getRedis } from "../lib/redis";
import userRouter from "../routers/user.router";
import { fakeRedis, windows } from "./helpers/fake-redis";

jest.mock("../lib/kafka", () => ({ producer: { connect: jest.fn(), send: jest.fn() } }));
jest.mock("../lib/redis", () => ({ getRedis: jest.fn() }));

const redis = getRedis as jest.Mock;
const app = express();
app.set("trust proxy", 1);
app.use(express.json());
app.use("/users", userRouter);

let mongo: MongoMemoryServer;

beforeAll(async () => {
  process.env.JWT_SECRET = "test-secret";
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
});
afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});
beforeEach(() => {
  windows.clear();
  redis.mockReturnValue(fakeRedis);
  jest.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => jest.useRealTimers());

let attempt = 0;
// A different account every time unless one is named.
const login = (ip: string, email = `user${++attempt}@example.com`) =>
  request(app).post("/users/login").set("X-Forwarded-For", ip).send({ email, password: "wrong-password" });

describe("sign-in rate limits", () => {
  it("refuses the 11th attempt in a minute from one address", async () => {
    for (let i = 0; i < 10; i++) expect((await login("1.1.1.1")).status).toBe(400);

    const res = await login("1.1.1.1");

    expect(res.status).toBe(429);
    expect(Number(res.headers["retry-after"])).toBeGreaterThan(0);
    expect((await login("2.2.2.2")).status).toBe(400);
  });

  it("refuses the 6th attempt on one account, from any address and in any letter case", async () => {
    for (let i = 0; i < 5; i++) expect((await login(`3.0.0.${i}`, "victim@example.com")).status).toBe(400);

    expect((await login("3.0.0.99", "Victim@Example.com")).status).toBe(429);
    expect((await login("3.0.0.99", "someone.else@example.com")).status).toBe(400);
  });

  it("allows attempts again once the window has passed", async () => {
    for (let i = 0; i < 10; i++) await login("4.4.4.4");
    const later = Date.now() + 61 * 1000;
    jest.spyOn(Date, "now").mockReturnValue(later);

    expect((await login("4.4.4.4")).status).toBe(400);
    jest.restoreAllMocks();
  });

  it("counts both sign-up routes together", async () => {
    const signUp = (path: string) => request(app).post(path).set("X-Forwarded-For", "5.5.5.5").send({});
    for (let i = 0; i < 5; i++) {
      await signUp("/users/register");
      await signUp("/users/register-vendor");
    }

    expect((await signUp("/users/register")).status).toBe(429);
    expect((await signUp("/users/register-vendor")).status).toBe(429);
  });

  it("lets requests through when Redis fails or is not configured", async () => {
    redis.mockReturnValue({ eval: async () => Promise.reject(new Error("redis is down")) });
    for (let i = 0; i < 12; i++) expect((await login("6.6.6.6")).status).toBe(400);

    redis.mockReturnValue(undefined);
    expect((await login("6.6.6.6")).status).toBe(400);
  });
});
