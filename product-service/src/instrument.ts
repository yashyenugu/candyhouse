// Imported first by the entry point: tracing has to hook modules before they are loaded.
import { startTracing } from './lib/tracing';

export const tracing = startTracing('product-service');
export const METRICS_PORT = Number(process.env.METRICS_PORT) || 9401;
