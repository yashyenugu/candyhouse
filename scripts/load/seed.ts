// Creates a stocked catalog for the load tests.
import { createCandy, register, seedAdmin, stock, waitForStack, waitForStock } from "../lib/shop";

const CANDIES = Number(process.env.LOAD_CANDIES || 30);

const main = async () => {
  await waitForStack(60000);
  const vendor = await register("vendor", "load-vendor");
  const admin = await seedAdmin();
  for (let i = 0; i < CANDIES; i++) {
    const candy = await createCandy(vendor, `load candy ${i}`);
    await stock(vendor, admin, candy, 100000);
    if (i === CANDIES - 1) await waitForStock(candy, 100000, 30000);
  }
  console.log(`${CANDIES} candies stocked.`);
};

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
