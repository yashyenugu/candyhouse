import { METRICS_PORT, tracing } from './instrument';
import { App } from '@/app';
import { ValidateEnv } from '@utils/validateEnv';
import { OrderRoute } from './routes/order.route';
import { ShipmentRoute } from './routes/shipment.route';
import { SalesRoute } from './routes/sales.route';
import { WebhookRoute } from './routes/webhook.route';
import { connectDB } from './lib/mongoose';
import { MONGO_URI } from './config';
import { consumer, isProducerConnected, producer } from './lib/kafka';
import { handleCandyMessage, handleUserMessage } from './consumers/message-handlers';
import { DlqMessage, processWithDlq } from './consumers/process-message';
import { startOutboxRelay, stopOutboxRelay } from './workers/outbox-relay';
import { startRefundRetries, stopRefundRetries } from './workers/refund-retry';
import { logger } from './utils/logger';
import { getRedis } from './lib/redis';

import mongoose from 'mongoose';
import { Lifecycle } from './lib/lifecycle';
import { HealthRoute } from './routes/health.route';

import { startMetricsServer } from './lib/metrics';
import { handlingMessage } from './lib/messaging';

const start = async () => {
  ValidateEnv();
  const metrics = startMetricsServer(METRICS_PORT);
  const redis = getRedis();
  if (!redis) logger.warn('RATE LIMITING IS OFF: set REDIS_HOST or REDIS_USE_SENTINEL=true');

  // Listen first: the process is alive while it connects, and /readyz says when it can take traffic.
  const lifecycle = new Lifecycle();
  const health = new HealthRoute(
    {
      mongo: () => mongoose.connection.readyState === 1,
      kafka: isProducerConnected,
      redis: () => !redis || redis.status === 'ready',
    },
    lifecycle,
  );
  const app = new App([health, new OrderRoute(), new ShipmentRoute(), new SalesRoute(), new WebhookRoute()], lifecycle);
  const server = app.listen();
  lifecycle.handleSignals(server, [
    { name: 'kafka consumer', close: () => consumer.disconnect() },
    { name: 'outbox relay', close: stopOutboxRelay },
    { name: 'refund retries', close: stopRefundRetries },
    { name: 'kafka producer', close: () => producer.disconnect() },
    { name: 'mongo', close: () => mongoose.disconnect() },
    { name: 'metrics', close: async () => metrics.close() },
    { name: 'tracing', close: async () => tracing?.shutdown() },
    { name: 'redis', close: async () => redis?.disconnect() },
  ]);

  await connectDB(MONGO_URI);
  // Needs only the database and Stripe, so a Kafka outage does not hold refunds back.
  startRefundRetries();

  await consumer.connect();
  // Before consuming: a message that cannot be handled is published to its dead-letter topic.
  await producer.connect();
  // From the beginning when this group is new: an event published before it first joined would otherwise
  // never arrive. Replays are harmless, since both handlers upsert.
  await consumer.subscribe({ topics: ['user', 'candy'], fromBeginning: true });

  const sendToDlq = async ({ topic, key, value, headers }: DlqMessage) => {
    await producer.send({ topic, messages: [{ key, value, headers }] });
  };

  await consumer.run({
    eachMessage: async ({ topic, partition, message }) => {
      if (!message.value) return;

      const headers: Record<string, string> = {};
      for (const [name, header] of Object.entries(message.headers ?? {})) {
        if (header !== undefined) headers[name] = header.toString();
      }
      const incoming = { topic, partition, offset: message.offset, key: message.key?.toString(), value: message.value.toString(), headers };

      const handler =
        topic === 'candy' ? () => handleCandyMessage(incoming.value) : topic === 'user' ? () => handleUserMessage(incoming.value) : undefined;
      if (!handler) return;

      await handlingMessage(topic, message.headers, () => processWithDlq(incoming, handler, { sendToDlq }));
    },
  });

  startOutboxRelay();
};

start().catch(error => {
  // Exit so the orchestrator restarts the service, rather than staying up and never ready.
  logger.error(`startup failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
