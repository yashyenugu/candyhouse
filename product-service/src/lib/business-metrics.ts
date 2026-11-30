import { Counter } from 'prom-client';
import { registry } from './metrics';

export const inventoryEvents = new Counter({
  name: 'inventory_events_total',
  help: 'inventory.changed events handled',
  labelNames: ['result'] as const,
  registers: [registry],
});
