# 0003: order-service owns stock

## Context
product-service and order-service each held a quantity for every candy and changed it separately. Checkout
enforced order-service's number while shoppers saw product-service's, and nothing brought them back together.

## Decision
order-service owns stock. `Inventory` holds the count on hand and `StockLedger` is an append-only history of
every change. Both change only through `applyStockChange`, inside a transaction, together with the outbox row
announcing the change. A removal matches only while enough is left, so concurrent orders cannot oversell.

product-service stores a copy, `displayStock`, from `inventory.changed`. Each event carries the count and a
version, so an older event arriving late is ignored. Vendors add stock by declaring inbound shipments that an
administrator receives; they cannot type a number.

## Consequences
- The check that matters happens in the same database as the order.
- The number in the store is eventually consistent. Checkout can refuse a candy the store still shows.
- For every candy the ledger sums to the count on hand; `yarn verify-ledger` checks it.
- Moving an existing deployment needs the steps in `docs/runbooks/stock-ownership.md`.
