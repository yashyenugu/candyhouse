import { METRICS_PORT, tracing } from './instrument';
import { App } from '@/app';
import { ValidateEnv } from '@utils/validateEnv';
import { connectDB } from './lib/mongoose';
import { MONGO_URI } from './config';
import { CandyRoute } from './routes/candy.route';
import { consumer, isProducerConnected, producer } from './lib/kafka';
import mongoose from 'mongoose';
import { Lifecycle } from './lib/lifecycle';
import { HealthRoute } from './routes/health.route';
import { closeRedis, isRedisReady } from './utils/redis';
import { handleInventoryMessage, handleUserMessage } from './consumers/message-handlers';
import { DlqMessage, processWithDlq } from './consumers/process-message';
import { ImageRoutes as ImageRoute } from './routes/image.route';

import { startMetricsServer } from './lib/metrics';
import { handlingMessage } from './lib/messaging';
import { startOutboxRelay, stopOutboxRelay } from './workers/outbox-relay';

const start = async () => {
  ValidateEnv();
  const metrics = startMetricsServer(METRICS_PORT);

  // Listen first: the process is alive while it connects, and /readyz says when it can take traffic.
  const lifecycle = new Lifecycle();
  const health = new HealthRoute({ mongo: () => mongoose.connection.readyState === 1, kafka: isProducerConnected, redis: isRedisReady }, lifecycle);
  const app = new App([health, new CandyRoute(), new ImageRoute()], lifecycle);
  const server = app.listen();
  lifecycle.handleSignals(server, [
    { name: 'kafka consumer', close: () => consumer.disconnect() },
    // Before the producer, so the row being published is finished first.
    { name: 'outbox relay', close: stopOutboxRelay },
    { name: 'kafka producer', close: () => producer.disconnect() },
    { name: 'mongo', close: () => mongoose.disconnect() },
    { name: 'metrics', close: async () => metrics.close() },
    { name: 'tracing', close: async () => tracing?.shutdown() },
    { name: 'redis', close: closeRedis },
  ]);

  await connectDB(MONGO_URI);

  await consumer.connect();
  await producer.connect();
  startOutboxRelay();
  // From the beginning when this group is new: an event published before it first joined would otherwise
  // never arrive. Replays are harmless: users are upserted, and older stock versions are ignored.
  await consumer.subscribe({ topics: ['user', 'inventory.changed'], fromBeginning: true });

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
      const incoming = {
        topic,
        partition,
        offset: message.offset,
        key: message.key?.toString(),
        value: message.value.toString(),
        headers,
      };

      const handler =
        topic === 'inventory.changed'
          ? () => handleInventoryMessage(incoming.value)
          : topic === 'user'
          ? () => handleUserMessage(incoming.value)
          : undefined;
      if (!handler) return;

      await handlingMessage(topic, message.headers, () => processWithDlq(incoming, handler, { sendToDlq }));
    },
  });
};

start().catch(error => {
  // Exit so the orchestrator restarts the service, rather than staying up and never ready.
  console.error('startup failed:', error);
  process.exit(1);
});
