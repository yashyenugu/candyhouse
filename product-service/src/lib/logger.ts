import pino, { DestinationStream } from 'pino';
import { format } from 'util';
import { currentRequestId } from './context';

// One JSON object per line, each with req_id ("none" outside a request).
export const createLogger = (destination?: DestinationStream) =>
  pino(
    {
      level: process.env.LOG_LEVEL || 'info',
      base: { service: 'product-service' },
      timestamp: pino.stdTimeFunctions.isoTime,
      formatters: { level: label => ({ level: label }) },
      mixin: () => ({ req_id: currentRequestId() ?? 'none' }),
    },
    destination ?? pino.destination(1),
  );

export const logger = createLogger();

// Routes console output (ours and libraries') through the logger, so no line escapes the format.
export const captureConsole = (target = logger) => {
  console.log = (...args: unknown[]) => target.info(format(...args));
  console.info = (...args: unknown[]) => target.info(format(...args));
  console.warn = (...args: unknown[]) => target.warn(format(...args));
  console.error = (...args: unknown[]) => target.error(format(...args));
  console.debug = (...args: unknown[]) => target.debug(format(...args));
};

// kafkajs levels: 1 error, 2 warn, 4 info, 5 debug.
export const kafkaLogCreator =
  () =>
  ({ level, namespace, log }: { level: number; namespace: string; log: { message: string; [key: string]: unknown } }) => {
    const { message, timestamp: _timestamp, logger: _logger, ...fields } = log;
    const method = level <= 1 ? 'error' : level === 2 ? 'warn' : level === 4 ? 'info' : 'debug';
    logger[method]({ ...fields, kafka: namespace }, message);
  };
