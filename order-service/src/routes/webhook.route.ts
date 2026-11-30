import { Router } from 'express';
import { Routes } from '@interfaces/routes.interface';
import { WebhookController } from '@/controllers/webhook.controller';

// No auth middleware: the Stripe signature is the authentication.
export class WebhookRoute implements Routes {
  public router = Router();
  public webhook = new WebhookController();
  public path = '/webhooks/stripe';

  constructor() {
    this.router.post(this.path, this.webhook.stripe);
  }
}
