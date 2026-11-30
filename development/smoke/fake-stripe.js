// A stand-in for the few Stripe API calls order-service makes, so the smoke test needs no account,
// key or network. Local and CI use only.
const http = require("http");
const { randomBytes } = require("crypto");

const intents = new Map();
const id = (prefix) => `${prefix}_${randomBytes(12).toString("hex")}`;

const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", (chunk) => (body += chunk));
  req.on("end", () => {
    const send = (status, data) => {
      res.writeHead(status, { "content-type": "application/json", "request-id": id("req") });
      res.end(JSON.stringify(data));
    };
    const form = new URLSearchParams(body);
    const path = req.url.split("?")[0];
    const [, intentId, action] = path.match(/^\/v1\/payment_intents\/([^/]+)(\/confirm)?$/) || [];

    if (req.method === "POST" && path === "/v1/payment_intents") {
      const intent = { id: id("pi"), object: "payment_intent", amount: Number(form.get("amount")), currency: form.get("currency"), status: "requires_payment_method" };
      intent.metadata = Object.fromEntries(
        [...form].filter(([key]) => key.startsWith("metadata[")).map(([key, value]) => [key.slice("metadata[".length, -1), value])
      );
      intent.client_secret = `${intent.id}_secret_${randomBytes(8).toString("hex")}`;
      intents.set(intent.id, intent);
      return send(200, intent);
    }
    const intent = intents.get(intentId);
    if (intent && req.method === "GET" && !action) return send(200, intent);
    if (intent && req.method === "POST" && action) {
      intent.status = "succeeded";
      return send(200, intent);
    }
    if (req.method === "POST" && path === "/v1/refunds") {
      return send(200, { id: id("re"), object: "refund", payment_intent: form.get("payment_intent"), status: "succeeded" });
    }
    return send(404, { error: { type: "invalid_request_error", message: `fake Stripe has no ${req.method} ${path}` } });
  });
});

server.listen(12111, () => console.log("fake Stripe listening on 12111"));
