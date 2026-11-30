// mongosh script: page-number against cursor pagination, with and without the index, on 200,000 orders in
// a scratch database that is dropped afterwards.
//   docker cp scripts/bench/pagination.js candyhouse-mongodb-dev:/tmp/
//   docker exec candyhouse-mongodb-dev mongosh --quiet "mongodb://localhost:27017/candyhouse-bench?directConnection=true" /tmp/pagination.js
const TOTAL = 200000;
const PAGE = 20;
const RUNS = 7;
db.dropDatabase();
const start = Date.UTC(2026, 0, 1);
for (let i = 0; i < TOTAL; i += 10000) {
  db.orders.insertMany(Array.from({ length: 10000 }, (_, j) => ({ createdAt: new Date(start + (i + j) * 1000), price: 1 })), { ordered: false });
}
const median = (values) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
const measure = (cursorFactory) => {
  const times = [];
  let examined = 0;
  for (let run = 0; run < RUNS; run++) {
    const stats = cursorFactory().explain("executionStats").executionStats;
    times.push(stats.executionTimeMillis);
    examined = stats.totalDocsExamined;
  }
  return { ms: median(times), examined };
};
const sort = { createdAt: -1, _id: -1 };
const results = [];
for (const indexed of [false, true]) {
  if (indexed) db.orders.createIndex(sort);
  for (const depth of [0, 10000, 100000, 190000]) {
    const offset = measure(() => db.orders.find().sort(sort).skip(depth).limit(PAGE));
    const last = depth === 0 ? null : db.orders.find().sort(sort).skip(depth - 1).limit(1).next();
    const filter = last ? { $or: [{ createdAt: { $lt: last.createdAt } }, { createdAt: last.createdAt, _id: { $lt: last._id } }, { createdAt: null }] } : {};
    const cursor = measure(() => db.orders.find(filter).sort(sort).limit(PAGE));
    results.push({ index: indexed ? "yes" : "no", rowsBeforePage: depth, offsetMs: offset.ms, offsetDocs: offset.examined, cursorMs: cursor.ms, cursorDocs: cursor.examined });
  }
}
print(JSON.stringify(results));
db.dropDatabase();
