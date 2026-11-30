# 0005: Idempotent checkout and consumers

## Context
Clients retry confirmations they did not see answered, Stripe redelivers webhooks, and Kafka delivers at least
once. Each of these would otherwise create a second order or apply a change twice.

## Decision
Deduplicate where the effect is stored, and let the database decide:

- **Confirming an order:** a unique index on `paymentId`. A repeat returns the existing order; if two requests
  race, the loser hits the index, its transaction rolls back, and it returns the winner's order.
- **Stripe webhooks:** the Stripe event id is inserted under a unique index in the same transaction as the
  change it causes.
- **`inventory.changed` in product-service:** the `eventId` is recorded in the same transaction as the update,
  and a version check drops events older than what is stored.
- **`user` and `candy` consumers:** upserts keyed by `appId`, so applying one twice changes nothing.

In product-service, a message that keeps failing, or can never succeed, goes to `<topic>.dlq`.

## Consequences
- Retrying is always safe for these operations.
- Processed event ids accumulate.
- order-service's consumer has no dead-letter topic: it logs a failed `user` or `candy` message and moves on.
