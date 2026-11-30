import { HttpException } from './HttpException';

// A paid order that will not be placed. `refund` tells the client whether Stripe has accepted the refund
// ("started") or it is still to be retried ("pending").
export class PaymentRefused extends HttpException {
  public refund: 'started' | 'pending';

  constructor(status: number, reason: string, started: boolean) {
    const note = started ? 'Your payment is being refunded.' : 'Your payment will be refunded automatically.';
    super(status, `${reason.replace(/\.$/, '')}. ${note}`);
    this.refund = started ? 'started' : 'pending';
  }
}
