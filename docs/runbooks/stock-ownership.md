# Releasing stock ownership in order-service

order-service now owns stock. product-service shows a copy (`displayStock`) fed by `inventory.changed`.

Do this in one maintenance window, in this order:

1. Make sure the Kafka topics `inventory.changed` and `inventory.changed.dlq` exist.
2. Stop order-service, product-service and store-ui.
3. Back up the order and product databases.
4. Create the inventory from order-service's current counts:
   `cd order-service && MONGO_URI='<order-service mongo uri>' yarn ts-node src/scripts/backfill-inventory.ts`
5. Rename the field in product-service:
   `cd product-service && MONGO_URI='<product-service mongo uri>' yarn ts-node src/scripts/migrate-display-stock.ts`
6. Start order-service. Its relay publishes one event per backfilled candy.
7. Start product-service, then store-ui. product-service reads `inventory.changed` from the beginning,
   so it catches up even though the events were published before it started.

Both scripts are safe to re-run.

Things to know:

- order-service's count is the one checkout was already enforcing. Where product-service showed a
  different number (a vendor edit never reached order-service), the order-service number wins.
- Vendors can no longer type a stock number. Stock goes up through inbound shipments.
- Rolling back means redeploying the old images and restoring both databases.
