import { describe, expect, it } from 'vitest';
import { discountFromPercentText, grossPaise, parsePercentBp, percentTextFromDiscount } from '../../src/domain/discount';

describe('typing a discount as a percentage', () => {
  it('reads what people actually type', () => {
    expect(parsePercentBp('10')).toBe(1000);
    expect(parsePercentBp('7.5')).toBe(750);
    expect(parsePercentBp('12.25')).toBe(1225);
    expect(parsePercentBp('0.05')).toBe(5);
    expect(parsePercentBp('10%')).toBe(1000);
    expect(parsePercentBp('  5 % ')).toBe(500);
    expect(parsePercentBp('100')).toBe(10000);
    expect(parsePercentBp('')).toBe(0); // an empty box means no discount
    expect(parsePercentBp('   ')).toBe(0);
  });

  it('refuses anything that is not a percentage between 0 and 100 with at most two decimals', () => {
    for (const bad of ['-5', '100.01', '101', '1000', '10.123', 'ten', '1e2', '5,5', '%', '.5', '5.', '12 3', '--1']) {
      expect(parsePercentBp(bad), bad).toBeNull();
    }
  });

  it('works out the amount from quantity x rate, rounded to the nearest paisa (halves up)', () => {
    // 2 cans at Rs. 925.00 = Rs. 1,850.00
    expect(grossPaise(2000, 92500)).toBe(185000);
    expect(discountFromPercentText(2000, 92500, '10')).toBe(18500); // Rs. 185.00
    expect(discountFromPercentText(2000, 92500, '7.5')).toBe(13875); // Rs. 138.75
    expect(discountFromPercentText(2000, 92500, '')).toBe(0);
    expect(discountFromPercentText(2000, 92500, '100')).toBe(185000); // the whole line
    expect(discountFromPercentText(2000, 92500, '0')).toBe(0);
    // rounding: 3 pieces at Rs. 0.33 = 99 paise; 7.5% of 99 = 7.425 -> 7 ; 10% of 995 paise = 99.5 -> 100 (half up)
    expect(discountFromPercentText(3000, 33, '7.5')).toBe(7);
    expect(discountFromPercentText(1000, 995, '10')).toBe(100);
    expect(discountFromPercentText(1000, 995, 'abc')).toBeNull();
    // a fractional quantity: 2.5 litres at Rs. 55.50 = Rs. 138.75; 12% = Rs. 16.65
    expect(grossPaise(2500, 5550)).toBe(13875);
    expect(discountFromPercentText(2500, 5550, '12')).toBe(1665);
  });

  it('handles large bills exactly (no floating-point drift)', () => {
    // 100 pieces at Rs. 12,345.00 = Rs. 12,34,500.00; 12.5% = Rs. 1,54,312.50
    expect(discountFromPercentText(100000, 1234500, '12.5')).toBe(15431250);
    expect(discountFromPercentText(1000000, 99999999, '33.33')).toBe(Math.round((1000000 * 99999999 / 1000) * 0.3333));
  });

  it('turns a saved amount back into a percentage for reopening a draft', () => {
    expect(percentTextFromDiscount(2000, 92500, 18500)).toBe('10');
    expect(percentTextFromDiscount(2000, 92500, 13875)).toBe('7.5');
    expect(percentTextFromDiscount(2000, 92500, 0)).toBe('');
    expect(percentTextFromDiscount(0, 92500, 100)).toBe(''); // nothing to take a percentage of
    expect(percentTextFromDiscount(3000, 33, 7)).toBe('7.0707'); // not a round percentage: kept faithfully (the saved amount itself is what gets used)
  });
});
