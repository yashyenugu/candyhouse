import express from "express";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server-core";
import request from "supertest";
import { producer } from "../lib/kafka";
import { OutboxModel } from "../models/outbox.model";
import { UserModel } from "../models/user.model";
import userRouter from "../routers/user.router";
import { relayPendingRows } from "../workers/outbox-relay";

jest.mock("../lib/kafka", () => ({
  producer: { connect: jest.fn(), send: jest.fn() },
}));

const send = producer.send as jest.Mock;

const app = express();
app.use(express.json());
app.use("/users", userRouter);

const body = {
  name: "Test Person",
  email: "person@example.com",
  password: "secret123",
  confirmPassword: "secret123",
};

let mongo: MongoMemoryReplSet;

beforeAll(async () => {
  process.env.JWT_SECRET = "test-secret";
  // Sign-up uses a transaction, which needs a replica set.
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(mongo.getUri());
  await Promise.all([UserModel.init(), OutboxModel.init()]);
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

beforeEach(async () => {
  await Promise.all([UserModel.deleteMany({}), OutboxModel.deleteMany({})]);
  send.mockReset();
});

describe.each([
  ["/users/register", "user"],
  ["/users/register-vendor", "vendor"],
])("POST %s", (path, expectedRole) => {
  it.each([undefined, "admin", "vendor", "user"])(
    `creates a "${expectedRole}" when the body sends role %s`,
    async (role) => {
      const res = await request(app)
        .post(path)
        .send({ ...body, role });

      expect(res.status).toBe(201);
      expect(res.body.user.role).toBe(expectedRole);
      expect(res.body.user.password).toBeUndefined();
      expect(res.body.accessToken).toEqual(expect.any(String));
      expect(res.body.refreshToken).toEqual(expect.any(String));

      const stored = await UserModel.findOne({ email: body.email });
      expect(stored?.role).toBe(expectedRole);

      // The role the other services replicate is the stored one.
      expect(await OutboxModel.countDocuments()).toBe(1);
      const row = await OutboxModel.findOne();
      const [message] = row?.messages as { key: string; value: string }[];
      expect(row?.topic).toBe("user");
      expect(message.key).toBe(stored?.appId);
      expect(JSON.parse(message.value)).toEqual(res.body.user);
      expect(JSON.parse(message.value).role).toBe(expectedRole);
    }
  );

  it("rejects an invalid body without creating a user", async () => {
    const res = await request(app)
      .post(path)
      .send({ ...body, password: "123" });

    expect(res.status).toBe(400);
    expect(await UserModel.countDocuments()).toBe(0);
  });

  it("rejects an email that is already registered", async () => {
    await request(app).post("/users/register").send(body);

    const res = await request(app).post(path).send(body);

    expect(res.status).toBe(400);
    expect(await UserModel.countDocuments()).toBe(1);
  });
});

describe("sign-up and the outbox", () => {
  const signUp = () => request(app).post("/users/register").send(body);

  beforeEach(() => {
    jest.spyOn(console, "log").mockImplementation(() => undefined);
    jest.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it("works while Kafka is unavailable, leaving one pending row that is sent once Kafka returns", async () => {
    send.mockRejectedValue(new Error("broker down"));

    const res = await signUp();
    await relayPendingRows();

    expect(res.status).toBe(201);
    expect(await OutboxModel.countDocuments({ status: "pending" })).toBe(1);

    send.mockReset();
    await relayPendingRows();
    await relayPendingRows();

    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0].messages[0].key).toBe(res.body.user.appId);
    expect(await OutboxModel.countDocuments({ status: "sent" })).toBe(1);
  });

  it("saves no user when the outbox row cannot be written", async () => {
    jest.spyOn(OutboxModel, "create").mockRejectedValueOnce(new Error("outbox write failed"));

    const res = await signUp();

    expect(res.status).not.toBe(201);
    expect(await UserModel.countDocuments()).toBe(0);
    expect(await OutboxModel.countDocuments()).toBe(0);
  });

  it("keeps the password and its hash out of the outbox row", async () => {
    await signUp();

    const stored = await UserModel.findOne({ email: body.email }).select("+password");
    const row = JSON.stringify(await OutboxModel.findOne().lean());

    expect(stored?.password).toEqual(expect.any(String));
    expect(row).toContain(body.email);
    expect(row).not.toContain(body.password);
    expect(row).not.toContain(stored?.password);
    expect(row).not.toMatch(/password/i);
  });

  it("answers 400, not 500, to the loser of two sign-ups with one email", async () => {
    // Both get past the "already exists" check, as two requests arriving together can.
    jest.spyOn(UserModel, "findOne").mockResolvedValue(null);

    const results = await Promise.all([signUp(), signUp()]);
    jest.restoreAllMocks();

    expect(results.map((res) => res.status).sort()).toEqual([201, 400]);
    expect(results.find((res) => res.status === 400)?.body).toEqual({ message: "User with email already exists" });
    expect(await UserModel.countDocuments()).toBe(1);
    expect(await OutboxModel.countDocuments()).toBe(1);
  });
});
