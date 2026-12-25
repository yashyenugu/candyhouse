// Creates the admin account from ADMIN_EMAIL, ADMIN_PASSWORD and ADMIN_NAME.
// This is the only way to create an admin: no HTTP route accepts a role.
// Safe to re-run: it does nothing if a user with that email already exists.
import * as dotenv from "dotenv";
import mongoose from "mongoose";
import { v4 as uuidv4 } from "uuid";
import { z } from "zod";
import { connectDB } from "../lib/mongoose";
import { OutboxModel, addUserEvent } from "../models/outbox.model";
import { UserModel } from "../models/user.model";
import { registerInputSchema } from "../utils/schemas/user";
import { Role } from "../utils/types/user";

const adminEnvSchema = z.object({
  ADMIN_EMAIL: registerInputSchema.shape.email,
  ADMIN_PASSWORD: registerInputSchema.shape.password,
  ADMIN_NAME: registerInputSchema.shape.name,
});

// Expects an open database connection.
export async function seedAdmin(env: Record<string, string | undefined>) {
  const {
    ADMIN_EMAIL: email,
    ADMIN_PASSWORD: password,
    ADMIN_NAME: name,
  } = adminEnvSchema.parse(env);

  const existingUser = await UserModel.findOne({ email });

  if (existingUser) {
    // Deliberately not promoted: whoever registered this email chose its password.
    console.log(
      `A user with this email already exists with role "${existingUser.role}"; nothing to do.`
    );
    return "exists";
  }

  // Outside the transaction: a new database has no collections or unique indexes yet.
  await Promise.all([UserModel.init(), OutboxModel.init()]);

  // The admin and the event announcing it commit together. The running user-service's relay sends it.
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const [user] = await UserModel.create(
        [{ name, email, password, role: Role.Admin, appId: uuidv4() }],
        { session }
      );
      await addUserEvent(user, session);
    });
  } finally {
    await session.endSession();
  }

  console.log("Admin user created.");
  return "created";
}

async function main() {
  dotenv.config();

  const { MONGO_URI } = process.env;
  if (!MONGO_URI) {
    throw new Error("MONGO_URI is not set");
  }

  await connectDB(MONGO_URI);
  try {
    await seedAdmin(process.env);
  } finally {
    await mongoose.disconnect();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
