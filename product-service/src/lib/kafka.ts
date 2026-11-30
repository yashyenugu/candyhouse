import { Kafka } from 'kafkajs';
import { kafkaLogCreator } from './logger';

const kafka = new Kafka({
  clientId: 'product-service',
  logCreator: kafkaLogCreator,
  brokers: [process.env.KAFKA_URL || 'candyhouse-kafka:9092'],
  connectionTimeout: 5000,
  requestTimeout: 10000,
  // Exponential backoff with jitter.
  retry: { initialRetryTime: 300, retries: 5 },
});

export const consumer = kafka.consumer({
  groupId: 'product-service',
});

export const producer = kafka.producer({
  allowAutoTopicCreation: true,
  transactionTimeout: 30000,
});

let producerReady = false;
producer.on(producer.events.CONNECT, () => (producerReady = true));
producer.on(producer.events.DISCONNECT, () => (producerReady = false));
export const isProducerConnected = () => producerReady;
