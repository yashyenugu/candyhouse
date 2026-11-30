# Measured results

Everything here comes from a script in this repo, run on one laptop with the whole stack, the load generator
and the databases sharing it. Read the numbers as before/after comparisons and rough capacity, not as what
a production deployment would do.

**Machine:** Apple M5 Pro, 18 cores, 24 GB. Docker Desktop with 18 CPUs and about 8 GB. One instance of each
service, a single-node MongoDB replica set, one Kafka broker. Stripe is the local stand-in
(`development/smoke/fake-stripe.js`), so checkout timings exclude Stripe's network time.

Measured 2026-11-29.

## Correctness

| Check | Result |
|---|---|
| 50 simultaneous confirms for the last unit | 1 order, 49 "insufficient stock" and refunded, store shows 0 |
| The same confirmation sent twice | same order both times, stock taken once |
| order-service killed after commit, before publishing | 1 event waiting while down; published after restart, 1 sale in the ledger |
| Ledger against inventory after the load tests | 33 candies, 2,087 ledger entries, 0 mismatches |

## Product cache, before and after

`cd scripts && yarn bench:cache`. "Before" is product-service built from `main` as it stood before the cache
work; "after" is this version. Same stack and databases.

| | Before | After |
|---|---|---|
| Database reads for 50 simultaneous requests for an uncached candy | 50 | 1 |
| Price served right after a vendor changes it | the old price (it was re-cached for 1 hour) | the new price |

## Pagination and indexes, before and after

200,000 orders in a scratch database, page of 20, median `executionTimeMillis` of 7 runs. "Docs" is the number
of documents MongoDB examined. How to run it is at the top of `scripts/bench/pagination.js`.

| Rows before the page | No index: page number | No index: cursor | Index: page number | Index: cursor |
|---:|---:|---:|---:|---:|
| 0 | 69 ms (200,000 docs) | 69 ms (200,000) | 0 ms (20) | 0 ms (20) |
| 10,000 | 101 ms (200,000) | 103 ms (200,000) | 1 ms (20) | 0 ms (40) |
| 100,000 | 129 ms (200,000) | 84 ms (200,000) | 19 ms (20) | 0 ms (40) |
| 190,000 | 161 ms (200,000) | 62 ms (200,000) | 37 ms (20) | 0 ms (40) |

The index does most of the work. The cursor is what keeps deep pages flat: with page numbers, time grows with
depth even with the index, because every skipped index key is still walked (the explain output counts only the
20 documents fetched).

## Load: browsing

200 virtual shoppers listing the store and opening candies (30 s ramp, 60 s at peak, 10 s down).

| Requests | Per second | Failed | p50 | p95 | p99 | Max |
|---:|---:|---:|---:|---:|---:|---:|
| 56,384 | 559.9 | 0% | 16.3 ms | 155.1 ms | 219.3 ms | 307 ms |

## Load: checkout

50 virtual customers for 60 s, each repeatedly starting a payment, paying and confirming.

| Orders | Orders per second | Requests per second | Failed |
|---:|---:|---:|---:|
| 2,050 | 33.8 | 136.2 | 0% |

| Latency | p50 | p95 | p99 | Max |
|---|---:|---:|---:|---:|
| `POST /order/confirm` | 10.0 ms | 50 ms | 207.0 ms | 274.7 ms |
| All requests | 3.6 ms | 25.4 ms | 175 ms | 15.1 s |

The slowest request (15 s) is not a checkout one: confirm peaked at 275 ms. The likely cause, not verified, is
all 50 users signing up at once while user-service hashes passwords on its event loop.

## How far the store lags under checkout load, before and after

The same checkout load, measuring each outbox row from the order's commit to its publish. The relay used to
publish one batch of 20 per second, below the roughly 34 orders a second arriving; it now takes batch after
batch until the backlog is gone.

| | Before | After |
|---|---:|---:|
| Events still waiting when the run ended | 995 | 32 |
| Events published when the run ended | 1,090 | 2,018 |
| Delay from order to publish, p50 | 17.0 s | 2.4 s |
| Delay, p95 | 31.6 s | 2.8 s |
| Delay, max | 33.5 s | 2.9 s |
| Orders per second | 33.8 | 33.7 |
| Confirm p95 | 50 ms | 47 ms |

The remaining delay is mostly deliberate: the relay leaves rows younger than 2 s alone, which also accounts for
the events still waiting at the end. The latency tables above are from the "before" run.

The checkout figures were measured before each order also began recording what became of its payment (one more
write in the same transaction). They have not been measured again.

## Running the load tests

Start the stack with rate limiting off (every virtual user comes from one address) and stock a catalog:

```bash
docker compose -f development/docker-compose.full.yml -f development/docker-compose.smoke.yml -f development/docker-compose.load.yml up -d --build
```

```bash
cd scripts && yarn install && yarn seed:load
```

Then, from the repository root, with [k6](https://k6.io) installed:

```bash
k6 run scripts/load/browse.js
```

```bash
k6 run scripts/load/checkout.js
```

The numbers above used k6 0.52.0 in a container on the stack's network:

```bash
docker run --rm -i --network development_candyhouse-dev -e PRODUCT_URL=http://product-service:4001 grafana/k6:0.52.0 run - < scripts/load/browse.js
```

```bash
docker run --rm -i --network development_candyhouse-dev -e USER_URL=http://user-service:4000 -e PRODUCT_URL=http://product-service:4001 -e ORDER_URL=http://order-service:4002 -e STRIPE_URL=http://fake-stripe:12111 grafana/k6:0.52.0 run - < scripts/load/checkout.js
```
