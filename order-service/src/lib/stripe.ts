import Stripe from 'stripe';

// Built per call so the key is read after the environment is loaded.
export const getStripe = (): Stripe => new Stripe(process.env.STRIPE_SECRET_KEY as string, { apiVersion: '2025-07-30.basil' });
