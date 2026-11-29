import * as dotenv from "dotenv";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import { connectDB } from "./lib/mongoose";
import authRouter from "./routers/user.router"
import { ValidateEnv } from "./utils/validate/validate-env";
import { producer } from "./lib/kafka";
import { getRedis } from "./lib/redis";

dotenv.config();
ValidateEnv()

if (!process.env.PORT) {
  process.exit(1);
}

const PORT: number = parseInt(process.env.PORT as string, 10);

const app = express();
// Behind a proxy or ingress, set TRUST_PROXY to the number of hops, or every client shares one address.
app.set("trust proxy", Number(process.env.TRUST_PROXY) || false);


app.use(helmet());
app.use(cors());
app.use(express.json());



(async () => {
  try {
    await connectDB(process.env.MONGO_URI as string);
    if (!getRedis()) console.warn("RATE LIMITING IS OFF: set REDIS_HOST or REDIS_USE_SENTINEL=true");

    app.get('/health', (req, res) => res.status(200).send('OK'));
    app.use("/users",authRouter)

    app.listen(PORT, () => {
      console.log(`Listening on port ${PORT}`);
    });
  }
  catch (err) {
    console.log(err)
  }
})()