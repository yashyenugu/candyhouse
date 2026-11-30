import { Counter, Gauge } from 'prom-client';
import OutboxModel from '@/models/outbox.model';
import { registry } from './metrics';

export const ordersCreated = new Counter({ name: 'orders_created_total', help: 'Orders created', registers: [registry] });

export const inventoryChanged = new Counter({
  name: 'inventory_changed_total',
  help: 'inventory.changed events published',
  registers: [registry],
});

export const webhooksReceived = new Counter({
  name: 'webhook_received_total',
  help: 'Verified Stripe webhooks received',
  labelNames: ['kind'] as const,
  registers: [registry],
});

export const refundsFailed = new Counter({
  name: 'refunds_failed_total',
  help: 'Refunds Stripe accepted and then reported as failed',
  registers: [registry],
});

export const outboxPending = new Gauge({
  name: 'outbox_pending_gauge',
  help: 'Outbox rows waiting to be published',
  registers: [registry],
  async collect() {
    this.set(await OutboxModel.countDocuments({ status: 'pending' }));
  },
});
