import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server-core";
import { producer } from "../lib/kafka";
import { UserModel } from "../models/user.model";
import { seedAdmin } from "../scripts/seed-admin";

jest.mock("../lib/kafka", () => ({
  producer: { connect: jest.fn(), send: jest.fn() },
}));

const connect = producer.connect as jest.Mock;
const send = producer.send as jest.Mock;

const env = {
  ADMIN_EMAIL: "Admin@Example.com",
  ADMIN_PASSWORD: "supersecret",
  ADMIN_NAME: "Admin",
};

let mongo: MongoMemoryServer;

beforeAll(async () => {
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
  jest.resetAllMocks();
  jest.spyOn(console, "log").mockImplementation(() => undefined);
});

describe("seedAdmin", () => {
  it("creates an admin with a hashed password and publishes the user event", async () => {
    expect(await seedAdmin(env)).toBe("created");

    const user = await UserModel.findOne({
      email: env.ADMIN_EMAIL,
    }).select("+password");
    expect(user?.role).toBe("admin");
    expect(user?.checkPassword(env.ADMIN_PASSWORD, user.password)).toBe(true);

    expect(send).toHaveBeenCalledTimes(1);
    const { topic, messages } = send.mock.calls[0][0];
    expect(topic).toBe("user");
    expect(messages[0].key).toBe(user?.appId);
    const event = JSON.parse(messages[0].value);
    expect(event.role).toBe("admin");
    expect(event.password).toBeUndefined();
  });

  it("does nothing when re-run", async () => {
    await seedAdmin(env);

    expect(await seedAdmin(env)).toBe("exists");
    expect(await UserModel.countDocuments()).toBe(1);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("does not promote an existing non-admin with the same email", async () => {
    await UserModel.create({
      name: "squatter",
      email: env.ADMIN_EMAIL,
      password: "otherpassword",
      appId: "existing-user",
    });

    expect(await seedAdmin(env)).toBe("exists");
    const user = await UserModel.findOne({ appId: "existing-user" });
    expect(user?.role).toBe("user");
    expect(send).not.toHaveBeenCalled();
  });

  it("creates nothing when Kafka is unreachable", async () => {
    connect.mockRejectedValueOnce(new Error("broker down"));

    await expect(seedAdmin(env)).rejects.toThrow("broker down");
    expect(await UserModel.countDocuments()).toBe(0);
  });

  it("rolls the user back when publishing fails, so a re-run succeeds", async () => {
    send.mockRejectedValueOnce(new Error("send failed"));

    await expect(seedAdmin(env)).rejects.toThrow("send failed");
    expect(await UserModel.countDocuments()).toBe(0);

    expect(await seedAdmin(env)).toBe("created");
    expect(await UserModel.countDocuments()).toBe(1);
  });

  it.each(["ADMIN_EMAIL", "ADMIN_PASSWORD", "ADMIN_NAME"] as const)(
    "fails when %s is missing",
    async (key) => {
      await expect(seedAdmin({ ...env, [key]: undefined })).rejects.toThrow(key);
      expect(await UserModel.countDocuments()).toBe(0);
    }
  );
});
