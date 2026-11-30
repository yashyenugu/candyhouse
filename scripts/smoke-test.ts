// Walks one customer journey through a running stack and exits non-zero at the first failure.
// Start the stack with development/docker-compose.smoke.yml (see that file), then:
//   cd scripts && yarn install && yarn smoke
import assert from "assert/strict";
import {
  Account,
  ADDRESS,
  Candy,
  confirm,
  createCandy,
  eventually,
  HttpError,
  items,
  ORDER,
  pay,
  PRODUCT,
  register,
  request,
  seedAdmin,
  sendWebhook,
  stock,
  UI,
  USER,
  waitForStack,
  waitForStock,
} from "./lib/shop";

const results: string[] = [];
const step = async <T>(name: string, run: () => Promise<T>): Promise<T> => {
  const startedAt = Date.now();
  try {
    const result = await run();
    results.push(`  ok    ${name} (${Date.now() - startedAt}ms)`);
    return result;
  } catch (error) {
    results.push(`  FAIL  ${name}: ${error instanceof Error ? error.message : String(error)}`);
    throw error;
  }
};

const journey = async () => {
  await step("services are ready", () => waitForStack());

  let customer!: Account, vendor!: Account, admin!: Account;
  await step("a customer and a vendor register", async () => {
    customer = await register("customer", "customer");
    vendor = await register("vendor", "vendor");
  });
  await step("an admin is seeded and signs in", async () => {
    admin = await seedAdmin();
    const { user } = await request("GET", `${USER}/users/verify`, { token: admin.token });
    assert.equal(user.role, "admin");
  });

  const candy: Candy = await step("the vendor creates a candy with no stock", async () => {
    const created = await createCandy(vendor, "smoke mint");
    assert.equal(created.displayStock, 0);
    return created;
  });
  await step("the vendor ships 10 units and the admin receives them", () => stock(vendor, admin, candy, 10));
  await step("the store shows 10 units", () => waitForStock(candy, 10, 10000));
  await step("the store finds it by search", async () => {
    const { items } = await request("GET", `${PRODUCT}/candy?q=smoke&inStockOnly=true&limit=100`);
    assert.ok(items.some((c: Candy) => c.appId === candy.appId));
  });

  await step("a cart with a made-up price is refused", async () => {
    await assert.rejects(
      request("POST", `${ORDER}/order`, { token: customer.token, body: { items: items({ ...candy, price: 0.01 }, 2), address: ADDRESS } }),
      /price of .* is now/
    );
  });
  await step("confirming more than was paid for is refused and refunded", async () => {
    const refused = await pay(customer, candy, 2);
    await assert.rejects(confirm(customer, candy, 5, refused), /do not match what was paid for\. Your payment is being refunded/);
    // The money has gone back, so the right items no longer get an order either.
    await assert.rejects(confirm(customer, candy, 2, refused), /being refunded/);
  });
  const paymentIntentId = await step("the customer pays for 2", () => pay(customer, candy, 2));
  const order = await step("the order is created", async () => {
    const created = await confirm(customer, candy, 2, paymentIntentId);
    assert.equal(created.status, "placed");
    return created;
  });
  await step("confirming again returns the same order", async () => {
    assert.equal((await confirm(customer, candy, 2, paymentIntentId))._id, order._id);
  });
  // The relay publishes an event once it is 2s old, so this takes about 3s.
  await step("the store shows 8", () => waitForStock(candy, 8, 6000));
  await step("the vendor sees the sale", async () => {
    const rows = await request("GET", `${ORDER}/sales/vendor`, { token: vendor.token });
    const row = rows.find((r: { candy: string }) => r.candy === candy.appId);
    assert.deepEqual([row.unitsSold, row.onHand], [2, 8]);
  });
  await step("asking for more than is left is refused", async () => {
    await assert.rejects(
      request("POST", `${ORDER}/order`, { token: customer.token, body: { items: items(candy, 9), address: ADDRESS } }),
      /only 8 left/
    );
  });

  await step("the customer cancels and a refund starts", async () => {
    const cancelled = await request("PATCH", `${ORDER}/order/${order._id}/cancel`, { token: customer.token });
    assert.equal(cancelled.status, "refund_pending");
  });
  await step("the store shows 10 again", () => waitForStock(candy, 10, 6000));
  await step("Stripe reports the refund and the order is refunded", async () => {
    await sendWebhook({
      id: `evt_smoke_${order._id}`,
      type: "charge.refunded",
      data: { object: { id: "ch_smoke", payment_intent: paymentIntentId, refunded: true } },
    });
    await eventually("the order to be refunded", async () => {
      const current = await request("GET", `${ORDER}/order/${order._id}`, { token: customer.token });
      return current.status === "refunded" ? true : undefined;
    });
  });
  await step("an unsigned webhook is refused", async () => {
    await assert.rejects(
      request("POST", `${ORDER}/webhooks/stripe`, { body: { id: "evt_forged" } }),
      (error: HttpError) => error.status === 400
    );
  });
  await step("the store UI serves its pages", async () => {
    if (process.env.SMOKE_SKIP_UI) return;
    for (const path of ["/", "/store", "/login"]) await eventually(`${UI}${path}`, async () => ((await request("GET", `${UI}${path}`)), true), 60000);
  });
};

journey()
  .then(() => {
    console.log(`\nSmoke test passed:\n${results.join("\n")}`);
  })
  .catch(() => {
    console.error(`\nSmoke test failed:\n${results.join("\n")}`);
    process.exit(1);
  });
