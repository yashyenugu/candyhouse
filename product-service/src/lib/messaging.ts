import { acceptedRequestId, withRequestId } from './context';
import { inSpan, SpanKind } from './tracing';

// Runs a consumer's work under the request id and trace of whatever produced the message.
export const handlingMessage = <T>(topic: string, headers: Record<string, unknown> | undefined, fn: () => Promise<T>): Promise<T> => {
  const text = Object.fromEntries(Object.entries(headers ?? {}).map(([name, value]) => [name, String(value)]));
  return withRequestId(acceptedRequestId(text['x-request-id']), () => inSpan(`${topic} process`, SpanKind.CONSUMER, text, fn));
};
