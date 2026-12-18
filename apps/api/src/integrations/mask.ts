/**
 * Masks what a partner site sends before the demo company stores it (spec: stage 7, masking).
 * Nothing unmasked is ever written, so no later screen, PDF or log has anything to leak.
 */

const MASK = '[가림]';

/** Keeps the first and the last character: 홍길동 → 홍*동, 홍길 → 홍*, 홍 → *. */
export function maskName(name: string): string {
  const chars = [...name];
  if (chars.length <= 1) return '*';
  if (chars.length === 2) return `${chars[0]}*`;
  return `${chars[0]}${'*'.repeat(chars.length - 2)}${chars.at(-1)}`;
}

/** Keeps the first 3 and the last 4 digits: 01012345678 → 010****1234. */
export function maskPhone(digits: string): string {
  if (digits.length <= 7) return '*'.repeat(digits.length);
  return `${digits.slice(0, 3)}${'*'.repeat(digits.length - 7)}${digits.slice(-4)}`;
}

// Digits joined by spaces, dots, brackets or dashes of any width: 010-1234-5678, 010.1234.5678, (010)1234-5678.
const NUMBER_RUN = /\(?\d[\d\s.()\-\u2010-\u2015\u2212]*\d/g;
const EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]+/g;
/** A run this long is a phone number; dates (8 digits) and prices (commas) are not runs of 9+. */
const PHONE_DIGITS = 9;

/** Replaces phone numbers and email addresses in free text with [가림]. */
export function maskText(text: string): string {
  // NFKC turns full-width digits (０１０) into the ones the patterns match.
  return text
    .normalize('NFKC')
    .replace(EMAIL, MASK)
    .replace(NUMBER_RUN, (run) =>
      run.replace(/\D/g, '').length >= PHONE_DIGITS ? MASK : run,
    );
}

type Personal = {
  customerName: string;
  customerPhone: string;
  customerEmail: string | null;
  description: string;
};

export function maskInquiry<T extends Personal>(row: T): T {
  return {
    ...row,
    customerName: maskName(row.customerName),
    customerPhone: maskPhone(row.customerPhone),
    customerEmail: null,
    description: maskText(row.description),
  };
}
