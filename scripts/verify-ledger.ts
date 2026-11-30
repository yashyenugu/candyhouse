// Checks that, for every candy, the stock ledger adds up to the count on hand. Reads order-service's
// database through the MongoDB shell of the local compose stack.
//
//   cd scripts && yarn verify-ledger
//
// MONGO_CONTAINER and MONGO_URI override where to look.
import { execFileSync } from "child_process";

const container = process.env.MONGO_CONTAINER || "candyhouse-mongodb-dev";
const uri = process.env.MONGO_URI || "mongodb://localhost:27017/candyhouse-orders?directConnection=true";

// One aggregation, so the two collections are compared from a single moment.
const query = `
JSON.stringify(db.inventories.aggregate([
  { $lookup: { from: "stockledgers", localField: "candyId", foreignField: "candyId", as: "rows" } },
  { $project: { _id: 0, candyId: 1, onHand: 1, entries: { $size: "$rows" }, ledger: { $sum: "$rows.delta" } } },
  { $unionWith: { coll: "stockledgers", pipeline: [
    { $group: { _id: "$candyId", ledger: { $sum: "$delta" }, entries: { $sum: 1 } } },
    { $lookup: { from: "inventories", localField: "_id", foreignField: "candyId", as: "inventory" } },
    { $match: { inventory: { $size: 0 } } },
    { $project: { _id: 0, candyId: "$_id", onHand: null, ledger: 1, entries: 1 } }
  ] } }
]).toArray())`;

const output = execFileSync("docker", ["exec", container, "mongosh", "--quiet", uri, "--eval", query], { encoding: "utf8" });
const rows: { candyId: string; onHand: number | null; ledger: number; entries: number }[] = JSON.parse(output);

const wrong = rows.filter((row) => row.onHand !== row.ledger);
for (const row of wrong) console.error(`MISMATCH ${row.candyId}: on hand ${row.onHand}, ledger ${row.ledger} over ${row.entries} entries`);
console.log(`${rows.length} candies checked, ${rows.reduce((sum, row) => sum + row.entries, 0)} ledger entries, ${wrong.length} mismatches.`);
process.exit(wrong.length > 0 ? 1 : 0);
