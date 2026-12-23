import { describe, expect, it } from 'vitest';
import { business, fixtureBill, manyLines, render, sheetsOf } from '../helpers/invoiceFixture';

const FOOTER_TEXT = 'Certified that the particulars given above are true and correct';
const widthsOf = (html: string): number[] => [...(html.split('<colgroup>')[1] ?? '').split('</colgroup>')[0]!.matchAll(/width:([\d.]+)mm/g)].map((m) => Number(m[1]));
const bodyRows = (sheet: string): number => (sheet.match(/<td class="desc">/g) ?? []).length;

describe('the signature block is always at the bottom of the page', () => {
  it('a short bill is one sheet: the empty space is above the footer, and the footer is the last thing on the sheet', () => {
    const html = render(fixtureBill(manyLines(1)));
    const sheets = sheetsOf(html);
    expect(sheets).toHaveLength(1);
    const s = sheets[0] ?? '';
    expect(s.indexOf('class="fill"')).toBeGreaterThan(s.indexOf('Total Amount after Tax')); // totals first, then the spring, then the footer
    expect(s.indexOf(FOOTER_TEXT)).toBeGreaterThan(s.indexOf('class="fill"'));
    expect(s.slice(s.indexOf("Buyer's Signature"))).not.toMatch(/<table|<div class=|<p>/); // nothing is printed under the signature block, only closing tags
    expect(s).toContain('Common Seal');
    expect(s).toContain("Buyer's Signature");
  });

  it('however long the bill, the totals and the signature block appear once, together, on the LAST sheet only', () => {
    for (const n of [1, 5, 14, 15, 16, 25, 40, 90]) {
      const sheets = sheetsOf(render(fixtureBill(manyLines(n))));
      expect(sheets.length, `${String(n)} lines`).toBe(sheets.length);
      sheets.forEach((s, i) => {
        const last = i === sheets.length - 1;
        expect(s.includes(FOOTER_TEXT), `${String(n)} lines, sheet ${String(i + 1)} footer`).toBe(last);
        expect(s.includes('Total Amount after Tax'), `${String(n)} lines, sheet ${String(i + 1)} totals`).toBe(last);
        expect(s.includes('class="total-row"'), `${String(n)} lines, sheet ${String(i + 1)} total row`).toBe(last);
        expect(s.includes('Continued on the next page'), `${String(n)} lines, sheet ${String(i + 1)} note`).toBe(!last);
        expect(s.includes('class="fill"'), `${String(n)} lines, sheet ${String(i + 1)} spring`).toBe(true);
      });
    }
  });

  it('every line appears exactly once, in order, across the sheets; the last sheet is never left with a lonely row', () => {
    for (const n of [16, 25, 40, 90]) {
      const sheets = sheetsOf(render(fixtureBill(manyLines(n))));
      expect(sheets.length).toBeGreaterThan(1);
      const text = sheets.join('');
      const found = [...text.matchAll(/ITEM NUMBER (\d+) PLASTIC MILK CAN/g)].map((m) => Number(m[1]));
      expect(found).toEqual(Array.from({ length: n }, (_, i) => i + 1));
      expect(bodyRows(sheets[sheets.length - 1] ?? '')).toBeGreaterThanOrEqual(3);
      sheets.forEach((s, i) => expect(s).toContain(`Page ${String(i + 1)} of ${String(sheets.length)}`));
    }
    expect(sheetsOf(render(fixtureBill(manyLines(3))))[0]).not.toContain('Page 1 of'); // a one-sheet bill has no page numbers
  });

  it('every copy gets its own sheets, and a cancelled or draft bill is stamped on every sheet', () => {
    const labels = ['Original for Recipient', 'Duplicate for Transporter', 'Triplicate for Supplier'];
    const html = render(fixtureBill(manyLines(30), 'INTRA', 'CANCELLED'), labels);
    expect(html.match(/<section class="copy">/g)).toHaveLength(3);
    const sheets = sheetsOf(html);
    expect(sheets.length % 3).toBe(0);
    expect(sheets.every((s) => s.includes('class="wm">CANCELLED'))).toBe(true);
    expect(html.match(new RegExp(FOOTER_TEXT, 'g'))).toHaveLength(3); // once per copy
    for (const l of labels) expect(html).toContain(l);
    expect(sheetsOf(render(fixtureBill(manyLines(2), 'INTRA', 'DRAFT')))[0]).toContain('DRAFT - NOT A TAX INVOICE');
  });

  it('a very tall header (long address, long terms) is allowed for: fewer rows fit, but nothing is lost', () => {
    const tall = { ...business, address: 'PLOT 12 INDUSTRIAL ESTATE PHASE II SECTOR 5 OFF NATIONAL HIGHWAY SIX NEAR THE OLD RAILWAY CROSSING\nBEHIND THE DISTRICT MILK COOPERATIVE UNION OFFICE KOLKATA 700001', terms: Array.from({ length: 12 }, (_, i) => `${String(i + 1)}. Goods once sold will not be taken back or exchanged except as provided by law.`).join('\n') };
    const normal = sheetsOf(render(fixtureBill(manyLines(8)))).length;
    const bigger = sheetsOf(render(fixtureBill(manyLines(8)), ['Original'], tall));
    expect(bigger.length).toBeGreaterThanOrEqual(normal);
    expect(bigger.join('').match(/ITEM NUMBER/g)).toHaveLength(8);
    expect(bigger.filter((s) => s.includes(FOOTER_TEXT))).toHaveLength(1);
  });
});

describe('figures never spill out of their column', () => {
  it('column widths add up to the page width, and the discount column grows with its figures', () => {
    const small = render(fixtureBill([{ desc: 'WASHER', qty: 1000, rate: 1000, disc: 50 }]));
    const huge = render(fixtureBill([{ desc: 'PLASTIC MILK CAN 40 LTR', qty: 100000, rate: 1234500, disc: 15431250 }]));
    for (const html of [small, huge]) {
      const w = widthsOf(html);
      expect(w).toHaveLength(13);
      expect(Math.abs(w.reduce((a, b) => a + b, 0) - 196)).toBeLessThan(1);
    }
    const [sw, hw] = [widthsOf(small), widthsOf(huge)];
    expect(sw[6]).toBeLessThan(hw[6] ?? 0); // the discount column (7th) is sized to what it holds
    expect(hw[6]).toBeGreaterThanOrEqual(16); // "1,54,312.50" fits (about 15 mm at this size)
    expect(hw[0]).toBeGreaterThanOrEqual(12); // the description still has room, and wraps
    // the old fixed layout gave the discount column 5.5% of 196 mm = 10.8 mm, too narrow for such a figure
    expect(hw[6]).toBeGreaterThan(0.055 * 196);
  });

  it('shows the discount as an amount on the invoice, and numbers are kept on one line', () => {
    const html = render(fixtureBill([{ desc: 'PLASTIC MILK CAN', qty: 2000, rate: 92500, disc: 18500 }]));
    expect(html).toContain('185.00'); // the discount amount (10% of Rs. 1,850.00)
    expect(html).toContain('white-space: nowrap');
    expect(html).toContain('table-layout: fixed');
  });

  it('the IGST layout has its own, narrower set of columns (11), also adding up to the page', () => {
    const w = widthsOf(render(fixtureBill(manyLines(3), 'INTER')));
    expect(w).toHaveLength(11);
    expect(Math.abs(w.reduce((a, b) => a + b, 0) - 196)).toBeLessThan(1);
  });
});
