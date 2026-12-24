import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server-core";
import { withRequestId } from "../lib/context";
import { OutboxModel } from "../models/outbox.model";
import { relayPendingRows, startOutboxRelay, stopOutboxRelay, wakeOutboxRelay } from "../workers/outbox-relay";

const mockSend = jest.fn();
jest.mock("../lib/kafka", () => ({
  producer: { connect: jest.fn(), send: (...args: unknown[]) => mockSend(...args) },
}));

type Sent = { topic: string; messages: { key: string; value: string; headers: Record<string, string> }[] };
const sentKeys = () => mockSend.mock.calls.map((call) => (call[0] as Sent).messages[0].key);

let replset: MongoMemoryReplSet;

const seedRow = (key: string, fields: Record<string, unknown> = {}) =>
  OutboxModel.create({ topic: "user", messages: [{ key, value: "{}" }], ...fields });
const secondsAgo = (seconds: number) => new Date(Date.now() - seconds * 1000);
const statusOf = async (id: unknown) => (await OutboxModel.findById(id))?.status;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const waitFor = async (condition: () => boolean | Promise<boolean>) => {
  for (let i = 0; i < 200; i++) {
    if (await condition()) return;
    await sleep(10);
  }
  throw new Error("condition not met");
};
// A send that stays in flight until released.
const holdNextSend = () => {
  let release: () => void = () => undefined;
  mockSend.mockImplementationOnce(() => new Promise<void>((resolve) => (release = resolve)));
  return () => release();
};

beforeAll(async () => {
  replset = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replset.getUri());
  await OutboxModel.init();
});

afterAll(async () => {
  await mongoose.disconnect();
  await replset.stop();
});

beforeEach(async () => {
  jest.spyOn(console, "log").mockImplementation(() => undefined);
  jest.spyOn(console, "error").mockImplementation(() => undefined);
  mockSend.mockReset();
  mockSend.mockResolvedValue([]);
  await OutboxModel.deleteMany({});
});

afterEach(async () => {
  await stopOutboxRelay();
});

describe("order", () => {
  it("publishes oldest first, by creation time and then id", async () => {
    const at = secondsAgo(1);
    await seedRow("second", { _id: new mongoose.Types.ObjectId("000000000000000000000002"), createdAt: at });
    await seedRow("third");
    await seedRow("first", { _id: new mongoose.Types.ObjectId("000000000000000000000001"), createdAt: at });

    await relayPendingRows();

    expect(sentKeys()).toEqual(["first", "second", "third"]);
    expect(await OutboxModel.countDocuments({ status: "sent" })).toBe(3);
  });

  it("stops at a row that fails, and retries it on the next pass before any newer one", async () => {
    const first = await seedRow("first", { createdAt: secondsAgo(2) });
    const second = await seedRow("second");
    mockSend.mockRejectedValueOnce(new Error("broker down"));

    await relayPendingRows();

    expect(sentKeys()).toEqual(["first"]);
    const failed = await OutboxModel.findById(first._id);
    expect(failed).toMatchObject({ status: "pending", attempts: 1, lastError: "broker down" });
    // Released, so the next tick does not wait out the lease.
    expect(failed?.leasedAt).toBeUndefined();
    expect(await statusOf(second._id)).toBe("pending");

    await relayPendingRows();

    expect(sentKeys()).toEqual(["first", "first", "second"]);
    const calls = mockSend.mock.calls.map((call) => (call[0] as Sent).messages[0].headers.eventId);
    expect(calls[0]).toBe(calls[1]);
  });

  it("waits, and skips nothing, while another instance holds the oldest row", async () => {
    await seedRow("held", { createdAt: secondsAgo(2), leasedBy: "other", leasedAt: new Date() });
    await seedRow("newer");

    await relayPendingRows();

    expect(mockSend).not.toHaveBeenCalled();
  });

  it("takes over a row whose holder stopped renewing its lease", async () => {
    await seedRow("abandoned", { createdAt: secondsAgo(60), leasedBy: "dead", leasedAt: secondsAgo(31) });
    await seedRow("newer");

    await relayPendingRows({ leaseMs: 30000 });

    expect(sentKeys()).toEqual(["abandoned", "newer"]);
  });

  it("keeps the lease while a send outlasts it, so a second relay cannot overtake", async () => {
    await seedRow("slow", { createdAt: secondsAgo(2) });
    await seedRow("newer");
    const release = holdNextSend();

    const first = relayPendingRows({ leaseMs: 300 });
    await waitFor(() => mockSend.mock.calls.length === 1);
    await sleep(700);
    await relayPendingRows({ leaseMs: 300 });

    expect(sentKeys()).toEqual(["slow"]);
    release();
    await first;
    expect(sentKeys()).toEqual(["slow", "newer"]);
  });
});

describe("promptness", () => {
  // A timer this long never fires during a test, so only a wake-up can publish.
  const noTimer = { intervalMs: 3600000 };

  it("publishes a row as soon as it is woken, however new the row is", async () => {
    startOutboxRelay(noTimer);
    await sleep(100);
    const row = await seedRow("new");

    wakeOutboxRelay();

    await waitFor(async () => (await statusOf(row._id)) === "sent");
  });

  it("does not lose a wake-up that arrives while a pass is running", async () => {
    let fail: (error: Error) => void = () => undefined;
    mockSend.mockImplementationOnce(() => new Promise<void>((_resolve, reject) => (fail = reject)));
    const row = await seedRow("first");
    startOutboxRelay(noTimer);
    await waitFor(() => mockSend.mock.calls.length === 1);

    // The running pass ends on the failure; only the remembered wake-up can start another.
    wakeOutboxRelay();
    fail(new Error("broker down"));

    await waitFor(async () => (await statusOf(row._id)) === "sent");
  });

  it("falls back to the timer when nothing wakes it", async () => {
    startOutboxRelay({ intervalMs: 20 });
    await sleep(100);

    const row = await seedRow("unannounced");

    await waitFor(async () => (await statusOf(row._id)) === "sent");
  });

  it("sends the row's own request id, not the one of the request that woke it", async () => {
    startOutboxRelay(noTimer);
    await sleep(100);
    await seedRow("own", { requestId: "req-writer" });
    await seedRow("none");

    withRequestId("req-waker", wakeOutboxRelay);
    await waitFor(() => mockSend.mock.calls.length === 2);

    const headers = mockSend.mock.calls.map((call) => (call[0] as Sent).messages[0].headers);
    expect(headers[0]["x-request-id"]).toBe("req-writer");
    expect(headers[1]["x-request-id"]).toBeUndefined();
  });
});

describe("stop", () => {
  it("finishes the row in flight and takes no further rows", async () => {
    const first = await seedRow("first", { createdAt: secondsAgo(2) });
    const second = await seedRow("second");
    const release = holdNextSend();
    startOutboxRelay({ intervalMs: 10 });
    await waitFor(() => mockSend.mock.calls.length === 1);

    const stopped = stopOutboxRelay();
    release();
    await stopped;

    expect(await statusOf(first._id)).toBe("sent");
    expect(await statusOf(second._id)).toBe("pending");
  });
});
