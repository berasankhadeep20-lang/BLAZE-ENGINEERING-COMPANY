/**
 * Credit notes: the tax document for goods a customer sends back. See docs/adr/0012-credit-notes.md for the reasoning.
 *
 *  - issued against ONE confirmed bill, for whole or partial quantities; never edited, only cancelled (with a reason)
 *  - the credited value of a line is the original taxable value in proportion to the quantity returned; returning the whole remaining
 *    quantity credits exactly what is left, so several returns can never add up to more or less than the invoice
 *  - one transaction: number, stock back in (resaleable lines only), cash refund (if any), customer's account credited
 */
import { financialYear, seriesPrefix } from '../../domain/billNumber';
import { computeBill, type TaxType } from '../../domain/gst';
import { mulDivRound } from '../../domain/money';
import { amountInWords } from '../../domain/words';
import { localDateString, systemClock, type Clock } from '../../shared/clock';
import { AppError } from '../../shared/errors';
import { Problems } from '../../shared/validation';
import type { Db } from '../../infrastructure/db/connection';
import { recordAudit } from '../../infrastructure/db/audit';
import { postCustomerLedger, postStockMovement } from '../../infrastructure/db/ledgers';
import { allocateNumber } from '../../infrastructure/db/numberSeries';
import { UnitOfWork } from '../../infrastructure/db/unitOfWork';
import type { AuthService } from '../auth/authService';
import { isoDate, priced } from '../common';
import { readSettings, type AppSettings } from '../settings/settingsService';
import { OUTSTANDING_SQL } from './paymentOps';

export interface CreditNoteLineInput {
  lineNo: number; // the line number on the original bill
  qtyMilli: number;
  restock?: boolean; // default true: the goods go back on the shelf. false = damaged / unsaleable: stock is not increased
}

export interface CreditNoteInput {
  billId: number;
  noteDate?: string; // local date; default today
  reason: string;
  lines: CreditNoteLineInput[];
  refundPaise?: number; // cash handed back to the customer now
  refundMethod?: string;
}

export interface ReturnableLine {
  lineNo: number;
  itemId: number;
  description: string;
  uomLabel: string;
  soldMilli: number;
  returnedMilli: number;
  returnableMilli: number;
  taxablePaise: number; // of the whole original line
  gstRateBp: number;
}

export interface Returnable {
  bill: { id: number; billNo: string; invoiceDate: string; customerId: number; customerName: string; taxType: TaxType; totalPaise: number; outstandingPaise: number };
  lines: ReturnableLine[];
  customerBalancePaise: number;
  advanceAllowed: boolean;
}

export interface CreditNoteTotals {
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalTaxPaise: number;
  roundOffPaise: number;
  totalPaise: number;
  amountInWords: string;
}

export interface CreditNoteLineDto {
  lineNo: number;
  originalLineNo: number;
  itemId: number;
  description: string;
  hsn: string | null;
  qtyMilli: number;
  uomLabel: string;
  ratePaise: number; // effective rate per unit (taxable value / quantity)
  taxablePaise: number;
  gstRateBp: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalPaise: number;
  restock: boolean;
}

export interface CreditNotePreview {
  taxType: TaxType;
  lines: CreditNoteLineDto[];
  totals: CreditNoteTotals;
  customerBalancePaise: number;
  advanceAllowed: boolean;
  minRefundPaise: number; // the cash that MUST be refunded (the customer cannot be left with a credit)
  maxRefundPaise: number;
  billOutstandingBeforePaise: number;
  billOutstandingAfterPaise: number;
}

export interface CreditNoteDto {
  id: number;
  noteNo: string;
  fy: string;
  status: 'ISSUED' | 'CANCELLED';
  noteDate: string;
  reason: string;
  bill: { id: number; billNo: string; invoiceDate: string };
  customer: { id: number; name: string; address: string | null; gstin: string | null; gstinDisplay: string; state: string | null };
  placeOfSupply: string | null;
  taxType: TaxType;
  lines: CreditNoteLineDto[];
  totals: CreditNoteTotals;
  refundPaise: number;
  refundMethod: string | null;
  cancelReason: string | null;
}

export interface CreditNoteListFilters {
  customerId?: number;
  billId?: number;
  status?: 'ISSUED' | 'CANCELLED';
  fromDate?: string;
  toDate?: string;
  search?: string;
  limit?: number;
  offset?: number;
}

export interface CreditNoteListRow {
  id: number;
  noteNo: string;
  noteDate: string;
  billNo: string;
  customerId: number;
  customerName: string;
  totalPaise: number;
  refundPaise: number;
  status: 'ISSUED' | 'CANCELLED';
}

interface BillRow {
  id: number; bill_no: string; status: string; invoice_date: string; customer_id: number; tax_type: TaxType; total_paise: number;
  cust_name: string; cust_address: string | null; cust_gstin: string | null; cust_state: string | null; place_of_supply: string | null;
}
interface OrigLine {
  id: number; line_no: number; item_id: number; description: string; hsn: string | null; qty_milli: number; uom_label: string; taxable_paise: number; gst_rate_bp: number;
  returned_qty: number; returned_taxable: number;
}

interface Plan {
  bill: BillRow;
  noteDate: string;
  reason: string;
  lines: (CreditNoteLineDto & { saleLineId: number })[];
  totals: CreditNoteTotals;
  taxType: TaxType;
  preview: CreditNotePreview;
  refundPaise: number;
  refundMethod: string | null;
}

export class CreditNoteService {
  private readonly uow: UnitOfWork;

  constructor(
    private readonly db: Db,
    private readonly auth: AuthService,
    private readonly clock: Clock = systemClock,
  ) {
    this.uow = new UnitOfWork(db, clock);
  }

  // ------------------------------------------------------------------ what can be returned
  returnable(token: string, billId: number): Returnable {
    this.auth.authorizeAny(token, ['creditnote.issue', 'sale.create', 'customer.view', 'report.view']);
    const bill = this.loadBill(this.db, billId);
    const lines = this.originalLines(this.db, billId);
    const cust = this.db.prepare('SELECT balance_paise, advance_allowed FROM customer WHERE id = ?').get(bill.customer_id) as { balance_paise: number; advance_allowed: number };
    return {
      bill: {
        id: bill.id, billNo: bill.bill_no, invoiceDate: bill.invoice_date, customerId: bill.customer_id, customerName: bill.cust_name, taxType: bill.tax_type, totalPaise: bill.total_paise,
        outstandingPaise: this.outstanding(this.db, billId),
      },
      lines: lines.map((l) => ({
        lineNo: l.line_no, itemId: l.item_id, description: l.description, uomLabel: l.uom_label, soldMilli: l.qty_milli, returnedMilli: l.returned_qty,
        returnableMilli: l.qty_milli - l.returned_qty, taxablePaise: l.taxable_paise, gstRateBp: l.gst_rate_bp,
      })),
      customerBalancePaise: cust.balance_paise,
      advanceAllowed: cust.advance_allowed === 1,
    };
  }

  /** Works out everything a credit note would contain, without saving anything. */
  preview(token: string, input: CreditNoteInput): CreditNotePreview {
    this.auth.authorize(token, 'creditnote.issue');
    return this.plan(this.db, input, readSettings(this.db)).preview;
  }

  // ------------------------------------------------------------------ issue
  issue(token: string, input: CreditNoteInput): CreditNoteDto {
    const user = this.auth.authorize(token, 'creditnote.issue');
    return this.uow.run(this.auth.actorFor(user), (ctx) => {
      const settings = readSettings(ctx.db);
      const plan = this.plan(ctx.db, input, settings);
      const pv = plan.preview;
      if (plan.refundPaise < pv.minRefundPaise) {
        throw new AppError(
          'VALIDATION',
          `this customer has already paid for these goods, so the money must be given back: refund at least Rs. ${(pv.minRefundPaise / 100).toFixed(2)} (or ask the owner to allow an advance for this customer)`,
          { minRefundPaise: pv.minRefundPaise },
        );
      }

      const fy = financialYear(plan.noteDate);
      const { number: noteNo } = allocateNumber(ctx, 'CREDIT_NOTE', fy, seriesPrefix(settings.creditNotePrefix, fy), settings.invoiceNumberWidth);
      const t = plan.totals;
      const noteId = Number(
        ctx.db
          .prepare(
            `INSERT INTO credit_note (note_no, fy, sale_bill_id, customer_id, note_date, reason, tax_type, taxable_paise, cgst_paise, sgst_paise, igst_paise, round_off_paise,
                                      total_paise, refund_paise, refund_method, status, created_by, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ISSUED', ?, ?)`,
          )
          .run(noteNo, fy, plan.bill.id, plan.bill.customer_id, plan.noteDate, plan.reason, plan.taxType, t.taxablePaise, t.cgstPaise, t.sgstPaise, t.igstPaise, t.roundOffPaise, t.totalPaise,
            plan.refundPaise, plan.refundPaise > 0 ? plan.refundMethod : null, user.id, ctx.now).lastInsertRowid,
      );

      const insLine = ctx.db.prepare(
        `INSERT INTO credit_note_line (credit_note_id, line_no, sale_line_id, item_id, description, hsn, qty_milli, uom_label, taxable_paise, gst_rate_bp, cgst_paise, sgst_paise, igst_paise, total_paise, restock)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const l of plan.lines) {
        insLine.run(noteId, l.lineNo, l.saleLineId, l.itemId, l.description, l.hsn, l.qtyMilli, l.uomLabel, l.taxablePaise, l.gstRateBp, l.cgstPaise, l.sgstPaise, l.igstPaise, l.totalPaise, l.restock ? 1 : 0);
        if (l.restock) {
          postStockMovement(ctx, { itemId: l.itemId, qtyDeltaMilli: l.qtyMilli, reason: 'RETURN', refType: 'credit_note', refId: noteId, refNo: noteNo, note: `returned against ${plan.bill.bill_no}: ${plan.reason}` });
        }
      }

      // The customer's balance can never go below zero at any moment (their record forbids it unless advances are allowed), so any cash refund is posted first.
      if (plan.refundPaise > 0) {
        postCustomerLedger(ctx, { partyId: plan.bill.customer_id, entryType: 'REFUND', amountPaise: plan.refundPaise, refType: 'credit_note', refId: noteId, refNo: noteNo, note: `refund (${plan.refundMethod ?? ''}) for goods returned against ${plan.bill.bill_no}` });
      }
      postCustomerLedger(ctx, { partyId: plan.bill.customer_id, entryType: 'CREDIT_NOTE', amountPaise: -t.totalPaise, refType: 'credit_note', refId: noteId, refNo: noteNo, note: `goods returned against ${plan.bill.bill_no}: ${plan.reason}` });

      recordAudit(ctx, {
        action: 'CREDIT_NOTE_ISSUE', entityType: 'credit_note', entityId: noteId, reason: plan.reason,
        detail: { noteNo, billNo: plan.bill.bill_no, totalPaise: t.totalPaise, refundPaise: plan.refundPaise, lines: plan.lines.map((l) => ({ item: l.description, qtyMilli: l.qtyMilli, restock: l.restock })) },
      });
      return this.load(ctx.db, noteId);
    });
  }

  // ------------------------------------------------------------------ cancel
  cancel(token: string, noteId: number, reason: string): CreditNoteDto {
    const user = this.auth.authorize(token, 'bill.cancel');
    const why = reason.trim();
    const p = new Problems();
    p.require(why.length >= 3, 'please give a reason (at least 3 characters)');
    p.require(why.length <= 500, 'the reason is too long (500 characters at most)');
    p.throwIfAny();

    return this.uow.run(this.auth.actorFor(user), (ctx) => {
      const n = ctx.db.prepare('SELECT id, note_no, status, customer_id, total_paise, refund_paise FROM credit_note WHERE id = ?').get(noteId) as
        | { id: number; note_no: string; status: string; customer_id: number; total_paise: number; refund_paise: number }
        | undefined;
      if (!n) throw new AppError('NOT_FOUND', 'credit note not found');
      if (n.status !== 'ISSUED') throw new AppError('CONFLICT', 'this credit note is already cancelled');

      const lines = ctx.db.prepare('SELECT item_id, qty_milli, description FROM credit_note_line WHERE credit_note_id = ? AND restock = 1 ORDER BY line_no').all(noteId) as { item_id: number; qty_milli: number; description: string }[];
      for (const l of lines) {
        try {
          postStockMovement(ctx, { itemId: l.item_id, qtyDeltaMilli: -l.qty_milli, reason: 'RETURN', refType: 'credit_note', refId: noteId, refNo: n.note_no, note: `credit note cancelled: ${why}` });
        } catch (e) {
          if (e instanceof AppError && e.code === 'INSUFFICIENT_STOCK') {
            throw new AppError('CONFLICT', `${l.description} has been sold since it was returned, so this credit note can no longer be cancelled; correct the stock instead`, e.details);
          }
          throw e;
        }
      }
      // If cash was refunded, the customer simply owes it again until they pay it back: that is what the account will show.
      postCustomerLedger(ctx, { partyId: n.customer_id, entryType: 'CREDIT_NOTE_CANCEL', amountPaise: n.total_paise, refType: 'credit_note', refId: noteId, refNo: n.note_no, note: why });
      ctx.db.prepare("UPDATE credit_note SET status = 'CANCELLED', cancel_reason = ?, cancelled_by = ?, cancelled_at = ? WHERE id = ?").run(why, user.id, ctx.now, noteId);
      recordAudit(ctx, { action: 'CREDIT_NOTE_CANCEL', entityType: 'credit_note', entityId: noteId, reason: why, detail: { noteNo: n.note_no, totalPaise: n.total_paise, refundPaise: n.refund_paise } });
      return this.load(ctx.db, noteId);
    });
  }

  // ------------------------------------------------------------------ reading
  get(token: string, noteId: number): CreditNoteDto {
    this.auth.authorizeAny(token, ['creditnote.issue', 'sale.create', 'customer.view', 'report.view']);
    return this.load(this.db, noteId);
  }

  list(token: string, f: CreditNoteListFilters = {}): { rows: CreditNoteListRow[]; total: number; totalCreditedPaise: number } {
    this.auth.authorizeAny(token, ['creditnote.issue', 'sale.create', 'customer.view', 'report.view']);
    for (const d of [f.fromDate, f.toDate]) if (d && !isoDate(d)) throw new AppError('VALIDATION', 'dates must be valid (yyyy-mm-dd)');
    if (f.fromDate && f.toDate && f.fromDate > f.toDate) throw new AppError('VALIDATION', 'the start date is after the end date');
    const where: string[] = [];
    const params: (string | number)[] = [];
    if (f.customerId !== undefined) { where.push('n.customer_id = ?'); params.push(f.customerId); }
    if (f.billId !== undefined) { where.push('n.sale_bill_id = ?'); params.push(f.billId); }
    if (f.status) { where.push('n.status = ?'); params.push(f.status); }
    if (f.fromDate) { where.push('n.note_date >= ?'); params.push(f.fromDate); }
    if (f.toDate) { where.push('n.note_date <= ?'); params.push(f.toDate); }
    if (f.search?.trim()) {
      const like = `%${f.search.trim().replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
      where.push("(n.note_no LIKE ? ESCAPE '\\' OR b.bill_no LIKE ? ESCAPE '\\' OR b.cust_name LIKE ? ESCAPE '\\')");
      params.push(like, like, like);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const base = `FROM credit_note n JOIN sale_bill b ON b.id = n.sale_bill_id ${whereSql}`;
    const sums = this.db.prepare(`SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN n.status = 'ISSUED' THEN n.total_paise ELSE 0 END), 0) AS credited ${base}`).get(...params) as { total: number; credited: number };
    const limit = Math.min(Math.max(f.limit ?? 100, 1), 500);
    const rows = this.db
      .prepare(`SELECT n.id, n.note_no, n.note_date, b.bill_no, n.customer_id, b.cust_name, n.total_paise, n.refund_paise, n.status ${base} ORDER BY n.note_date DESC, n.id DESC LIMIT ? OFFSET ?`)
      .all(...params, limit, Math.max(f.offset ?? 0, 0)) as { id: number; note_no: string; note_date: string; bill_no: string; customer_id: number; cust_name: string; total_paise: number; refund_paise: number; status: 'ISSUED' | 'CANCELLED' }[];
    return {
      rows: rows.map((r) => ({ id: r.id, noteNo: r.note_no, noteDate: r.note_date, billNo: r.bill_no, customerId: r.customer_id, customerName: r.cust_name, totalPaise: r.total_paise, refundPaise: r.refund_paise, status: r.status })),
      total: sums.total,
      totalCreditedPaise: sums.credited,
    };
  }

  // ------------------------------------------------------------------ internals
  private loadBill(db: Db, billId: number): BillRow {
    const b = db
      .prepare('SELECT id, bill_no, status, invoice_date, customer_id, tax_type, total_paise, cust_name, cust_address, cust_gstin, cust_state, place_of_supply FROM sale_bill WHERE id = ?')
      .get(billId) as BillRow | undefined;
    if (!b) throw new AppError('NOT_FOUND', 'bill not found');
    if (b.status !== 'CONFIRMED') throw new AppError('CONFLICT', b.status === 'DRAFT' ? 'a draft bill has not been issued, so there is nothing to credit' : 'this bill is cancelled, so there is nothing to credit');
    return b;
  }

  private outstanding(db: Db, billId: number): number {
    return (db.prepare(`SELECT ${OUTSTANDING_SQL} AS o FROM sale_bill b WHERE b.id = ?`).get(billId) as { o: number }).o;
  }

  private originalLines(db: Db, billId: number): OrigLine[] {
    return db
      .prepare(
        `SELECT l.id, l.line_no, l.item_id, l.description, l.hsn, l.qty_milli, l.uom_label, l.taxable_paise, l.gst_rate_bp,
                COALESCE((SELECT SUM(x.qty_milli) FROM credit_note_line x JOIN credit_note n ON n.id = x.credit_note_id WHERE x.sale_line_id = l.id AND n.status = 'ISSUED'), 0) AS returned_qty,
                COALESCE((SELECT SUM(x.taxable_paise) FROM credit_note_line x JOIN credit_note n ON n.id = x.credit_note_id WHERE x.sale_line_id = l.id AND n.status = 'ISSUED'), 0) AS returned_taxable
         FROM sale_bill_line l WHERE l.bill_id = ? ORDER BY l.line_no`,
      )
      .all(billId) as OrigLine[];
  }

  private plan(db: Db, input: CreditNoteInput, settings: AppSettings): Plan {
    const bill = this.loadBill(db, input.billId);
    const today = localDateString(this.clock.now());
    const noteDate = input.noteDate ?? today;
    const reason = (input.reason ?? '').trim();
    const p = new Problems();
    p.require(isoDate(noteDate), 'the credit note date must be a valid date (yyyy-mm-dd)');
    if (isoDate(noteDate)) {
      p.require(noteDate <= today, 'the credit note date cannot be in the future');
      p.require(noteDate >= bill.invoice_date, 'the credit note cannot be dated before the invoice it refers to');
    }
    p.require(reason.length >= 3, 'please give the reason for the return (at least 3 characters)');
    p.require(reason.length <= 200, 'the reason is too long (200 characters at most)');
    p.require(Array.isArray(input.lines) && input.lines.length > 0, 'choose at least one line to return');
    p.throwIfAny();

    const orig = new Map(this.originalLines(db, bill.id).map((l) => [l.line_no, l]));
    const chosen: { o: OrigLine; qty: number; restock: boolean; taxable: number }[] = [];
    const seen = new Set<number>();
    for (const il of input.lines) {
      const o = orig.get(il.lineNo);
      p.require(!!o, `the bill has no line ${String(il.lineNo)}`);
      p.require(!seen.has(il.lineNo), `line ${String(il.lineNo)} is listed twice`);
      seen.add(il.lineNo);
      if (!o) continue;
      const remaining = o.qty_milli - o.returned_qty;
      p.require(Number.isSafeInteger(il.qtyMilli) && il.qtyMilli > 0, `type the quantity returned for ${o.description}`);
      p.require(il.qtyMilli <= remaining, `only ${(remaining / 1000).toString()} of ${o.description} can still be returned`);
      if (!(Number.isSafeInteger(il.qtyMilli) && il.qtyMilli > 0 && il.qtyMilli <= remaining)) continue;
      const remainingTaxable = o.taxable_paise - o.returned_taxable;
      const taxable = il.qtyMilli === remaining ? remainingTaxable : Math.min(remainingTaxable, mulDivRound(o.taxable_paise, il.qtyMilli, o.qty_milli));
      chosen.push({ o, qty: il.qtyMilli, restock: il.restock !== false, taxable });
    }
    p.throwIfAny();

    const calc = priced(() => computeBill({ lines: chosen.map((c) => ({ qtyMilli: 1000, ratePaise: c.taxable, gstRateBp: c.o.gst_rate_bp })), taxType: bill.tax_type, roundOff: settings.roundOff }));
    if (calc.totalPaise <= 0) throw new AppError('VALIDATION', 'these lines have nothing to credit (their value is zero)');
    const lines = chosen.map((c, i) => {
      const r = calc.lines[i];
      if (!r) throw new AppError('INVARIANT', 'credit note calculation mismatch');
      return {
        lineNo: i + 1, originalLineNo: c.o.line_no, saleLineId: c.o.id, itemId: c.o.item_id, description: c.o.description, hsn: c.o.hsn, qtyMilli: c.qty, uomLabel: c.o.uom_label,
        ratePaise: mulDivRound(c.taxable, 1000, c.qty), taxablePaise: r.taxablePaise, gstRateBp: c.o.gst_rate_bp, cgstPaise: r.cgstPaise, sgstPaise: r.sgstPaise, igstPaise: r.igstPaise,
        totalPaise: r.totalPaise, restock: c.restock,
      };
    });
    const totals: CreditNoteTotals = {
      taxablePaise: calc.taxableTotalPaise, cgstPaise: calc.cgstPaise, sgstPaise: calc.sgstPaise, igstPaise: calc.igstPaise, totalTaxPaise: calc.totalTaxPaise,
      roundOffPaise: calc.roundOffPaise, totalPaise: calc.totalPaise, amountInWords: amountInWords(calc.totalPaise),
    };

    const cust = db.prepare('SELECT balance_paise, advance_allowed FROM customer WHERE id = ?').get(bill.customer_id) as { balance_paise: number; advance_allowed: number };
    const advance = cust.advance_allowed === 1;
    const before = this.outstanding(db, bill.id);
    const refund = input.refundPaise ?? 0;
    const method = input.refundMethod?.trim() ?? null;
    const q = new Problems();
    q.require(Number.isSafeInteger(refund) && refund >= 0, 'the refund must be zero or a positive amount');
    q.require(refund <= totals.totalPaise, 'the refund cannot be more than the credit note total');
    if (refund > 0) q.require(!!method && settings.paymentMethods.includes(method), `choose how the refund was paid (${settings.paymentMethods.join(', ')})`);
    q.throwIfAny();

    const preview: CreditNotePreview = {
      taxType: bill.tax_type, lines, totals, customerBalancePaise: cust.balance_paise, advanceAllowed: advance,
      minRefundPaise: advance ? 0 : Math.max(0, totals.totalPaise - cust.balance_paise), maxRefundPaise: totals.totalPaise,
      billOutstandingBeforePaise: before, billOutstandingAfterPaise: Math.max(0, before - totals.totalPaise),
    };
    return { bill, noteDate, reason, lines, totals, taxType: bill.tax_type, preview, refundPaise: refund, refundMethod: method };
  }

  private load(db: Db, id: number): CreditNoteDto {
    const n = db
      .prepare(
        `SELECT n.*, b.bill_no AS bill_no, b.invoice_date AS bill_date, b.cust_name, b.cust_address, b.cust_gstin, b.cust_state, b.place_of_supply
         FROM credit_note n JOIN sale_bill b ON b.id = n.sale_bill_id WHERE n.id = ?`,
      )
      .get(id) as
      | (Record<string, string | number | null> & { id: number; note_no: string; fy: string; status: 'ISSUED' | 'CANCELLED'; note_date: string; reason: string; tax_type: TaxType; sale_bill_id: number; customer_id: number })
      | undefined;
    if (!n) throw new AppError('NOT_FOUND', 'credit note not found');
    const lines = db.prepare('SELECT * FROM credit_note_line WHERE credit_note_id = ? ORDER BY line_no').all(id) as {
      line_no: number; sale_line_id: number; item_id: number; description: string; hsn: string | null; qty_milli: number; uom_label: string; taxable_paise: number; gst_rate_bp: number;
      cgst_paise: number; sgst_paise: number; igst_paise: number; total_paise: number; restock: number;
    }[];
    const origNo = new Map((db.prepare('SELECT l.id, l.line_no FROM sale_bill_line l JOIN credit_note_line x ON x.sale_line_id = l.id WHERE x.credit_note_id = ?').all(id) as { id: number; line_no: number }[]).map((r) => [r.id, r.line_no]));
    const num = (k: string): number => Number(n[k]);
    const str = (k: string): string | null => (n[k] === null || n[k] === undefined ? null : String(n[k]));
    return {
      id: n.id, noteNo: n.note_no, fy: n.fy, status: n.status, noteDate: n.note_date, reason: n.reason,
      bill: { id: n.sale_bill_id, billNo: String(n.bill_no), invoiceDate: String(n.bill_date) },
      customer: { id: n.customer_id, name: String(n.cust_name), address: str('cust_address'), gstin: str('cust_gstin'), gstinDisplay: str('cust_gstin') ?? 'UN-REGD', state: str('cust_state') },
      placeOfSupply: str('place_of_supply'), taxType: n.tax_type,
      lines: lines.map((l) => ({
        lineNo: l.line_no, originalLineNo: origNo.get(l.sale_line_id) ?? 0, itemId: l.item_id, description: l.description, hsn: l.hsn, qtyMilli: l.qty_milli, uomLabel: l.uom_label,
        ratePaise: mulDivRound(l.taxable_paise, 1000, l.qty_milli), taxablePaise: l.taxable_paise, gstRateBp: l.gst_rate_bp, cgstPaise: l.cgst_paise, sgstPaise: l.sgst_paise,
        igstPaise: l.igst_paise, totalPaise: l.total_paise, restock: l.restock === 1,
      })),
      totals: {
        taxablePaise: num('taxable_paise'), cgstPaise: num('cgst_paise'), sgstPaise: num('sgst_paise'), igstPaise: num('igst_paise'),
        totalTaxPaise: num('cgst_paise') + num('sgst_paise') + num('igst_paise'), roundOffPaise: num('round_off_paise'), totalPaise: num('total_paise'), amountInWords: amountInWords(num('total_paise')),
      },
      refundPaise: num('refund_paise'), refundMethod: str('refund_method'), cancelReason: str('cancel_reason'),
    };
  }
}
