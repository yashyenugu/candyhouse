import express from "express";
import request from "supertest";
import { metricsMiddleware, registry } from "../lib/metrics";
import { requestContext } from "../middleware/request-context.middleware";

const app = express();
app.use(metricsMiddleware);
app.use(express.json());
app.use(requestContext);
const router = express.Router();
router.post("/login", (_req, res) => void res.status(201).send());
app.use("/users", router);

describe("user-service observability", () => {
  it("returns a request id and counts the route with its prefix", async () => {
    const res = await request(app).post("/users/login").set("X-Request-Id", "abc").send({});

    expect(res.headers["x-request-id"]).toBe("abc");
    const metrics = await registry.metrics();
    expect(metrics).toContain('http_requests_total{method="POST",route="/users/login",status="201",service="user-service"} 1');
    expect(metrics).toContain("http_request_duration_seconds_bucket");
  });
});
