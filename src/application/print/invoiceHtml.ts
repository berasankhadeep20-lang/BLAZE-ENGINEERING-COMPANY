/**
 * The printed A4 "Tax Invoice cum Challan", laid out like the supplied sample: business heading and contact/GST line, the title, invoice and order details,
 * Bill To, the item table (description, HSN, quantity, UOM, rate, amount, discount, taxable value, CGST and SGST rate and amount, total), the totals box,
 * amount in words, delivery note, terms, declaration, bank details, seal and signatures. Inter-state bills show IGST instead of CGST and SGST.
 *
 * This is a pure function: bill + business details in, one self-contained HTML document out (one page set per copy label). The same HTML is used for the
 * on-screen preview, for printing and for PDF export, so they can never differ. No scripts and no external files: fonts are the computer's own,
 * the logo is embedded, and a content-security policy forbids everything else.
 */
import { formatINR, formatQty } from '../../domain/money';
import { bpToPercent, displayDate, escapeHtml } from '../../shared/format';
import type { SaleBillDto } from '../sales/saleService';

export interface InvoiceBusiness {
  name: string;
  address: string | null;
  phone: string | null;
  email: string | null;
  gstin: string | null;
  title: string;
  terms: string | null;
  declaration: string;
  bankName: string | null;
  bankBranch: string | null;
  bankAccountNo: string | null;
  bankIfsc: string | null;
  logoDataUri: string | null; // data:image/png or data:image/jpeg only
}

export interface InvoiceRenderInput {
  bill: SaleBillDto;
  business: InvoiceBusiness;
  copyLabels: string[]; // one page set per label; empty = one page set with no label
  /** Set when `bill` is really a credit note (billNo = the note number, invoiceDate = the note date): the header rows then refer to the original invoice. */
  creditNote?: { against: string; againstDate: string; reason: string };
}

const esc = escapeHtml;
const multiline = (s: string): string => esc(s).replace(/\r?\n/g, '<br>');
const money = (paise: number): string => formatINR(paise);

const CSS = `
@page { size: A4; margin: 7mm; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body { font-family: Arial, Helvetica, "DejaVu Sans", sans-serif; font-size: 8pt; color: #000; }
.sheet { position: relative; height: 281mm; display: flex; flex-direction: column; page-break-after: always; break-after: page; }
.copy:last-child > .sheet:last-child { page-break-after: auto; break-after: auto; }
.sheet > * { flex: none; }
.sheet > .fill { flex: 1 1 auto; min-height: 0; }
table { border-collapse: collapse; width: 100%; }
td, th { border: 0.6pt solid #000; padding: 1.4mm 1.6mm; vertical-align: top; }
.head td { text-align: center; padding: 2mm; }
.head td.left { text-align: left; font-weight: bold; font-size: 10pt; padding: 1.6mm 2mm; }
.biz-name { font-size: 15pt; font-weight: bold; letter-spacing: 0.3pt; }
.biz-line { font-size: 8pt; margin-top: 0.8mm; }
.logo { max-height: 17mm; max-width: 38mm; }
.copy-label { font-size: 7.5pt; font-weight: bold; text-align: center; vertical-align: middle; width: 32mm; }
.title td { text-align: center; font-size: 11pt; font-weight: bold; padding: 1.2mm; }
.title td.pg, .head td.pg { text-align: right; font-size: 7.5pt; font-weight: normal; width: 26mm; white-space: nowrap; vertical-align: middle; }
.meta td { padding: 1mm 1.6mm; }
.meta .k { font-weight: bold; white-space: nowrap; width: 27mm; border-right: 0; }
.meta .v { border-left: 0; }
.billto .t { font-weight: bold; font-size: 7.5pt; text-decoration: underline; }
.billto .n { font-weight: bold; font-size: 9pt; }
table.items { table-layout: fixed; }
table.items thead { display: table-header-group; }
table.items tr { page-break-inside: avoid; }
table.items th { text-align: center; font-size: 7pt; background: #eeeeee; vertical-align: middle; padding: 1mm 0.6mm; }
table.items td { font-size: 7.6pt; padding: 1.2mm 1mm; white-space: nowrap; }
table.items.dense th { font-size: 6.4pt; }
table.items.dense td { font-size: 6.8pt; padding: 1mm 0.8mm; }
table.items td.desc { white-space: normal; word-wrap: break-word; }
.r { text-align: right; }
.c { text-align: center; }
.total-row td { font-weight: bold; background: #f6f6f6; }
.sum td { padding: 1.2mm 2mm; }
.sum .lbl { font-weight: bold; }
.sum .amt { text-align: right; white-space: nowrap; width: 28mm; }
.sum .strong td { font-weight: bold; font-size: 9pt; }
.words { font-weight: bold; }
.foot { page-break-inside: avoid; break-inside: avoid; }
.foot td { padding: 2mm; }
.sign { height: 20mm; }
.small { font-size: 7.4pt; }
.next-note { text-align: right; font-size: 7.5pt; font-style: italic; padding-top: 1.2mm; }
.wm { position: absolute; top: 38%; left: 0; right: 0; text-align: center; font-size: 54pt; font-weight: bold; color: #cc0000; opacity: 0.16; transform: rotate(-22deg); pointer-events: none; }
`;

function businessHeader(b: InvoiceBusiness, copyLabel: string | null): string {
  const contact = [b.gstin ? `GSTIN : ${esc(b.gstin)}` : '', b.email ? `Email : ${esc(b.email)}` : '', b.phone ? `Phone : ${esc(b.phone)}` : ''].filter(Boolean).join('&nbsp;&nbsp;&nbsp;');
  const logo = b.logoDataUri && /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(b.logoDataUri) ? `<img class="logo" src="${b.logoDataUri}" alt="">` : '';
  return `<table class="head"><tr>
    <td style="width:${logo ? '40mm' : '0'};${logo ? '' : 'display:none;'}">${logo}</td>
    <td><div class="biz-name">${esc(b.name)}</div>
      ${b.address ? `<div class="biz-line">${multiline(b.address)}</div>` : ''}
      ${contact ? `<div class="biz-line">${contact}</div>` : ''}</td>
    ${copyLabel ? `<td class="copy-label">${esc(copyLabel)}</td>` : ''}
  </tr></table>`;
}

function summary(bill: SaleBillDto): string {
  const t = bill.totals;
  const inter = bill.taxType === 'INTER';
  const roundOff = t.roundOffPaise === 0 ? '' : `<tr><td class="lbl">Round off</td><td class="amt">${t.roundOffPaise > 0 ? '+' : '-'}${money(Math.abs(t.roundOffPaise))}</td></tr>`;
  const deliveryNote = t.deliveryPaise > 0 ? `<div style="margin-top:2mm;">Delivery charges Rs.${money(t.deliveryPaise)} added in Bill with ${bpToPercent(t.deliveryGstRateBp)}% GST</div>` : '';
  const taxRows = inter
    ? `<tr><td class="lbl">Add : IGST</td><td class="amt">Rs. ${money(t.igstPaise)}</td></tr>`
    : `<tr><td class="lbl">Add : CGST</td><td class="amt">Rs. ${money(t.cgstPaise)}</td></tr><tr><td class="lbl">Add : SGST</td><td class="amt">Rs. ${money(t.sgstPaise)}</td></tr>`;
  return `<table class="sum"><tr>
    <td style="width:52%"><div>Invoice Amount in Words :</div><div class="words" style="margin-top:1mm;">${esc(t.amountInWords)}</div>${deliveryNote}</td>
    <td style="padding:0;"><table style="border:0;">
      <tr><td class="lbl">Total Amount before Tax</td><td class="amt">Rs. ${money(t.taxableTotalPaise)}</td></tr>
      ${taxRows}
      <tr><td class="lbl">Total Tax Amount</td><td class="amt">Rs. ${money(t.totalTaxPaise)}</td></tr>
      ${roundOff}
      <tr class="strong"><td class="lbl">Total Amount after Tax</td><td class="amt">Rs. ${money(t.totalPaise)}</td></tr>
    </table></td></tr></table>`;
}

function footer(b: InvoiceBusiness): string {
  const bank = [b.bankName ? esc(b.bankName) : '', b.bankBranch ? esc(b.bankBranch) : ''].filter(Boolean).join(', ');
  const bankBlock =
    bank || b.bankAccountNo || b.bankIfsc
      ? `<div><b>Bank Details:</b></div>${bank ? `<div>Bank A/c: ${bank}</div>` : ''}<div>${b.bankAccountNo ? `A/c No.: ${esc(b.bankAccountNo)}` : ''}${b.bankAccountNo && b.bankIfsc ? '&nbsp;&nbsp;&nbsp;' : ''}${b.bankIfsc ? `Bank IFSC: ${esc(b.bankIfsc)}` : ''}</div>`
      : '';
  const terms = b.terms ? `<div style="margin-top:2mm;"><b>Terms and Conditions</b></div><div>${multiline(b.terms)}</div>` : '';
  return `<table class="foot small"><tr>
      <td style="width:55%">${bankBlock}${terms}</td>
      <td class="c">${esc(b.declaration)}<div class="sign"></div><div style="text-align:right;"><b>For ${esc(b.name)}</b></div><div style="text-align:right;margin-top:8mm;">Authorized Signatory</div></td>
    </tr><tr>
      <td style="height:24mm;">Common Seal</td>
      <td>Buyer's Signature</td>
    </tr></table>`;
}

// ------------------------------------------------------------------------------------------------ layout planning
// The page is laid out deliberately instead of left to chance: column widths are sized to the actual figures (so a large amount can never spill into the next
// column), and a bill that is too long for one sheet is split across sheets, with the totals and the signature block together at the bottom of the LAST sheet.
const PAGE_W_MM = 196; // A4 (210 mm) less the 7 mm margins
const SHEET_MM = 281; // the printable height (283 mm), less a little slack so a sheet never spills onto a blank page

/** Width of a text in millimetres for Arial at a given size. A close estimate (with a small safety margin), used to size columns and to decide where a long bill breaks. */
function textMm(text: string, pt: number, bold = false): number {
  let em = 0;
  for (const ch of text) {
    if (ch >= '0' && ch <= '9') em += 0.556;
    else if (ch === '.' || ch === ',' || ch === ':' || ch === ';' || ch === ' ' || ch === '/') em += 0.278;
    else if (ch === '-' || ch === '(' || ch === ')') em += 0.333;
    else if (ch === 'i' || ch === 'l' || ch === 'I' || ch === '|' || ch === "'") em += 0.25;
    else if (ch === 'M' || ch === 'W' || ch === 'm' || ch === 'w') em += 0.85;
    else if (ch >= 'A' && ch <= 'Z') em += 0.7;
    else if (ch >= 'a' && ch <= 'z') em += 0.54;
    else em += 0.6;
  }
  return em * pt * 0.3528 * (bold ? 1.1 : 1) * 1.06;
}

type Line = SaleBillDto['lines'][number];

interface TablePlan {
  inter: boolean;
  widths: number[]; // mm per column, description first; they add up to the page width
  dense: boolean;
  pt: number; // table font size
  descMm: number;
  cells: (l: Line) => string[];
  totals: string[]; // the "Total" row, one text per column (empty where nothing is shown)
}

function planTable(bill: SaleBillDto): TablePlan {
  const inter = bill.taxType === 'INTER';
  const sum = (f: (l: Line) => number): number => bill.lines.reduce((a, l) => a + f(l), 0);
  const cells = (l: Line): string[] =>
    inter
      ? [l.description, l.hsn ?? '', formatQty(l.qtyMilli), l.uomLabel, money(l.ratePaise), money(l.taxablePaise + l.discountPaise), money(l.discountPaise), money(l.taxablePaise), bpToPercent(l.gstRateBp), money(l.igstPaise), money(l.totalPaise)]
      : [l.description, l.hsn ?? '', formatQty(l.qtyMilli), l.uomLabel, money(l.ratePaise), money(l.taxablePaise + l.discountPaise), money(l.discountPaise), money(l.taxablePaise), bpToPercent(l.gstRateBp / 2), money(l.cgstPaise), bpToPercent(l.gstRateBp / 2), money(l.sgstPaise), money(l.totalPaise)];
  const totals = inter
    ? ['Total', '', '', '', '', money(sum((l) => l.taxablePaise + l.discountPaise)), money(sum((l) => l.discountPaise)), money(sum((l) => l.taxablePaise)), '', money(sum((l) => l.igstPaise)), money(sum((l) => l.totalPaise))]
    : ['Total', '', '', '', '', money(sum((l) => l.taxablePaise + l.discountPaise)), money(sum((l) => l.discountPaise)), money(sum((l) => l.taxablePaise)), '', money(sum((l) => l.cgstPaise)), '', money(sum((l) => l.sgstPaise)), money(sum((l) => l.totalPaise))];
  // the longest word in each column heading (headings wrap, but a single word cannot)
  const headWords = inter
    ? ['Product', 'Code', 'Qty', 'UOM', 'Rate', 'Amount', 'Discount', 'Taxable', 'Rate', 'Amt', 'Total']
    : ['Product', 'Code', 'Qty', 'UOM', 'Rate', 'Amount', 'Discount', 'Taxable', 'Rate', 'Amt', 'Rate', 'Amt', 'Total'];

  for (const pt of [7.6, 6.8]) {
    const headPt = pt - 0.6;
    const widths = headWords.map((w, c) => {
      if (c === 0) return 0; // the description takes what the others leave
      let need = textMm(w, headPt, true) + 1.8;
      for (const l of bill.lines) need = Math.max(need, textMm(cells(l)[c] ?? '', pt) + 2.6);
      if (c < totals.length && c > 0) need = Math.max(need, c >= 5 ? textMm(totals[c] ?? '', pt, true) + 2.6 : 0);
      return Math.ceil(need * 2) / 2;
    });
    const used = widths.reduce((a, b) => a + b, 0);
    const descMm = PAGE_W_MM - used;
    if (descMm >= 34 || pt === 6.8) {
      widths[0] = Math.max(descMm, 12);
      return { inter, widths, dense: pt === 6.8, pt, descMm: widths[0] ?? descMm, cells, totals };
    }
  }
  throw new Error('unreachable');
}

/** How many millimetres a bill line takes: its text lines (the description may wrap) plus padding. */
function rowMm(l: Line, plan: TablePlan): number {
  const textLines = Math.max(1, Math.ceil((textMm(l.description, plan.pt) * 1.1) / Math.max(plan.descMm - 2.4, 8)));
  return 2.7 + textLines * plan.pt * 1.17 * 0.3528;
}

// Heights of the blocks around the item rows, in mm. Measured in the print engine (Electron's Chromium) on sample bills, then rounded up a little.
const CONT_HEADER_MM = 9; // measured 7.7
const TABLE_HEAD_MM = 11; // measured 9.8
const TOTAL_ROW_MM = 6.5; // measured 5.6
const NEXT_NOTE_MM = 5.5; // measured 4.1
const SAFETY_MM = 5;
const MIN_ROWS_ON_LAST_SHEET = 3; // so the totals page is never just a lonely row

function summaryMm(bill: SaleBillDto): number {
  return 37 + (bill.totals.deliveryPaise > 0 ? 3 : 0); // measured 36.3
}
function footerMm(b: InvoiceBusiness): number {
  const termsLines = b.terms ? b.terms.split(/\r?\n/).reduce((n, line) => n + Math.max(1, Math.ceil(textMm(line, 7.4) / 104)), 0) : 0;
  const left = 4 + (b.bankName || b.bankAccountNo || b.bankIfsc ? 3 * 3.2 : 0) + (b.terms ? 6 + termsLines * 3.1 : 0);
  return Math.max(left, 41) + 25; // measured 65.2 with a short bank block and two lines of terms
}
/** Height of everything above the item table on the first sheet: business header, title, and the bill-to / invoice details block. */
function firstHeaderMm(input: InvoiceRenderInput): number {
  const { bill, business: b } = input;
  const addrLines = b.address ? b.address.split(/\r?\n/).reduce((n, line) => n + Math.max(1, Math.ceil(textMm(line, 8) / 150)), 0) : 0;
  let head = 11.2 + 3.7 * (addrLines + 1); // name, address, contact line (measured 18.6 with one address line)
  if (b.logoDataUri) head = Math.max(head, 23);
  const c = bill.customer;
  const nameLines = Math.max(1, Math.ceil(textMm(c.name, 9, true) / 98));
  const addrBill = c.address ? c.address.split(/\r?\n/).reduce((n, line) => n + Math.max(1, Math.ceil(textMm(line, 8) / 98)), 0) : 0;
  const billTo = 7 + nameLines * 3.9 + addrBill * 3.4 + 3.4;
  const meta = Math.max(input.creditNote ? 33 : 45, billTo); // the invoice details column is 8 rows (measured 44.3)
  return head + 7.5 + meta + 1.5;
}

/** Splits the bill lines over sheets. The last sheet carries the total row, the summary and the footer, so it needs room for them. */
function paginate(rows: number[], plan: { headerMm: (page: number) => number; lastExtraMm: number }): number[][] {
  const pages: number[][] = [];
  const n = rows.length;
  let i = 0;
  for (;;) {
    const header = plan.headerMm(pages.length);
    const lastCap = SHEET_MM - header - TABLE_HEAD_MM - plan.lastExtraMm - SAFETY_MM;
    const rest = rows.slice(i).reduce((a, b) => a + b, 0);
    if (rest <= lastCap || n - i <= 1) {
      pages.push(Array.from({ length: n - i }, (_, k) => i + k));
      return pages;
    }
    const cap = SHEET_MM - header - TABLE_HEAD_MM - NEXT_NOTE_MM - SAFETY_MM;
    const keep = Math.max(1, Math.min(MIN_ROWS_ON_LAST_SHEET, n - i - 1));
    let take = 0;
    let used = 0;
    while (i + take < n - keep && used + (rows[i + take] ?? 0) <= cap) {
      used += rows[i + take] ?? 0;
      take++;
    }
    if (take === 0) take = 1;
    pages.push(Array.from({ length: take }, (_, k) => i + k));
    i += take;
  }
}

function itemTable(bill: SaleBillDto, plan: TablePlan, lineIdx: number[], withTotals: boolean): string {
  const { inter } = plan;
  const head = inter
    ? `<tr><th rowspan="2">Product Description</th><th rowspan="2">HSN Code</th><th rowspan="2">Qty</th><th rowspan="2">UOM</th><th rowspan="2">Rate<br>Rs.</th><th rowspan="2">Amount<br>Rs.</th><th rowspan="2">Discount<br>Rs.</th><th rowspan="2">Taxable<br>Value Rs.</th><th colspan="2">IGST</th><th rowspan="2">Total<br>Rs.</th></tr>
       <tr><th>Rate %</th><th>Amt (Rs.)</th></tr>`
    : `<tr><th rowspan="2">Product Description</th><th rowspan="2">HSN Code</th><th rowspan="2">Qty</th><th rowspan="2">UOM</th><th rowspan="2">Rate<br>Rs.</th><th rowspan="2">Amount<br>Rs.</th><th rowspan="2">Discount<br>Rs.</th><th rowspan="2">Taxable<br>Value Rs.</th><th colspan="2">CGST</th><th colspan="2">SGST</th><th rowspan="2">Total<br>Rs.</th></tr>
       <tr><th>Rate %</th><th>Amt (Rs.)</th><th>Rate %</th><th>Amt (Rs.)</th></tr>`;
  const rows = lineIdx
    .map((i) => {
      const l = bill.lines[i];
      if (!l) return '';
      const c = plan.cells(l);
      const cell = (k: number): string => esc(c[k] ?? '');
      const tax = inter
        ? `<td class="c">${cell(8)}</td><td class="r">${cell(9)}</td>`
        : `<td class="c">${cell(8)}</td><td class="r">${cell(9)}</td><td class="c">${cell(10)}</td><td class="r">${cell(11)}</td>`;
      const last = c.length - 1;
      return `<tr><td class="desc">${cell(0)}</td><td class="c">${cell(1)}</td><td class="c">${cell(2)}</td><td class="c">${cell(3)}</td>
        <td class="r">${cell(4)}</td><td class="r">${cell(5)}</td><td class="r">${cell(6)}</td><td class="r">${cell(7)}</td>${tax}<td class="r">${cell(last)}</td></tr>`;
    })
    .join('');
  const t = plan.totals;
  const tcell = (k: number): string => esc(t[k] ?? '');
  const totalTax = inter ? `<td></td><td class="r">${tcell(9)}</td>` : `<td></td><td class="r">${tcell(9)}</td><td></td><td class="r">${tcell(11)}</td>`;
  const totalRow = withTotals
    ? `<tr class="total-row"><td colspan="5" class="r">Total</td><td class="r">${tcell(5)}</td><td class="r">${tcell(6)}</td><td class="r">${tcell(7)}</td>${totalTax}<td class="r">${tcell(t.length - 1)}</td></tr>`
    : '';
  const cols = plan.widths.map((w) => `<col style="width:${w.toFixed(1)}mm">`).join('');
  return `<table class="items${plan.dense ? ' dense' : ''}"><colgroup>${cols}</colgroup><thead>${head}</thead><tbody>${rows}${totalRow}</tbody></table>`;
}

function metaBlock(input: InvoiceRenderInput): string {
  const { bill } = input;
  const c = bill.customer;
  const kv = (k: string, v: string): string => `<tr><td class="k">${k}</td><td class="v">${v}</td></tr>`;
  return `<table class="meta"><tr>
      <td class="billto" style="width:52%"><div class="t">Bill To</div><div class="n">${esc(c.name)}</div>${c.address ? `<div>${multiline(c.address)}</div>` : ''}<div>GSTIN: ${esc(c.gstinDisplay)}</div></td>
      <td style="padding:0;"><table style="border:0;">
        ${input.creditNote
          ? `${kv('Credit Note No :', esc(bill.billNo ?? ''))}${kv('Credit Note Date :', displayDate(bill.invoiceDate))}
        ${kv('Against Invoice :', esc(input.creditNote.against))}${kv('Invoice Date :', displayDate(input.creditNote.againstDate))}
        ${kv('Reason :', esc(input.creditNote.reason))}${kv('Place of Supply :', esc(bill.placeOfSupply ?? ''))}`
          : `${kv('Invoice No :', esc(bill.billNo ?? 'DRAFT'))}${kv('Invoice Date :', displayDate(bill.invoiceDate))}
        ${kv('Order No :', esc(bill.orderNo ?? ''))}${kv('Order Date :', displayDate(bill.orderDate))}
        ${kv('Transport Mode :', esc(bill.transportMode ?? ''))}${kv('Vehicle No :', esc(bill.vehicleNo ?? ''))}
        ${kv('Date of Supply :', displayDate(bill.supplyDate))}${kv('Place of Supply :', esc(bill.placeOfSupply ?? ''))}`}
      </table></td></tr></table>`;
}

function onePage(input: InvoiceRenderInput, copyLabel: string | null): string {
  const { bill, business: b } = input;
  const draft = bill.status === 'DRAFT';
  const watermark = draft ? 'DRAFT - NOT A TAX INVOICE' : bill.status === 'CANCELLED' ? 'CANCELLED' : '';
  const wm = watermark ? `<div class="wm">${esc(watermark)}</div>` : '';

  const plan = planTable(bill);
  const heights = bill.lines.map((l) => rowMm(l, plan));
  const headerFirst = firstHeaderMm(input);
  const pages = paginate(heights, {
    headerMm: (page) => (page === 0 ? headerFirst : CONT_HEADER_MM),
    lastExtraMm: TOTAL_ROW_MM + summaryMm(bill) + footerMm(b),
  });
  const pageOf = (n: number): string => (pages.length > 1 ? `<td class="pg">Page ${String(n + 1)} of ${String(pages.length)}</td>` : '');
  const label = copyLabel ? `<td class="copy-label">${esc(copyLabel)}</td>` : '';

  return `<section class="copy">${pages
    .map((idx, n) => {
      const last = n === pages.length - 1;
      const top =
        n === 0
          ? `${businessHeader(b, copyLabel)}<table class="title"><tr><td>${esc(b.title)}</td>${pageOf(n)}</tr></table>${metaBlock(input)}`
          : `<table class="head"><tr><td class="left">${esc(b.name)} &nbsp;|&nbsp; ${esc(b.title)} ${esc(bill.billNo ?? 'DRAFT')} (continued)</td>${label}${pageOf(n)}</tr></table>`;
      const bottom = last ? `${summary(bill)}<div class="fill"></div>${footer(b)}` : `<div class="fill"></div><div class="next-note">Continued on the next page&hellip;</div>`;
      return `<div class="sheet">${wm}${top}${itemTable(bill, plan, idx, last)}${bottom}</div>`;
    })
    .join('\n')}</section>`;
}

export function renderInvoiceHtml(input: InvoiceRenderInput): string {
  const labels: (string | null)[] = input.copyLabels.length ? input.copyLabels : [null];
  const title = `${input.business.title} ${input.bill.billNo ?? 'DRAFT'}`;
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<title>${esc(title)}</title><style>${CSS}</style></head>
<body>${labels.map((l) => onePage(input, l)).join('\n')}</body></html>`;
}
