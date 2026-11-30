// k6: shoppers browsing the store. Ramps to 200 virtual users listing candies and opening a few.
//
//   k6 run scripts/load/browse.js
//
// Or with k6 in a container on the stack's network:
//   docker run --rm -i --network development_candyhouse-dev -e PRODUCT_URL=http://product-service:4001 \
//     grafana/k6:0.52.0 run - < scripts/load/browse.js
import http from "k6/http";
import { check, sleep } from "k6";

const PRODUCT = __ENV.PRODUCT_URL || "http://localhost:4001";
const PEAK = Number(__ENV.PEAK_VUS || 200);

export const options = {
  stages: [
    { duration: "30s", target: PEAK },
    { duration: "60s", target: PEAK },
    { duration: "10s", target: 0 },
  ],
  summaryTrendStats: ["avg", "p(50)", "p(95)", "p(99)", "max"],
  thresholds: { http_req_failed: ["rate<0.01"] },
};

export default function () {
  const list = http.get(`${PRODUCT}/candy?limit=20`, { tags: { name: "list" } });
  check(list, { "list is 200": (r) => r.status === 200 });
  const items = list.status === 200 ? list.json("items") : [];
  for (let i = 0; i < 3 && items.length > 0; i++) {
    const candy = items[Math.floor(Math.random() * items.length)];
    const detail = http.get(`${PRODUCT}/candy/${candy._id}`, { tags: { name: "detail" } });
    check(detail, { "detail is 200": (r) => r.status === 200 });
  }
  sleep(1);
}
