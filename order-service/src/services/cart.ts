import { createHash } from 'crypto';
import { HttpException } from '@/exceptions/HttpException';

export interface CartLine {
  candy: string;
  qty: number;
  price: number;
}

export const toCents = (price: number): number => Math.round(price * 100);

export const cartTotalCents = (lines: CartLine[]): number => lines.reduce((sum, line) => sum + toCents(line.price) * line.qty, 0);

// A fingerprint of what is being bought and at what price, whatever order the lines are in. Stored on the
// payment when it is started: only the server can write it, so confirmation can trust it.
export const cartDigest = (lines: CartLine[]): string =>
  createHash('sha256')
    .update(
      lines
        .map(line => `${line.candy}:${line.qty}:${toCents(line.price)}`)
        .sort()
        .join('\n'),
    )
    .digest('hex');

// A cart showing another price is refused, rather than charging something the customer did not see.
export const assertCatalogPrices = (lines: CartLine[], catalog: { appId: string; name: string; price: number }[]): void => {
  for (const line of lines) {
    const candy = catalog.find(c => c.appId === line.candy);
    if (!candy) throw new HttpException(400, 'One of the candies in your cart is no longer available');
    if (toCents(line.price) !== toCents(candy.price)) {
      throw new HttpException(409, `The price of ${candy.name} is now $${candy.price.toFixed(2)}. Remove it from your cart and add it again.`);
    }
  }
};

// Throws unless these lines are exactly what the payment was for.
export const assertPaidFor = (
  payment: { amount: number; metadata?: Record<string, string> | null },
  lines: CartLine[],
  catalog: { appId: string; name: string; price: number }[],
): void => {
  const recorded = payment.metadata?.cart;
  if (!recorded) {
    // Payments started before carts were recorded can only be checked against today's prices.
    assertCatalogPrices(lines, catalog);
  }
  if ((recorded && recorded !== cartDigest(lines)) || payment.amount !== cartTotalCents(lines)) {
    throw new HttpException(400, 'These items do not match what was paid for');
  }
};
