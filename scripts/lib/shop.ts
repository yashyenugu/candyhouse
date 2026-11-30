// A small client for a running CandyHouse stack, shared by the smoke test and the demo scripts.
import { execSync } from "child_process";
import { createHmac, randomBytes } from "crypto";
import { join } from "path";

export const USER = process.env.USER_URL || "http://localhost:4000";
export const PRODUCT = process.env.PRODUCT_URL || "http://localhost:4001";
export const ORDER = process.env.ORDER_URL || "http://localhost:4002";
export const UI = process.env.UI_URL || `http://localhost:${process.env.UI_PORT || 3000}`;
// The stand-in Stripe API of development/docker-compose.smoke.yml.
export const STRIPE = process.env.SMOKE_STRIPE_URL || "http://localhost:12111";
export const WEBHOOK_SECRET = process.env.SMOKE_WEBHOOK_SECRET || "whsec_smoke_local_only";

export const ROOT = join(__dirname, "..", "..");
// Set SMOKE_COMPOSE if the stack was started with other compose files or another project name.
export const COMPOSE =
  process.env.SMOKE_COMPOSE || "docker compose -f development/docker-compose.full.yml -f development/docker-compose.smoke.yml";

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export class HttpError extends Error {
  constructor(readonly status: number, message: string, readonly retryAfterSeconds?: number) {
    super(message);
  }
}

export const request = async <T = any>(
  method: string,
  url: string,
  { token, body, headers = {} }: { token?: string; body?: unknown; headers?: Record<string, string> } = {}
): Promise<T> => {
  const response = await fetch(url, {
    method,
    headers: {
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  const text = await response.text();
  if (!response.ok) {
    const retryAfter = Number(response.headers.get("retry-after")) || undefined;
    throw new HttpError(response.status, `${method} ${url} -> ${response.status} ${text.slice(0, 300)}`, retryAfter);
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    return text as unknown as T;
  }
};

// Retries until check returns a value other than undefined. Errors count as "not yet".
export const eventually = async <T>(what: string, check: () => Promise<T | undefined>, timeoutMs = 15000): Promise<T> => {
  const deadline = Date.now() + timeoutMs;
  let last = "";
  while (Date.now() < deadline) {
    try {
      const result = await check();
      if (result !== undefined) return result;
    } catch (error) {
      last = error instanceof Error ? error.message : String(error);
    }
    await sleep(250);
  }
  throw new Error(`timed out after ${timeoutMs}ms waiting for ${what}${last ? ` (last error: ${last})` : ""}`);
};

export const waitForStack = async (timeoutMs = 240000) => {
  for (const [name, url] of [
    ["user-service", `${USER}/readyz`],
    ["product-service", `${PRODUCT}/readyz`],
    ["order-service", `${ORDER}/readyz`],
  ]) {
    await eventually(`${name} to be ready`, async () => ((await request("GET", url)), true), timeoutMs);
  }
};

// Unique per run, so a run does not collide with an earlier one on the same databases.
export const RUN_ID = randomBytes(4).toString("hex");
const PASSWORD = `smoke-${randomBytes(9).toString("hex")}`;

export interface Account {
  email: string;
  token: string;
}

// Sign-up and sign-in are limited per client address, and running a few scripts in a row reaches that
// limit. Waits as long as the service asks.
const patiently = async <T>(call: () => Promise<T>): Promise<T> => {
  for (;;) {
    try {
      return await call();
    } catch (error) {
      if (!(error instanceof HttpError) || error.status !== 429 || !error.retryAfterSeconds || error.retryAfterSeconds > 90) throw error;
      console.log(`rate limited, waiting ${error.retryAfterSeconds}s`);
      await sleep(error.retryAfterSeconds * 1000);
    }
  }
};

export const register = async (kind: "customer" | "vendor", name: string): Promise<Account> => {
  const email = `${name}-${RUN_ID}@smoke.example.com`;
  const path = kind === "vendor" ? "/users/register-vendor" : "/users/register";
  await patiently(() => request("POST", `${USER}${path}`, { body: { name, email, password: PASSWORD, confirmPassword: PASSWORD } }));
  return login(email);
};

export const login = async (email: string): Promise<Account> => {
  const { accessToken } = await patiently(() => request("POST", `${USER}/users/login`, { body: { email, password: PASSWORD } }));
  return { email, token: accessToken };
};

// Admins cannot be created over HTTP, so this runs the seed script inside user-service.
export const seedAdmin = async (): Promise<Account> => {
  const email = `admin-${RUN_ID}@smoke.example.com`;
  const command =
    process.env.SMOKE_SEED_COMMAND ||
    `${COMPOSE} exec -T -e ADMIN_EMAIL -e ADMIN_PASSWORD -e ADMIN_NAME user-service yarn -s seed:admin`;
  execSync(command, {
    cwd: ROOT,
    stdio: "inherit",
    env: { ...process.env, ADMIN_EMAIL: email, ADMIN_PASSWORD: PASSWORD, ADMIN_NAME: "smoke admin" },
  });
  return login(email);
};

export interface Candy {
  _id: string;
  appId: string;
  name: string;
  price: number;
  displayStock: number;
}

// Creates a candy and waits until the other services know the vendor and the candy.
export const createCandy = async (vendor: Account, name: string, price = 2): Promise<Candy> => {
  const candy = await eventually("product-service to accept the vendor", () =>
    request<Candy>("POST", `${PRODUCT}/candy`, {
      token: vendor.token,
      body: { name: `${name} ${RUN_ID}`, description: "made by the smoke test", price, photo: { url: "https://res.cloudinary.com/demo/image/upload/sample.jpg", publicId: "sample" } },
    })
  );
  return candy;
};

// Declares a shipment and has the admin receive it.
export const stock = async (vendor: Account, admin: Account, candy: Candy, units: number) => {
  const shipment = await eventually("order-service to know the candy", () =>
    request<{ _id: string }>("POST", `${ORDER}/shipments`, { token: vendor.token, body: { candyId: candy.appId, expectedQty: units } })
  );
  await eventually("order-service to know the admin", () =>
    request("POST", `${ORDER}/shipments/${shipment._id}/receive`, { token: admin.token, body: { receivedQty: units } })
  );
};

export const shownStock = async (candy: Candy) => (await request<Candy>("GET", `${PRODUCT}/candy/${candy._id}`)).displayStock;

export const waitForStock = (candy: Candy, expected: number, timeoutMs = 3000) =>
  eventually(`the store to show ${expected} of ${candy.name}`, async () => ((await shownStock(candy)) === expected ? true : undefined), timeoutMs);

export const items = (candy: Candy, qty: number) => [
  { candy: candy.appId, qty, name: candy.name, price: candy.price, description: "d", photo: { url: "https://res.cloudinary.com/demo/image/upload/sample.jpg" } },
];

export const ADDRESS = "1 Smoke Street, Testville";

// Starts a payment and pays it with a test card on the stand-in Stripe. Returns the payment id.
export const pay = async (customer: Account, candy: Candy, qty: number): Promise<string> => {
  const { clientSecret } = await eventually("checkout to accept the cart", () =>
    request<{ clientSecret: string }>("POST", `${ORDER}/order`, { token: customer.token, body: { items: items(candy, qty), address: ADDRESS } })
  );
  const paymentIntentId = String(clientSecret).split("_secret_")[0];
  await request("POST", `${STRIPE}/v1/payment_intents/${paymentIntentId}/confirm`);
  return paymentIntentId;
};

export const confirm = (customer: Account, candy: Candy, qty: number, paymentIntentId: string) =>
  request("POST", `${ORDER}/order/confirm`, {
    token: customer.token,
    body: { paymentIntentId, items: items(candy, qty), address: ADDRESS },
  });

// Delivers a webhook signed the way Stripe signs them.
export const sendWebhook = (event: object) => {
  const payload = JSON.stringify(event);
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = createHmac("sha256", WEBHOOK_SECRET).update(`${timestamp}.${payload}`).digest("hex");
  return request("POST", `${ORDER}/webhooks/stripe`, { body: payload, headers: { "stripe-signature": `t=${timestamp},v1=${signature}` } });
};
