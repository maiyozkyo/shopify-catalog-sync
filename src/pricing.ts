import type { PriceRules } from './types.ts';

export function formatCents(cents: number): string {
  return (cents / 100).toFixed(2);
}

export function parseMoneyToCents(v: string): number {
  return Math.round(Number(v) * 100);
}

/** Retail price in cents from a wholesale price (decimal currency units). Integer maths only. */
export function retailCents(wholesale: number, rules: PriceRules): number {
  const raw = Math.round(Number((wholesale * 100 * rules.markup).toPrecision(12)));
  let cents: number;
  switch (rules.rounding) {
    case 'ending-99': cents = raw <= 99 ? 99 : Math.ceil((raw - 99) / 100) * 100 + 99; break;
    case 'ending-95': cents = raw <= 95 ? 95 : Math.ceil((raw - 95) / 100) * 100 + 95; break;
    case 'nearest-half': cents = Math.round(raw / 50) * 50; break;
    default: cents = raw;
  }
  return Math.max(cents, rules.minPriceCents);
}

export function retailPrice(wholesale: number, rules: PriceRules): string {
  return formatCents(retailCents(wholesale, rules));
}
