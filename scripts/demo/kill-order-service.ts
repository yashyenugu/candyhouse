// Kills order-service right after a checkout commits, before the stock event is published, and shows
// that after a restart the event is delivered exactly once.
import assert from "assert/strict";
import { execSync } from "child_process";
import { COMPOSE, confirm, createCandy, ORDER, pay, register, request, ROOT, seedAdmin, shownStock, sleep, stock, waitForStack, waitForStock } from "../lib/shop";

const MONGO = process.env.MONGO_CONTAINER || "candyhouse-mongodb-dev";
const sh = (command: string) => execSync(command, { cwd: ROOT, encoding: "utf8" }).trim();
const mongo = (db: string, query: string) =>
  sh(`docker exec ${MONGO} mongosh --quiet "mongodb://localhost:27017/candyhouse-${db}?directConnection=true" --eval '${query}'`);

const main = async () => {
  await waitForStack(60000);
  const vendor = await register("vendor", "demo-vendor");
  const customer = await register("customer", "demo-buyer");
  const admin = await seedAdmin();
  const candy = await createCandy(vendor, "demo candy");
  await stock(vendor, admin, candy, 5);
  await waitForStock(candy, 5, 15000);

  const paymentIntentId = await pay(customer, candy, 2);
  const order = await confirm(customer, candy, 2, paymentIntentId);
  // SIGKILL: no chance to publish or clean up.
  sh(`${COMPOSE} kill -s KILL order-service`);
  const pending = () => Number(mongo("orders", `db.outboxes.countDocuments({status:"pending","messages.key":"${candy.appId}"})`));
  console.log(`order ${order._id} committed; order-service killed`);
  console.log(`unpublished events: ${pending()}, stock shown in the store: ${await shownStock(candy)}`);
  assert.equal(pending(), 1, "the event should still be waiting (the relay publishes after 2s)");
  await sleep(3000);
  assert.equal(await shownStock(candy), 5, "nothing can have published it while the service is down");

  sh(`${COMPOSE} start order-service`);
  await waitForStack(180000);
  await waitForStock(candy, 3, 60000);
  await sleep(5000);

  const sold = Number(mongo("orders", `db.stockledgers.countDocuments({candyId:"${candy.appId}",type:"sold"})`));
  console.log(`after restart: unpublished events ${pending()}, stock shown ${await shownStock(candy)}, sales in the ledger ${sold}`);
  assert.equal(pending(), 0);
  assert.equal(await shownStock(candy), 3, "applied exactly once");
  assert.equal(sold, 1);
  const again = await confirm(customer, candy, 2, paymentIntentId);
  assert.equal(again._id, order._id, "retrying the checkout returns the same order");
  await request("GET", `${ORDER}/order/${order._id}`, { token: customer.token });
  console.log("Recovered: one order, one stock event applied.");
};

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
