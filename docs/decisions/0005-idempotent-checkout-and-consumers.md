# 0005: Idempotent checkout and consumers

## Context
Clients retry confirmations they did not see answered, Stripe redelivers webhooks, and Kafka delivers at least
once. Each of these would otherwise create a second order or apply a change twice.

## Decision
Deduplicate where the effect is stored, and let the database decide:

- **Confirming an order:** a unique index on `paymentId`. A repeat returns the existing order; if two requests
  race, the loser hits the index, its transaction rolls back, and it returns the winner's order.
- **Refusing a paid order:** a payment ends as an order or as a refund, never both. Each writes a
  `paymentoutcomes` document whose `_id` is the payment id, so the first one wins. Confirming a refunded
  payment is refused even if the stock has come back, because Stripe still reports it as succeeded.
- **Payments that are never confirmed:** `payment_intent.succeeded` starts a clock (30 minutes,
  `UNCONFIRMED_PAYMENT_REFUND_MINUTES`). If the payment has no order when it runs out, a worker refunds it.
  It claims the payment the same way, so a confirm arriving at that moment wins or loses cleanly. Only payments
  carrying this service's metadata are touched.
- **Stripe webhooks:** the Stripe event id is inserted under a unique index in the same transaction as the
  change it causes.
- **`inventory.changed` in product-service:** the `eventId` is recorded in the same transaction as the update,
  and a version check drops events older than what is stored.
- **`user` and `candy` consumers:** upserts keyed by `appId`, so applying one twice changes nothing.
- **New consumer groups start at the beginning of each topic**, so nothing published before a service first
  joined is missed.

In product-service and order-service, a message that keeps failing, or can never succeed, goes to `<topic>.dlq`.
Both read `user`, so the `x-consumer` header on order-service's says which one gave up.

## Consequences
- Retrying is always safe for these operations.
- An order is refunded only when it is refused for good (sold out, candy removed, or items that differ from
  what was paid for). A database or network failure leaves the payment alone so the client can retry.
- A refund Stripe does not accept at once is retried by a worker in order-service, with growing delays up to
  an hour, until it is accepted. A refund that can never succeed stays in the logs for someone to act on.
- Refunding unconfirmed payments depends on webhooks: the Stripe endpoint must send
  `payment_intent.succeeded`, and `STRIPE_WEBHOOK_SECRET` must be set.
- A refund Stripe accepts and later reports as failed (`refund.failed`) cannot be retried automatically. The
  order returns to `refund_pending`, an error is logged and `refunds_failed_total` goes up, so someone can pay
  the customer another way and mark it refunded.
- Processed event ids accumulate.
- Nothing replays a dead-letter topic, and nothing alerts on one beyond the `[DLQ]` error log line.
