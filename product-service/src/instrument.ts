// Imported first by the entry point: tracing has to hook modules before they are loaded.
import { captureConsole } from './lib/logger';
import { startTracing } from './lib/tracing';

// Before any other module loads, so that warnings printed while loading are JSON lines too.
captureConsole();

export const tracing = startTracing('product-service');
export const METRICS_PORT = Number(process.env.METRICS_PORT) || 9401;
