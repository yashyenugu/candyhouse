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
  await consumer.subscribe({ topics: ['user', 'candy'] });

  await consumer.run({
    eachMessage: async ({ topic, message }) => {
      if (!message.value) return;
      const value = message.value.toString();
      await handlingMessage(topic, message.headers, async () => {
        try {
          if (topic === 'candy') {
            await handleCandyMessage(value);
          } else if (topic === 'user') {
            await handleUserMessage(value);
          }
        } catch (err) {
          logger.error(`handling ${topic} message failed: ${err instanceof Error ? err.message : String(err)}`);
        }
      });
    },
  });

  await producer.connect();
  startOutboxRelay();
};

start().catch(error => {
  // Exit so the orchestrator restarts the service, rather than staying up and never ready.
  logger.error(`startup failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
