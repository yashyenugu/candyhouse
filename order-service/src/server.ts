import { App } from '@/app';
import { ValidateEnv } from '@utils/validateEnv';
import { OrderRoute } from './routes/order.route';
import { ShipmentRoute } from './routes/shipment.route';
import { WebhookRoute } from './routes/webhook.route';
import { connectDB } from './lib/mongoose';
import { MONGO_URI } from './config';
import { consumer, producer } from './lib/kafka';
import { handleCandyMessage, handleUserMessage } from './consumers/message-handlers';
import { startOutboxRelay, stopOutboxRelay } from './workers/outbox-relay';
import { logger } from './utils/logger';
import { getRedis } from './lib/redis';

const start = async () => {
  ValidateEnv();
  await connectDB(MONGO_URI);
  if (!getRedis()) logger.warn('RATE LIMITING IS OFF: set REDIS_HOST or REDIS_USE_SENTINEL=true');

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

  const app = new App([new OrderRoute(), new ShipmentRoute(), new WebhookRoute()]);

  app.listen();

  await producer.connect();
  startOutboxRelay();

  process.once('SIGTERM', async () => {
    try {
      await stopOutboxRelay();
      await Promise.all([consumer.disconnect(), producer.disconnect()]);
    } catch (error) {
      logger.error(`shutdown failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      process.exit(0);
    }
  });
};

start();
