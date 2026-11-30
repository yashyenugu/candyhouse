import Stripe from 'stripe';
import { HttpException } from '@/exceptions/HttpException';
import { CircuitBreaker, CircuitOpenError } from '@/lib/circuit-breaker';

export const STRIPE_TIMEOUT_MS = 5000;

// Only trouble reaching Stripe, or on Stripe's side, counts against the circuit. A declined card or an
// invalid request is a normal answer.
const isOutage = (error: unknown) => {
  const type = (error as { type?: string }).type;
  return !type || ['StripeConnectionError', 'StripeAPIError', 'StripeRateLimitError'].includes(type);
};

export const stripeBreaker = new CircuitBreaker({ failureThreshold: 5, resetMs: 30000, isFailure: isOutage });

// Every Stripe API call goes through here: time-limited, retried by the SDK (with jitter, and with
// idempotency keys so a retried charge or refund happens once), and cut off when Stripe is down.
export const withStripe = async <T>(call: (stripe: Stripe) => Promise<T>): Promise<T> => {
  // Built per call so the key is read after the environment is loaded.
  const client = () =>
    new Stripe(process.env.STRIPE_SECRET_KEY as string, {
      apiVersion: '2025-07-30.basil',
      timeout: STRIPE_TIMEOUT_MS,
      maxNetworkRetries: 2,
    });
  try {
    return await stripeBreaker.run(() => call(client()));
  } catch (error) {
    if (error instanceof CircuitOpenError) throw new HttpException(503, 'Payments are temporarily unavailable. Try again shortly.');
    throw error;
  }
};
