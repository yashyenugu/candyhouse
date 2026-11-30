// k6: 50 customers checking out at a steady rate against the stand-in Stripe. Each virtual user signs up
// once, then repeatedly starts a payment, pays it and confirms the order.
// Needs rate limits off (development/docker-compose.load.yml) and a stocked catalog (scripts: yarn seed:load).
import http from "k6/http";
import { check, fail, sleep } from "k6";
import { Counter } from "k6/metrics";

const USER = __ENV.USER_URL || "http://localhost:4000";
const PRODUCT = __ENV.PRODUCT_URL || "http://localhost:4001";
const ORDER = __ENV.ORDER_URL || "http://localhost:4002";
const STRIPE = __ENV.STRIPE_URL || "http://localhost:12111";
const orders = new Counter("orders_confirmed");

export const options = {
  scenarios: {
    checkout: { executor: "constant-vus", vus: Number(__ENV.VUS || 50), duration: __ENV.DURATION || "60s" },
  },
  summaryTrendStats: ["avg", "p(50)", "p(95)", "p(99)", "max"],
  thresholds: { http_req_failed: ["rate<0.01"], "http_req_duration{name:confirm}": ["p(95)<2000"] },
};

const json = { "content-type": "application/json" };
let token;

const signUp = () => {
  const email = `load-${__VU}-${Date.now()}@load.example.com`;
  const password = "load-test-only-password";
  const res = http.post(`${USER}/users/register`, JSON.stringify({ name: "load", email, password, confirmPassword: password }), { headers: json, tags: { name: "register" } });
  if (res.status !== 201) fail(`register ${res.status} ${res.body}`);
  token = res.json("accessToken");
  // order-service learns about the new user over Kafka.
  sleep(3);
};

export default function () {
  if (!token) signUp();
  const headers = Object.assign({ authorization: `Bearer ${token}` }, json);
  const catalog = http.get(`${PRODUCT}/candy?limit=100&q=load&inStockOnly=true`, { tags: { name: "list" } });
  const items = catalog.json("items");
  if (!items || items.length === 0) fail("no stocked candies: run `yarn seed:load` in scripts/");
  const candy = items[Math.floor(Math.random() * items.length)];
  const cart = [{ candy: candy.appId, qty: 1, name: candy.name, price: candy.price, description: candy.description, photo: { url: candy.photo.url } }];

  const start = http.post(`${ORDER}/order`, JSON.stringify({ items: cart, address: "1 Load St" }), { headers, tags: { name: "start" } });
  if (!check(start, { "payment started": (r) => r.status === 200 })) return sleep(1);
  const paymentIntentId = String(start.json("clientSecret")).split("_secret_")[0];
  http.post(`${STRIPE}/v1/payment_intents/${paymentIntentId}/confirm`, null, { tags: { name: "pay" } });
  const confirm = http.post(`${ORDER}/order/confirm`, JSON.stringify({ paymentIntentId, items: cart, address: "1 Load St" }), { headers, tags: { name: "confirm" } });
  if (check(confirm, { "order confirmed": (r) => r.status === 200 })) orders.add(1);
  sleep(1);
}
