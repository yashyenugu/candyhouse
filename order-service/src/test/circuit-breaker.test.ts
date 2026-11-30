import { CircuitBreaker, CircuitOpenError } from '@/lib/circuit-breaker';
import { stripeBreaker, withStripe } from '@/lib/stripe';

const mockRetrieve = jest.fn();
const mockConstruct = jest.fn();
jest.mock('stripe', () =>
  jest.fn().mockImplementation((...args: unknown[]) => {
    mockConstruct(...args);
    return { paymentIntents: { retrieve: () => mockRetrieve() } };
  }),
);

const outage = () => Object.assign(new Error('timeout'), { type: 'StripeConnectionError' });
const declined = () => Object.assign(new Error('declined'), { type: 'StripeCardError' });
const retrieve = () => withStripe(stripe => stripe.paymentIntents.retrieve('pi_1'));

beforeEach(() => {
  mockRetrieve.mockReset();
  mockConstruct.mockClear();
  stripeBreaker.reset();
});
afterEach(() => jest.restoreAllMocks());

describe('Stripe calls', () => {
  it('are time limited and retried by the SDK', async () => {
    mockRetrieve.mockResolvedValue({});

    await retrieve();

    expect(mockConstruct.mock.calls[0][1]).toMatchObject({ timeout: 5000, maxNetworkRetries: 2 });
  });

  it('fail fast with 503 after 5 consecutive outages', async () => {
    mockRetrieve.mockRejectedValue(outage());
    for (let i = 0; i < 5; i++) await expect(retrieve()).rejects.toThrow('timeout');

    await expect(retrieve()).rejects.toMatchObject({ status: 503 });

    expect(mockRetrieve).toHaveBeenCalledTimes(5);
    expect(stripeBreaker.state).toBe('open');
  });

  it('do not open the circuit for declined cards', async () => {
    mockRetrieve.mockRejectedValue(declined());

    for (let i = 0; i < 20; i++) await expect(retrieve()).rejects.toThrow('declined');

    expect(stripeBreaker.state).toBe('closed');
  });

  it('close again when the trial call after the pause succeeds', async () => {
    mockRetrieve.mockRejectedValue(outage());
    for (let i = 0; i < 5; i++) await expect(retrieve()).rejects.toThrow();
    jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 31000);
    mockRetrieve.mockResolvedValue({ id: 'pi_1' });

    expect(stripeBreaker.state).toBe('half-open');
    await expect(retrieve()).resolves.toEqual({ id: 'pi_1' });
    expect(stripeBreaker.state).toBe('closed');
  });
});

describe('STRIPE_API_BASE', () => {
  const clientOptions = async (key: string) => {
    process.env.STRIPE_SECRET_KEY = key;
    process.env.STRIPE_API_BASE = 'http://fake-stripe:12111';
    mockRetrieve.mockResolvedValue({});
    await retrieve();
    delete process.env.STRIPE_API_BASE;
    return mockConstruct.mock.calls[0][1];
  };

  it('redirects calls made with a test key', async () => {
    expect(await clientOptions('sk_test_x')).toMatchObject({ protocol: 'http', host: 'fake-stripe', port: '12111' });
  });

  it('is ignored with a live key', async () => {
    expect(await clientOptions('sk_live_x')).not.toHaveProperty('host');
  });
});

describe('CircuitBreaker', () => {
  const breaker = () => new CircuitBreaker({ failureThreshold: 2, resetMs: 1000 });
  const fail = () => Promise.reject(new Error('down'));

  it('counts only consecutive failures', async () => {
    const circuit = breaker();
    await expect(circuit.run(fail)).rejects.toThrow();
    await circuit.run(async () => 'ok');
    await expect(circuit.run(fail)).rejects.toThrow();

    expect(circuit.state).toBe('closed');
  });

  it('allows only one trial at a time, and reopens if it fails', async () => {
    const circuit = breaker();
    for (let i = 0; i < 2; i++) await expect(circuit.run(fail)).rejects.toThrow();
    const later = Date.now() + 1500;
    jest.spyOn(Date, 'now').mockReturnValue(later);
    let finish: (error: Error) => void = () => undefined;
    const trial = circuit.run(() => new Promise((_, reject) => (finish = reject)));

    await expect(circuit.run(fail)).rejects.toThrow(CircuitOpenError);
    finish(new Error('still down'));
    await expect(trial).rejects.toThrow('still down');

    expect(circuit.state).toBe('open');
  });
});
