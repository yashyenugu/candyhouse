# Catching order-service's catalog up

product-service now announces a candy when a vendor edits it, not only when it is created. Edits made before
this change never reached order-service. Once product-service is running the new version, announce every
candy again:

`cd product-service && MONGO_URI='<product-service mongo uri>' KAFKA_URL='<broker>' yarn ts-node -r tsconfig-paths/register src/scripts/republish-candies.ts`

It prints how many candies it published and skipped, and is safe to re-run.
