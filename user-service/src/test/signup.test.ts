import express from "express";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server-core";
import request from "supertest";
import { producer } from "../lib/kafka";
import { UserModel } from "../models/user.model";
import userRouter from "../routers/user.router";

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

let mongo: MongoMemoryServer;

beforeAll(async () => {
  process.env.JWT_SECRET = "test-secret";
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  await UserModel.init();
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

beforeEach(async () => {
  await UserModel.deleteMany({});
  send.mockClear();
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
      expect(send).toHaveBeenCalledTimes(1);
      const event = JSON.parse(send.mock.calls[0][0].messages[0].value);
      expect(event.role).toBe(expectedRole);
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
