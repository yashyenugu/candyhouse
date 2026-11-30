import { NextFunction, Request, Response } from 'express';
import Stripe from 'stripe';
import { HttpException } from '@/exceptions/HttpException';
import { handleStripeEvent } from '@/services/stripe-events';
import { webhooksReceived } from '@/lib/business-metrics';

export class WebhookController {
  public stripe = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const secret = process.env.STRIPE_WEBHOOK_SECRET;
      // Without the secret nothing can be verified, so nothing is accepted.
      if (!secret) throw new HttpException(503, 'Stripe webhooks are not configured');

      let event: Stripe.Event;
      try {
        // Needs the exact bytes Stripe sent: app.ts keeps this route's body raw.
        // Static: checking a signature needs only the webhook secret, not the API key.
        event = Stripe.webhooks.constructEvent(req.body, req.header('stripe-signature') ?? '', secret);
      } catch {
        throw new HttpException(400, 'Invalid webhook signature');
      }

      webhooksReceived.inc({ kind: event.type });
      res.send({ received: true, result: await handleStripeEvent(event) });
    } catch (error) {
      next(error);
    }
  };
}
