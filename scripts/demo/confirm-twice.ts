// A client that did not see the answer sends the same confirmation again. There is still one order, and the
// stock is taken once.
//
//   cd scripts && yarn demo:retry
import assert from "assert/strict";
import { execFileSync } from "child_process";
import { ADDRESS, createCandy, items, ORDER, pay, register, request, seedAdmin, shownStock, sleep, stock, waitForStack, waitForStock } from "../lib/shop";

const main = async () => {
  await waitForStack(60000);
  const vendor = await register("vendor", "retry-vendor");
  const customer = await register("customer", "retry-buyer");
  const admin = await seedAdmin();
  const candy = await createCandy(vendor, "retried candy");
  await stock(vendor, admin, candy, 5);
  await waitForStock(candy, 5, 15000);
  const paymentIntentId = await pay(customer, candy, 2);

  const body = JSON.stringify({ paymentIntentId, items: items(candy, 2), address: ADDRESS });
  console.log(`$ curl -X POST ${ORDER}/order/confirm -H 'authorization: Bearer <token>' -H 'content-type: application/json' -d '${body}'`);
  const confirmWithCurl = () =>
    JSON.parse(
      execFileSync(
        "curl",
        ["-sS", "--fail-with-body", "-X", "POST", `${ORDER}/order/confirm`, "-H", `authorization: Bearer ${customer.token}`, "-H", "content-type: application/json", "-d", body],
        { encoding: "utf8" }
      )
    );
  const first = confirmWithCurl();
  console.log(`first answer:  order ${first._id}`);
  const second = confirmWithCurl();
  console.log(`second answer: order ${second._id}`);
  assert.equal(second._id, first._id, "the retry returns the same order");

  const { items: orders } = await request<{ items: { _id: string }[] }>("GET", `${ORDER}/order/user`, { token: customer.token });
  await waitForStock(candy, 3, 15000);
  await sleep(3000);
  console.log(`orders for this customer: ${orders.length}, stock shown in the store: ${await shownStock(candy)} (was 5, bought 2)`);
  assert.equal(orders.length, 1);
  assert.equal(await shownStock(candy), 3);
};

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
