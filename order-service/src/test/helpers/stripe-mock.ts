// A stand-in for the Stripe SDK. Webhook signatures are checked by the real library.
const RealStripe = jest.requireActual('stripe');

export const stripeMock = {
  retrieve: jest.fn(),
  createIntent: jest.fn(),
  refund: jest.fn(),
};

export const stripeModule = jest.fn().mockImplementation(() => ({
  paymentIntents: {
    retrieve: (...args: unknown[]) => stripeMock.retrieve(...args),
    create: (...args: unknown[]) => stripeMock.createIntent(...args),
  },
  refunds: { create: (...args: unknown[]) => stripeMock.refund(...args) },
}));
Object.assign(stripeModule, { webhooks: RealStripe.webhooks });
