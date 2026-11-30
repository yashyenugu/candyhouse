import { AsyncLocalStorage } from 'async_hooks';

// The id of the request (or the request that caused the event) currently being handled.
const storage = new AsyncLocalStorage<{ requestId: string }>();

export const currentRequestId = (): string | undefined => storage.getStore()?.requestId;

export const withRequestId = <T>(requestId: string | undefined, fn: () => T): T => (requestId ? storage.run({ requestId }, fn) : fn());

const VALID_REQUEST_ID = /^[A-Za-z0-9._-]{1,128}$/;

// An id from outside is used only if it is short and plain, since it ends up in logs and headers.
export const acceptedRequestId = (value: string | undefined): string | undefined =>
  value && VALID_REQUEST_ID.test(value) ? value : undefined;
