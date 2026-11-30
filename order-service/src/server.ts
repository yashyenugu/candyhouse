import { App } from '@/app';
import { ValidateEnv } from '@utils/validateEnv';
import { OrderRoute } from './routes/order.route';
import { ShipmentRoute } from './routes/shipment.route';
import { WebhookRoute } from './routes/webhook.route';
import { connectDB } from './lib/mongoose';
import { MONGO_URI } from './config';
import { consumer, isProducerConnected, producer } from './lib/kafka';
import { handleCandyMessage, handleUserMessage } from './consumers/message-handlers';
import { startOutboxRelay, stopOutboxRelay } from './workers/outbox-relay';
import { logger } from './utils/logger';
import { getRedis } from './lib/redis';

import mongoose from 'mongoose';
import { Lifecycle } from './lib/lifecycle';
import { HealthRoute } from './routes/health.route';

const start = async () => {
  ValidateEnv();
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
  const app = new App([health, new OrderRoute(), new ShipmentRoute(), new WebhookRoute()], lifecycle);
  const server = app.listen();
  lifecycle.handleSignals(server, [
    { name: 'kafka consumer', close: () => consumer.disconnect() },
    { name: 'outbox relay', close: stopOutboxRelay },
    { name: 'kafka producer', close: () => producer.disconnect() },
    { name: 'mongo', close: () => mongoose.disconnect() },
    { name: 'redis', close: async () => redis?.disconnect() },
  ]);

  await connectDB(MONGO_URI);

  await consumer.connect();
  await consumer.subscribe({ topics: ['user', 'candy'] });

  await consumer.run({
    eachMessage: async ({ topic, message }) => {
      if (!message.value) return;
      try {
        if (topic === 'candy') {
          await handleCandyMessage(message.value.toString());
        } else if (topic === 'user') {
          await handleUserMessage(message.value.toString());
        }
      } catch (err) {
        console.log(err);
      }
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
