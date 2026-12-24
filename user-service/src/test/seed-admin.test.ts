import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server-core";
import { OutboxModel } from "../models/outbox.model";
import { UserModel } from "../models/user.model";
import { seedAdmin } from "../scripts/seed-admin";

const env = {
  ADMIN_EMAIL: "Admin@Example.com",
  ADMIN_PASSWORD: "supersecret",
  ADMIN_NAME: "Admin",
};

let mongo: MongoMemoryReplSet;

beforeAll(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(mongo.getUri());
  await UserModel.init();
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

beforeEach(async () => {
  await Promise.all([UserModel.deleteMany({}), OutboxModel.deleteMany({})]);
  jest.restoreAllMocks();
  jest.spyOn(console, "log").mockImplementation(() => undefined);
});

describe("seedAdmin", () => {
  it("creates an admin with a hashed password and queues the user event", async () => {
    expect(await seedAdmin(env)).toBe("created");

    const user = await UserModel.findOne({
      email: env.ADMIN_EMAIL,
    }).select("+password");
    expect(user?.role).toBe("admin");
    expect(user?.checkPassword(env.ADMIN_PASSWORD, user.password)).toBe(true);

    expect(await OutboxModel.countDocuments({ status: "pending" })).toBe(1);
    const row = await OutboxModel.findOne();
    const messages = row?.messages as { key: string; value: string }[];
    expect(row?.topic).toBe("user");
    expect(messages[0].key).toBe(user?.appId);
    const event = JSON.parse(messages[0].value);
    expect(event.role).toBe("admin");
    expect(event.password).toBeUndefined();
  });

  it("does nothing when re-run", async () => {
    await seedAdmin(env);

    expect(await seedAdmin(env)).toBe("exists");
    expect(await UserModel.countDocuments()).toBe(1);
    expect(await OutboxModel.countDocuments()).toBe(1);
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
    expect(await OutboxModel.countDocuments()).toBe(0);
  });

  it("creates nothing when the event cannot be queued, so a re-run succeeds", async () => {
    jest.spyOn(console, "log").mockImplementation(() => undefined);
    jest.spyOn(OutboxModel, "create").mockRejectedValueOnce(new Error("outbox write failed"));

    await expect(seedAdmin(env)).rejects.toThrow("outbox write failed");
    expect(await UserModel.countDocuments()).toBe(0);

    expect(await seedAdmin(env)).toBe("created");
    expect(await OutboxModel.countDocuments()).toBe(1);
  });

  it.each(["ADMIN_EMAIL", "ADMIN_PASSWORD", "ADMIN_NAME"] as const)(
    "fails when %s is missing",
    async (key) => {
      await expect(seedAdmin({ ...env, [key]: undefined })).rejects.toThrow(key);
      expect(await UserModel.countDocuments()).toBe(0);
    }
  );
});
