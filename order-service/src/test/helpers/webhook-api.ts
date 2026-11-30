import Stripe from 'stripe';
import request from 'supertest';
import { App } from '@/app';
import { WebhookRoute } from '@/routes/webhook.route';

export const webhookApi = () => request(new App([new WebhookRoute()]).getServer());

const signer = new (jest.requireActual('stripe') as typeof Stripe)('sk_test_unused');

// Posts an event signed the way Stripe signs it. `sentBody` lets a test tamper with the body.
export const signedWebhook = (event: object, secret = process.env.STRIPE_WEBHOOK_SECRET as string, sentBody?: string, timestamp?: number) => {
  const payload = JSON.stringify(event);
  const signature = signer.webhooks.generateTestHeaderString({ payload, secret, timestamp });
  return webhookApi()
    .post('/webhooks/stripe')
    .set('Content-Type', 'application/json')
    .set('Stripe-Signature', signature)
    .send(sentBody ?? payload);
};
