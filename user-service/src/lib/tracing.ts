import { context, propagation, SpanKind, SpanStatusCode, trace } from '@opentelemetry/api';

// Tracing is on only when an OTLP endpoint is configured; otherwise every call here does nothing.
export const startTracing = (serviceName: string): { shutdown: () => Promise<unknown> } | undefined => {
  if (!process.env.OTEL_EXPORTER_OTLP_ENDPOINT) return undefined;

  /* eslint-disable @typescript-eslint/no-var-requires */
  const { NodeSDK } = require('@opentelemetry/sdk-node');
  const { OTLPTraceExporter } = require('@opentelemetry/exporter-trace-otlp-http');
  const { HttpInstrumentation } = require('@opentelemetry/instrumentation-http');
  const { ExpressInstrumentation } = require('@opentelemetry/instrumentation-express');
  const { MongoDBInstrumentation } = require('@opentelemetry/instrumentation-mongodb');
  /* eslint-enable @typescript-eslint/no-var-requires */

  const sdk = new NodeSDK({
    serviceName,
    traceExporter: new OTLPTraceExporter(),
    instrumentations: [
      // Also covers calls to Stripe, which go over HTTPS.
      new HttpInstrumentation({
        ignoreIncomingRequestHook: (request: { url?: string }) => ['/health', '/healthz', '/readyz'].includes(request.url ?? ''),
      }),
      new ExpressInstrumentation(),
      new MongoDBInstrumentation(),
    ],
  });
  sdk.start();
  return sdk;
};

// The current trace as message headers, so work can be continued elsewhere or later.
export const captureTraceContext = (): Record<string, string> => {
  const carrier: Record<string, string> = {};
  propagation.inject(context.active(), carrier);
  return carrier;
};

// Runs fn in a new span that continues the trace described by carrier.
export const inSpan = <T>(name: string, kind: SpanKind, carrier: Record<string, string> | undefined, fn: () => Promise<T>): Promise<T> =>
  context.with(propagation.extract(context.active(), carrier ?? {}), () =>
    trace.getTracer('candyhouse').startActiveSpan(name, { kind }, async span => {
      try {
        return await fn();
      } catch (error) {
        span.setStatus({ code: SpanStatusCode.ERROR, message: error instanceof Error ? error.message : String(error) });
        throw error;
      } finally {
        span.end();
      }
    }),
  );

export { SpanKind };
