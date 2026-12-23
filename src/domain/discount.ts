/**
 * A discount is TYPED as a percentage but STORED and PRINTED as an amount.
 * The amount is worked out from the line's value before discount (quantity x rate), rounded to the nearest paisa (halves round up).
 * Once a bill is saved only the amount exists, which is exactly what the invoice shows.
 */
import { mulDivRound } from './money';

/** The line's value before discount: quantity (in thousandths) x rate per piece (in paise). */
export function grossPaise(qtyMilli: number, ratePaise: number): number {
  return mulDivRound(qtyMilli, ratePaise, 1000);
}

/**
 * What the person typed ("10", "7.5", "12.25", "10%", " 5 % ") as basis points (1% = 100), or null if it is not a percentage from 0 to 100
 * with at most two decimals. An empty box means no discount (0).
 */
export function parsePercentBp(text: string): number | null {
  if (text.trim() === '') return 0;
  const t = text.trim().replace(/\s*%$/, '').trim();
  if (t === '') return null; // just a "%" sign
  const m = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(t);
  if (!m) return null;
  const bp = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
  return bp <= 10000 ? bp : null;
}

/** The discount amount in paise for a typed percentage, or null if the text is not a valid percentage. */
export function discountFromPercentText(qtyMilli: number, ratePaise: number, text: string): number | null {
  const bp = parsePercentBp(text);
  return bp === null ? null : mulDivRound(grossPaise(qtyMilli, ratePaise), bp, 10000);
}

/** The percentage that a stored discount amount corresponds to, as text ("" for no discount); used when a saved draft is reopened. */
export function percentTextFromDiscount(qtyMilli: number, ratePaise: number, discountPaise: number): string {
  const gross = grossPaise(qtyMilli, ratePaise);
  if (discountPaise <= 0 || gross <= 0) return '';
  return String(Number(((discountPaise * 100) / gross).toFixed(4)));
}
