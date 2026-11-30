export class CircuitOpenError extends Error {
  constructor() {
    super('circuit is open');
  }
}

interface Options {
  // Consecutive failures that open the circuit.
  failureThreshold: number;
  // How long it stays open before one trial call is allowed.
  resetMs: number;
  // Errors that say nothing about the dependency's health (a declined card) are not counted.
  isFailure?: (error: unknown) => boolean;
}

// After repeated failures, calls fail immediately instead of each waiting for a timeout. After a pause one
// call is let through; if it succeeds the circuit closes again.
export class CircuitBreaker {
  private failures = 0;
  private openedAt?: number;
  private trialInFlight = false;

  constructor(private readonly options: Options) {}

  get state(): 'closed' | 'open' | 'half-open' {
    if (this.openedAt === undefined) return 'closed';
    return Date.now() - this.openedAt >= this.options.resetMs ? 'half-open' : 'open';
  }

  async run<T>(call: () => Promise<T>): Promise<T> {
    const state = this.state;
    if (state === 'open' || (state === 'half-open' && this.trialInFlight)) throw new CircuitOpenError();
    const isTrial = state === 'half-open';
    if (isTrial) this.trialInFlight = true;

    try {
      const result = await call();
      this.reset();
      return result;
    } catch (error) {
      if (this.options.isFailure?.(error) ?? true) {
        this.failures++;
        if (isTrial || this.failures >= this.options.failureThreshold) this.openedAt = Date.now();
      } else {
        // The dependency answered, so it is healthy.
        this.reset();
      }
      throw error;
    } finally {
      if (isTrial) this.trialInFlight = false;
    }
  }

  reset() {
    this.failures = 0;
    this.openedAt = undefined;
  }
}
