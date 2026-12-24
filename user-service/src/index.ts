import { METRICS_PORT, tracing } from "./instrument";
import * as dotenv from "dotenv";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import { connectDB } from "./lib/mongoose";
import authRouter from "./routers/user.router"
import { ValidateEnv } from "./utils/validate/validate-env";
import { isProducerConnected, producer } from "./lib/kafka";
import mongoose from "mongoose";
import { Lifecycle } from "./lib/lifecycle";
import { healthRouter } from "./routers/health.route";
import { metricsMiddleware, startMetricsServer } from "./lib/metrics";
import { requestContext } from "./middleware/request-context.middleware";
import { getRedis } from "./lib/redis";
import { startOutboxRelay, stopOutboxRelay } from "./workers/outbox-relay";

dotenv.config();
ValidateEnv()

if (!process.env.PORT) {
  process.exit(1);
}

const PORT: number = parseInt(process.env.PORT as string, 10);

const app = express();
// Behind a proxy or ingress, set TRUST_PROXY to the number of hops, or every client shares one address.
app.set("trust proxy", Number(process.env.TRUST_PROXY) || false);


const lifecycle = new Lifecycle();
// First, so that nothing else runs for a request refused during shutdown.
app.use(lifecycle.middleware);
app.use(metricsMiddleware);
app.use(helmet());
app.use(cors());
app.use(express.json());
app.use(requestContext);



(async () => {
  const metrics = startMetricsServer(METRICS_PORT);
  const redis = getRedis();
  if (!redis) console.warn("RATE LIMITING IS OFF: set REDIS_HOST or REDIS_USE_SENTINEL=true");

  app.use(
    healthRouter(
      {
        mongo: () => mongoose.connection.readyState === 1,
        kafka: isProducerConnected,
        redis: () => !redis || redis.status === "ready",
      },
      lifecycle
    )
  );
  app.get('/health', (req, res) => res.status(200).send('OK'));
  app.use("/users", authRouter);

  // Listen first: the process is alive while it connects, and /readyz says when it can take traffic.
  const server = app.listen(PORT, () => {
    console.log(`Listening on port ${PORT}`);
  });
  lifecycle.handleSignals(server, [
    // Before the producer, so the row being published is finished first.
    { name: "outbox relay", close: stopOutboxRelay },
    { name: "kafka producer", close: () => producer.disconnect() },
    { name: "mongo", close: () => mongoose.disconnect() },
    { name: "metrics", close: async () => metrics.close() },
    { name: "tracing", close: async () => tracing?.shutdown() },
    { name: "redis", close: async () => redis?.disconnect() },
  ]);

  try {
    await connectDB(process.env.MONGO_URI as string);
    await producer.connect();
    startOutboxRelay();
  } catch (err) {
    // Exit so the orchestrator restarts the service, rather than staying up and never ready.
    console.error("startup failed:", err);
    process.exit(1);
  }
})();
