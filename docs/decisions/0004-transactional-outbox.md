# 0004: Transactional outbox

## Context
Sending to Kafka after committing a change loses the event if the process dies or the broker is down in
between. Sending before committing announces changes that may be rolled back. MongoDB and Kafka share no
transaction.

## Decision
In user-service, product-service and order-service the event is written as an outbox row in the same MongoDB
transaction as the change. A relay in each service claims pending rows with a lease, publishes them, and marks
them sent. Each message carries an `eventId` header that is the same on every attempt. Request handlers do not
send to Kafka. Services do not share code, so each has its own copy.

The relays differ in how they order and time their sends:

| | order-service | user-service, product-service |
|---|---|---|
| Order | A failed row is skipped until its lease expires; newer rows go ahead | Strictly oldest first (`createdAt`, then `_id`); a failed row is released and retried before anything newer |
| Why | Stock events carry a version, so a late one is ignored | `user` and `candy` events carry no version, so a late one would overwrite newer data |
| Timing | Every second, leaving rows younger than 2 s alone | Right after each commit, with a 1 s timer as backup; no minimum age |

## Consequences
- A committed change is published eventually, including after a crash (`yarn demo:kill` shows this for
  order-service). Sign-up and candy edits succeed while Kafka is down.
- Delivery is at least once, so consumers must tolerate repeats (see 0005).
- In user-service and product-service, one row that can never be sent holds back every row behind it until
  someone removes or fixes it. Rows are sent one at a time, by one instance at a time.
- A relay renews its lease while a send is in progress. One that freezes for longer than the lease (30 s) can
  still deliver late, after another instance has moved on.
- "Oldest" is by the writing instance's clock. Two edits of one candy cannot commit out of order, but clocks
  that disagree by more than the gap between two edits could sort them wrongly.
- order-service's publishing lags the change by about 2 s, and how fast it clears a backlog bounds
  throughput; see the checkout results in `docs/results/`.
- Sent rows are kept for 7 days, then MongoDB removes them (a TTL index on `sentAt`). Pending rows are never
  removed.
