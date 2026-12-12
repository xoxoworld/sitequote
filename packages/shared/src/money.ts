/** Quote amounts in integer won. All arithmetic is BigInt on thousandths of a unit. */

export class MoneyError extends Error {}

export type ItemInput = { quantity: string; unitPrice: number };

const QUANTITY = /^(\d{1,9})(?:\.(\d{1,3}))?$/;
export const MAX_UNIT_PRICE = 10_000_000_000;
export const MAX_TOTAL = 1_000_000_000_000n;

/** Quantity in thousandths: "12.5" → 12500n. */
function quantityMilli(quantity: string): bigint {
  const match = QUANTITY.exec(quantity);
  if (!match) {
    throw new MoneyError(
      `Quantity "${quantity}" must be a number with at most 9 digits and 3 decimals`,
    );
  }
  const [, whole, fraction = ''] = match;
  return BigInt(whole!) * 1000n + BigInt(fraction.padEnd(3, '0'));
}

function price(unitPrice: number): bigint {
  if (
    !Number.isInteger(unitPrice) ||
    unitPrice < 0 ||
    unitPrice > MAX_UNIT_PRICE
  ) {
    throw new MoneyError(
      `Unit price must be a whole number of won from 0 to ${MAX_UNIT_PRICE}`,
    );
  }
  return BigInt(unitPrice);
}

/** quantity × unitPrice, rounded half-up to the won. */
export function lineAmount(quantity: string, unitPrice: number): bigint {
  const milli = quantityMilli(quantity) * price(unitPrice);
  return (milli + 500n) / 1000n;
}

/** Line amounts, subtotal, VAT (10%, rounded down to the won) and total. */
export function computeTotals(items: ItemInput[]): {
  lines: bigint[];
  subtotal: bigint;
  vat: bigint;
  total: bigint;
} {
  const lines = items.map((i) => lineAmount(i.quantity, i.unitPrice));
  const subtotal = lines.reduce((sum, l) => sum + l, 0n);
  const vat = subtotal / 10n;
  const total = subtotal + vat;
  if (total > MAX_TOTAL) {
    throw new MoneyError(`The total may not exceed ${MAX_TOTAL} won`);
  }
  return { lines, subtotal, vat, total };
}
