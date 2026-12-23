# ADR 0014: Invoice page layout (columns, page breaks, pinned signature block)

**Status:** accepted (v0.5.1)

## Problems this fixed
1. The item table used fixed percentage column widths. The Discount column was 5.5% of the page (about 11 mm), too narrow for a figure like 1,54,312.50, which spilled into the next column.
2. The signature block (bank details, terms, "Certified that...", authorised signatory, common seal, buyer's signature) followed the totals wherever they ended, so it floated mid-page on short bills, and on a longer bill the totals stayed on page 1 while the signature block sat alone at the top of page 2.
3. Discounts were typed as amounts; shops think in percentages.

## Decisions
- **Columns are sized to the figures on the bill.** Each column gets the width its largest value needs (estimated from the Arial letter widths, with a safety margin), the description takes what is left, and the table switches to a slightly smaller font only if the description would get too narrow. All cells except the description never wrap.
- **The bill is split into sheets deliberately** instead of letting the browser break pages: each sheet is exactly one printed A4 page (281 mm tall inside the 7 mm margins) and is a flex column. The last sheet holds the total row, the summary and the footer; the footer is pinned to the bottom by a flexible spacer. Earlier sheets say "Continued on the next page" and the sheets are numbered "Page 1 of N". The last sheet always carries at least three rows, so the totals are never alone on a page. Each copy (Original, Duplicate...) is laid out independently.
- **Row heights are estimated from the text** (a description may wrap to several lines) and the other block heights are constants measured in the real print engine (Electron's Chromium) on sample bills, then rounded up. If an estimate is a little high a sheet has some blank space at the bottom; if it were low, the browser would simply push content to a further page, so nothing is ever hidden or cut off.
- **Discount**: typed as a percentage (up to two decimals, 0 to 100), turned into an amount of paise on entry (value before discount = quantity x rate, nearest paisa, halves up). Only the amount is stored and printed, so nothing else in the program changed. A reopened draft keeps its saved amount until quantity, rate or percentage is edited.

## Recalibrating
If the invoice design changes (fonts, margins, header), render sample bills through `printToPDF` (the same options the program uses: A4, background, `preferCSSPageSize`), measure the heights of the blocks (`.sheet` children) with `getBoundingClientRect`, and update the constants next to `firstHeaderMm` in `src/application/print/invoiceHtml.ts`. `tests/unit/invoiceLayout.test.ts` checks the guarantees (footer only on the last sheet and last in it, every line once and in order, widths sum to the page, a minimum of three rows on the last sheet).
