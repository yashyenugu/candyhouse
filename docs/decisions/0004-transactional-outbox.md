# 0004: Transactional outbox for order-service events

## Context
Sending to Kafka after committing an order loses the event if the process dies or the broker is down in
between. Sending before committing announces changes that may be rolled back. MongoDB and Kafka share no
transaction.

## Decision
The event is written as an outbox row in the same MongoDB transaction as the change. A relay in order-service
claims pending rows with a lease, publishes them, and marks them sent. Each message carries an `eventId` header
that is the same on every attempt. Request handlers do not send to Kafka.

## Consequences
- A committed change is published eventually, including after a crash (`yarn demo:kill` shows this).
- Delivery is at least once, so consumers must tolerate repeats (see 0005).
- Publishing lags the change. The relay leaves rows younger than 2 s alone, and how fast it clears a backlog
  bounds throughput; see the checkout results in `docs/results/`.
- A failed row is retried after its lease expires while newer rows go ahead, so order is not guaranteed.
  Stock events carry a version for this reason.
- Sent rows are kept for 7 days, then MongoDB removes them (a TTL index on `sentAt`). Pending rows are never
  removed.
- product-service still sends its `candy` event directly after saving, without an outbox.
