import express from "express";
import * as userController from "../controllers/user.controller"
import { rateLimit } from "../middleware/rate-limit.middleware";
import { validate } from "../middleware/validate.middleware";
import { loginInputSchema, refreshInputSchema, registerInputSchema } from "../utils/schemas/user";

const router = express.Router();

// Sign-in and sign-up are limited per client address and per account, so a password cannot be
// guessed quickly from one machine or from many.
const limited = (name: string) => [
  rateLimit({ name: `${name}:ip`, limit: 10, windowMs: 60 * 1000, id: (req) => req.ip }),
  rateLimit({
    name: `${name}:email`,
    limit: 5,
    windowMs: 15 * 60 * 1000,
    id: (req) => (typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : undefined),
  }),
];
// Both sign-up routes share one allowance.
const registerLimits = limited("register");

router.post("/register", ...registerLimits, validate(registerInputSchema), userController.signup)
router.post("/register-vendor", ...registerLimits, validate(registerInputSchema), userController.vendorSignup)
router.post("/login", ...limited("login"), validate(loginInputSchema), userController.login);
router.post("/refresh", validate(refreshInputSchema), userController.refresh);
router.post("/logout", validate(refreshInputSchema), userController.logout);
router.get("/verify", userController.getUser)


export default router;
