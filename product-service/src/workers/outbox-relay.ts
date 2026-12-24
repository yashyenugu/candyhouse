import { AsyncResource } from 'async_hooks';
import { v4 as uuidv4 } from 'uuid';
import { producer } from '@/lib/kafka';
import OutboxModel from '@/models/outbox.model';
import { logger } from '@utils/logger';
import { currentRequestId, withRequestId } from '@/lib/context';
import { captureTraceContext, inSpan, SpanKind } from '@/lib/tracing';

// Publishes outbox rows strictly in the order they were written: it only ever looks at the oldest
// pending row, and goes no further until that row is sent. A newer event therefore never overtakes an
// older one, at the price that a row which cannot be sent holds back every row behind it.

export interface OutboxRelayOptions {
  // The backup timer. Request handlers wake the relay as soon as they commit.
  intervalMs?: number;
  // How long a row stays with a relay that has stopped renewing it, before another takes it over.
  leaseMs?: number;
}

const positiveInt = (value: string | undefined, fallback: number): number => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
};

const resolveOptions = (opts: OutboxRelayOptions): Required<OutboxRelayOptions> => ({
  intervalMs: opts.intervalMs ?? positiveInt(process.env.OUTBOX_RELAY_INTERVAL_MS, 1000),
  leaseMs: opts.leaseMs ?? positiveInt(process.env.OUTBOX_RELAY_LEASE_MS, 30000),
});

const reason = (error: unknown): string => (error instanceof Error ? error.message : String(error));

// Takes the oldest pending row, or nothing. If another relay holds that row, this one waits rather than
// moving on to a newer row.
const claimOldest = async (leaseMs: number, owner: string) => {
  const oldest = await OutboxModel.findOne({ status: 'pending' }, { _id: 1 }).sort({ createdAt: 1, _id: 1 });
  if (!oldest) return null;
  return OutboxModel.findOneAndUpdate(
    {
      _id: oldest._id,
      status: 'pending',
      // null also matches rows that were never leased.
      $or: [{ leasedAt: null }, { leasedAt: { $lte: new Date(Date.now() - leaseMs) } }],
    },
    { $set: { leasedAt: new Date(), leasedBy: owner } },
    { new: true },
  );
};

type ClaimedRow = NonNullable<Awaited<ReturnType<typeof claimOldest>>>;

const send = async (row: ClaimedRow): Promise<void> => {
  const id = String(row._id);
  const messages = row.messages as { key: string; value: string }[];
  await producer.connect();
  await inSpan(`${row.topic} publish`, SpanKind.PRODUCER, row.trace, () => {
    const requestId = currentRequestId();
    const carried = { ...captureTraceContext(), ...(requestId ? { 'x-request-id': requestId } : {}) };
    return producer.send({
      topic: row.topic,
      // The id is the same on every attempt: outbox row id plus the message's position.
      messages: messages.map((message, position) => ({ ...message, headers: { ...carried, eventId: `${id}:${position}` } })),
    });
  });
};

// Resolves with false if the send failed, in which case the row is released for the next pass.
// Delivery is at least once: a crash between the send and the update publishes the row again.
const publishRow = async (row: ClaimedRow, leaseMs: number, owner: string): Promise<boolean> => {
  const held = { _id: row._id, status: 'pending', leasedBy: owner };
  // A slow send must not outlast the lease, or another relay would publish this row and newer ones first.
  const renewal = setInterval(() => {
    OutboxModel.updateOne(held, { $set: { leasedAt: new Date() } }).catch(error =>
      logger.error(`[outbox] lease renewal failed id=${String(row._id)} err=${reason(error)}`),
    );
  }, leaseMs / 3);

  try {
    await withRequestId(row.requestId, () => send(row));
  } catch (error) {
    await OutboxModel.updateOne(held, {
      $inc: { attempts: 1 },
      $set: { lastError: reason(error) },
      $unset: { leasedAt: '', leasedBy: '' },
    });
    logger.error(`[outbox] failed id=${String(row._id)} attempts=${row.attempts + 1} err=${reason(error)}`);
    return false;
  } finally {
    clearInterval(renewal);
  }

  await OutboxModel.updateOne(
    { _id: row._id },
    { $set: { status: 'sent', sentAt: new Date() }, $unset: { leasedAt: '', leasedBy: '', lastError: '' } },
  );
  logger.info(`[outbox] published id=${String(row._id)} topic=${row.topic}`);
  return true;
};

let stopping = false;

// Publishes pending rows oldest first until none are left, a send fails, or another relay holds the next one.
export const relayPendingRows = async (opts: OutboxRelayOptions = {}): Promise<void> => {
  const { leaseMs } = resolveOptions(opts);
  // One per pass, so that two passes never mistake each other's lease for their own.
  const owner = uuidv4();

  while (!stopping) {
    const row = await claimOldest(leaseMs, owner);
    if (!row || !(await publishRow(row, leaseMs, owner))) return;
  }
};

let timer: NodeJS.Timeout | undefined;
// Set while the relay is running.
let startPass: (() => Promise<void>) | undefined;
let currentPass: Promise<void> | undefined;
let wokenDuringPass = false;

// Call after committing a row, so it is published now rather than on the next tick. Does nothing when the
// relay is not running: the row is then picked up by whichever relay starts next.
export const wakeOutboxRelay = (): void => {
  if (!startPass || stopping) return;
  if (currentPass) {
    // The pass may have read the outbox before this commit, so it needs another look.
    wokenDuringPass = true;
    return;
  }
  wokenDuringPass = false;
  currentPass = startPass()
    .catch(error => logger.error(`[outbox] pass failed err=${reason(error)}`))
    .finally(() => {
      currentPass = undefined;
      if (wokenDuringPass) wakeOutboxRelay();
    });
};

export const startOutboxRelay = (opts: OutboxRelayOptions = {}): void => {
  if (timer) return;
  stopping = false;
  const options = resolveOptions(opts);
  // Bound here so that a pass woken by a request does not take on that request's id or trace.
  startPass = AsyncResource.bind(() => relayPendingRows(options));
  timer = setInterval(wakeOutboxRelay, options.intervalMs);
  logger.info(`[outbox] relay started interval=${options.intervalMs}ms lease=${options.leaseMs}ms`);
  // Rows left over from before a restart.
  wakeOutboxRelay();
};

// Stops scheduling passes and waits for the row being published, if any.
export const stopOutboxRelay = async (): Promise<void> => {
  stopping = true;
  if (timer) clearInterval(timer);
  timer = undefined;
  startPass = undefined;
  await currentPass;
  wokenDuringPass = false;
  stopping = false;
};
