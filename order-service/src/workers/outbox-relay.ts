import { producer } from '@/lib/kafka';
import OutboxModel from '@/models/outbox.model';
import { logger } from '@utils/logger';
import { withRequestId } from '@/lib/context';
import { captureTraceContext, inSpan, SpanKind } from '@/lib/tracing';
import { inventoryChanged } from '@/lib/business-metrics';
import { INVENTORY_TOPIC } from '@/services/inventory';

export interface OutboxRelayOptions {
  // How often to look for pending rows.
  intervalMs?: number;
  // Rows taken per batch. A tick keeps taking batches until the backlog is gone.
  batchSize?: number;
  // How long a claimed row is off limits to other passes. Also the delay before a failed row is retried.
  leaseMs?: number;
  // Rows younger than this are left for a later pass.
  minAgeMs?: number;
}

const positiveInt = (value: string | undefined, fallback: number): number => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
};

const resolveOptions = (opts: OutboxRelayOptions): Required<OutboxRelayOptions> => ({
  intervalMs: opts.intervalMs ?? positiveInt(process.env.OUTBOX_RELAY_INTERVAL_MS, 1000),
  batchSize: opts.batchSize ?? positiveInt(process.env.OUTBOX_RELAY_BATCH_SIZE, 20),
  leaseMs: opts.leaseMs ?? positiveInt(process.env.OUTBOX_RELAY_LEASE_MS, 30000),
  minAgeMs: opts.minAgeMs ?? 2000,
});

// Atomically takes the oldest publishable row, so concurrent relays never hold the same one.
const claimNext = (leaseMs: number, minAgeMs: number) => {
  const now = Date.now();
  return OutboxModel.findOneAndUpdate(
    {
      status: 'pending',
      createdAt: { $lte: new Date(now - minAgeMs) },
      // null also matches rows that were never leased.
      $or: [{ leasedAt: null }, { leasedAt: { $lte: new Date(now - leaseMs) } }],
    },
    { $set: { leasedAt: new Date(now) } },
    { sort: { createdAt: 1 }, new: true },
  );
};

type ClaimedRow = NonNullable<Awaited<ReturnType<typeof claimNext>>>;

// Delivery is at least once: if this process dies, or the lease runs out, between the send and the
// update, the row is published again. Consumers drop the repeat by its eventId header.
const publishRow = (row: ClaimedRow): Promise<void> => withRequestId(row.requestId, () => send(row));

const send = async (row: ClaimedRow): Promise<void> => {
  const id = String(row._id);
  try {
    const messages = row.messages as { key: string; value: string }[];
    await producer.connect();
    await inSpan(`${row.topic} publish`, SpanKind.PRODUCER, row.trace, () => {
      const carried = { ...captureTraceContext(), ...(row.requestId ? { 'x-request-id': row.requestId } : {}) };
      return producer.send({
        topic: row.topic,
        // The id must be the same on every attempt: outbox row id plus the message's position.
        messages: messages.map((message, position) => ({ ...message, headers: { ...carried, eventId: `${id}:${position}` } })),
      });
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    // The lease is deliberately kept: it spaces out retries and lets newer rows go ahead meanwhile.
    await OutboxModel.updateOne({ _id: row._id, status: 'pending' }, { $inc: { attempts: 1 }, $set: { lastError: reason } });
    logger.error(`[outbox] failed id=${id} attempts=${row.attempts + 1} err=${reason}`);
    return;
  }

  await OutboxModel.updateOne({ _id: row._id }, { $set: { status: 'sent', sentAt: new Date() }, $unset: { leasedAt: '', lastError: '' } });
  if (row.topic === INVENTORY_TOPIC) inventoryChanged.inc(Array.isArray(row.messages) ? row.messages.length : 1);
  logger.info(`[outbox] published id=${id} topic=${row.topic}`);
};

let timer: NodeJS.Timeout | undefined;
let currentPass: Promise<void> | undefined;
let stopping = false;

// One batch: claim and publish rows one at a time until none are left or the batch is full.
// Resolves with the number of rows it took.
export const relayPendingRows = async (opts: OutboxRelayOptions = {}): Promise<number> => {
  const { batchSize, leaseMs, minAgeMs } = resolveOptions(opts);

  for (let handled = 0; handled < batchSize; handled++) {
    const row = stopping ? null : await claimNext(leaseMs, minAgeMs);
    if (!row) return handled;
    await publishRow(row);
  }
  return batchSize;
};

// Batch after batch while there is a backlog. Waiting for the next tick between full batches would cap
// throughput at one batch per interval.
export const drainOutbox = async (opts: OutboxRelayOptions = {}): Promise<void> => {
  const options = resolveOptions(opts);
  let taken: number;
  do {
    taken = await relayPendingRows(options);
  } while (taken === options.batchSize && !stopping);
};

export const startOutboxRelay = (opts: OutboxRelayOptions = {}): void => {
  if (timer) return;
  stopping = false;
  const options = resolveOptions(opts);

  timer = setInterval(() => {
    // A slow pass (Kafka unreachable) must not pile up further passes behind it.
    if (currentPass) return;
    currentPass = drainOutbox(options)
      .catch(error => {
        logger.error(`[outbox] pass failed err=${error instanceof Error ? error.message : String(error)}`);
      })
      .finally(() => {
        currentPass = undefined;
      });
  }, options.intervalMs);

  logger.info(`[outbox] relay started interval=${options.intervalMs}ms batch=${options.batchSize} lease=${options.leaseMs}ms`);
};

// Stops scheduling passes and waits for the row being published, if any.
export const stopOutboxRelay = async (): Promise<void> => {
  stopping = true;
  if (timer) clearInterval(timer);
  timer = undefined;
  await currentPass;
  stopping = false;
};
