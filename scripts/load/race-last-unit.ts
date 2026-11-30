// 50 paid checkouts compete for one unit. Exactly one may succeed, and the rest get their money back.
import assert from "assert/strict";
import { Account, confirm, createCandy, HttpError, pay, register, seedAdmin, shownStock, stock, waitForStack, waitForStock } from "../lib/shop";

const BUYERS = 50;
// Spread over several accounts so the per-user rate limit does not decide the outcome.
const ACCOUNTS = 5;

const main = async () => {
  await waitForStack(60000);
  const vendor = await register("vendor", "race-vendor");
  const customers: Account[] = [];
  for (let i = 0; i < ACCOUNTS; i++) customers.push(await register("customer", `race-buyer-${i}`));
  const admin = await seedAdmin();
  const candy = await createCandy(vendor, "last one");
  await stock(vendor, admin, candy, 1);
  await waitForStock(candy, 1, 15000);

  // Everyone pays first, while the unit is still there, and then all confirm at once.
  const attempts: { customer: Account; paymentIntentId: string }[] = [];
  for (let i = 0; i < BUYERS; i++) {
    const customer = customers[i % ACCOUNTS];
    attempts.push({ customer, paymentIntentId: await pay(customer, candy, 1) });
  }

  const startedAt = Date.now();
  const outcomes = await Promise.all(
    attempts.map(({ customer, paymentIntentId }) =>
      confirm(customer, candy, 1, paymentIntentId).then(
        () => "order" as const,
        (error: HttpError) =>
          error.status === 400 && /Insufficient stock.*Your payment is being refunded/.test(error.message) ? ("refunded" as const) : error.message
      )
    )
  );
  const count = (outcome: string) => outcomes.filter((o) => o === outcome).length;
  const other = outcomes.filter((o) => o !== "order" && o !== "refunded");
  console.log(`${BUYERS} concurrent confirms in ${Date.now() - startedAt}ms: ${count("order")} order, ${count("refunded")} insufficient stock and refunded, ${other.length} other`);
  if (other.length > 0) console.log(other.slice(0, 5));

  assert.equal(count("order"), 1, "exactly one order");
  assert.equal(count("refunded"), BUYERS - 1, "everyone else is told it is sold out and refunded");
  await waitForStock(candy, 0, 10000);
  console.log(`Stock shown in the store: ${await shownStock(candy)}. No oversell.`);
};

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
