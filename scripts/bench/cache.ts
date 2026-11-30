// Measures the candy detail cache on a running stack: how many database reads simultaneous misses cause,
// and whether a price change shows up. It only uses calls the old and the new product-service share, so the
// two can be compared.
//
//   cd scripts && yarn bench:cache
import { execFileSync } from "child_process";
import { Candy, eventually, PRODUCT, register, request, RUN_ID } from "../lib/shop";

const REQUESTS = 50;
const container = process.env.MONGO_CONTAINER || "candyhouse-mongodb-dev";
const mongo = (script: string) =>
  execFileSync("docker", ["exec", container, "mongosh", "--quiet", "mongodb://localhost:27017/candyhouse-products?directConnection=true", "--eval", script], {
    encoding: "utf8",
  }).trim();

const main = async () => {
  await eventually("product-service to answer", () => request("GET", `${PRODUCT}/candy?limit=1`), 120000);
  const vendor = await register("vendor", "cache-vendor");
  const candy = await eventually("product-service to accept the vendor", () =>
    request<Candy>("POST", `${PRODUCT}/candy`, {
      token: vendor.token,
      // `quantity` is required by the old service and ignored by the new one.
      body: { name: `cache candy ${RUN_ID}`, description: "cache bench", price: 2, quantity: 1, photo: { url: "https://res.cloudinary.com/demo/image/upload/sample.jpg", publicId: "sample" } },
    })
  );
  const url = `${PRODUCT}/candy/${candy._id}`;

  // Never requested before, so nothing is cached. The profiler records every query on this database.
  mongo("db.setProfilingLevel(0); db.system.profile.drop(); db.setProfilingLevel(2)");
  await Promise.all(Array.from({ length: REQUESTS }, () => request("GET", url)));
  const reads = mongo(
    `db.setProfilingLevel(0); db.system.profile.countDocuments({ ns: "candyhouse-products.candies", op: "query", "command.filter._id": ObjectId("${candy._id}") })`
  );
  console.log(`${REQUESTS} simultaneous requests for an uncached candy: ${reads} database reads`);

  // Viewed often enough to be cached for a long time, then repriced.
  for (let i = 0; i < 6; i++) await request("GET", url);
  await request("PATCH", url, { token: vendor.token, body: { price: 3 } });
  const served = (await request<Candy>("GET", url)).price;
  console.log(`price changed from 2 to 3; the next request was served ${served} (${served === 3 ? "fresh" : "stale"})`);
};

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
