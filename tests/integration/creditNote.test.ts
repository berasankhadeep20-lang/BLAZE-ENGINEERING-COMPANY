import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setShopTimeZone } from '../../src/shared/clock';
import { AppError, type ErrorCode } from '../../src/shared/errors';
import { makeEmployee, sampleLines, shopHarness, type Shop } from '../helpers/shop';

beforeAll(() => {
  setShopTimeZone('Asia/Kolkata');
});
afterAll(() => {
  setShopTimeZone(undefined);
});

function codeOf(fn: () => unknown): ErrorCode | 'NO_ERROR' {
  try {
    fn();
    return 'NO_ERROR';
  } catch (e) {
    if (e instanceof AppError) return e.code;
    throw e;
  }
}

/** An issued bill with the given lines. */
function bill(h: Shop, lines: { itemId: number; qtyMilli: number; ratePaise?: number; discountPaise?: number }[], opts: { customerId?: number; date?: string } = {}) {
  const d = h.sales.saveDraft(h.ownerToken, { customerId: opts.customerId ?? h.ids.farm, invoiceDate: opts.date ?? '2026-11-01', lines });
  return h.sales.confirm(h.ownerToken, d.id, { acknowledgeBelowCost: true });
}
const qty = (h: Shop, itemId: number): number => h.items.get(h.ownerToken, itemId).qtyMilli;
const balance = (h: Shop, customerId = h.ids.farm): number => h.customers.get(h.ownerToken, customerId).balancePaise;
const books = (h: Shop): unknown[] => h.stock.checkIntegrity(h.ownerToken);

describe('the amounts on a credit note', () => {
  it('returning a whole bill credits exactly what the bill charged: same taxable value, same tax, same total', async () => {
    const h = await shopHarness();
    const b = bill(h, sampleLines(h.ids));
    const note = h.creditNotes.issue(h.ownerToken, { billId: b.id, reason: 'all returned', lines: b.lines.map((l) => ({ lineNo: l.lineNo, qtyMilli: l.qtyMilli })) });
    expect(note.totals).toMatchObject({ taxablePaise: b.totals.taxableTotalPaise, cgstPaise: b.totals.cgstPaise, sgstPaise: b.totals.sgstPaise, igstPaise: 0, roundOffPaise: b.totals.roundOffPaise, totalPaise: b.totals.totalPaise });
    expect(note.lines.map((l) => l.taxablePaise)).toEqual(b.lines.map((l) => l.taxablePaise));
    expect(note.noteNo).toBe('CN260001');
    expect(note.status).toBe('ISSUED');
    expect(books(h)).toEqual([]);
  });

  it('partial returns add up to exactly the invoice, even when the value does not divide evenly; the last one takes what is left', async () => {
    const h = await shopHarness();
    // 3 pieces at Rs. 5.00 less a Rs. 5.00 discount: taxable Rs. 10.00, which does not split into thirds
    const b = bill(h, [{ itemId: h.ids.buty, qtyMilli: 3000, ratePaise: 500, discountPaise: 500 }]);
    expect(b.lines[0]?.taxablePaise).toBe(1000);
    const one = (): number => h.creditNotes.issue(h.ownerToken, { billId: b.id, reason: 'one back', lines: [{ lineNo: 1, qtyMilli: 1000 }] }).totals.taxablePaise;
    expect([one(), one(), one()]).toEqual([333, 333, 334]);
    expect(codeOf(() => h.creditNotes.issue(h.ownerToken, { billId: b.id, reason: 'again', lines: [{ lineNo: 1, qtyMilli: 1000 }] }))).toBe('VALIDATION'); // nothing left to return
    expect(h.sales.get(h.ownerToken, b.id).creditedPaise).toBeGreaterThan(0);
    expect(books(h)).toEqual([]);
  });

  it('shows what is still returnable, line by line', async () => {
    const h = await shopHarness();
    const b = bill(h, sampleLines(h.ids));
    h.creditNotes.issue(h.ownerToken, { billId: b.id, reason: 'one can back', lines: [{ lineNo: 1, qtyMilli: 1000 }] });
    const r = h.creditNotes.returnable(h.ownerToken, b.id);
    expect(r.lines.map((l) => [l.lineNo, l.soldMilli, l.returnedMilli, l.returnableMilli])).toEqual([[1, 2000, 1000, 1000], [2, 2000, 0, 2000], [3, 2000, 0, 2000]]);
    expect(r.bill).toMatchObject({ billNo: b.billNo, customerName: 'TEST DAIRY FARM' });
  });

  it('uses IGST when the original bill did', async () => {
    const h = await shopHarness();
    const bihar = h.customers.create(h.ownerToken, { name: 'BIHAR DAIRY', state: 'Bihar' });
    const b = bill(h, [{ itemId: h.ids.can, qtyMilli: 1000 }], { customerId: bihar });
    const note = h.creditNotes.issue(h.ownerToken, { billId: b.id, reason: 'wrong size', lines: [{ lineNo: 1, qtyMilli: 1000 }] });
    expect(note.taxType).toBe('INTER');
    expect(note.totals).toMatchObject({ cgstPaise: 0, sgstPaise: 0, igstPaise: b.totals.igstPaise });
  });
});

describe('stock', () => {
  it('goods that go back on the shelf increase stock; damaged goods do not; the movement says why', async () => {
    const h = await shopHarness();
    const b = bill(h, sampleLines(h.ids));
    const canAfter = qty(h, h.ids.can);
    const butyAfter = qty(h, h.ids.buty);
    const note = h.creditNotes.issue(h.ownerToken, {
      billId: b.id, reason: 'customer returned', lines: [{ lineNo: 1, qtyMilli: 1000 }, { lineNo: 2, qtyMilli: 2000, restock: false }],
    });
    expect(qty(h, h.ids.can)).toBe(canAfter + 1000);
    expect(qty(h, h.ids.buty)).toBe(butyAfter); // broken: not put back
    const moves = h.db.prepare("SELECT reason, qty_delta_milli, ref_no FROM stock_movement WHERE ref_type = 'credit_note'").all();
    expect(moves).toEqual([{ reason: 'RETURN', qty_delta_milli: 1000, ref_no: note.noteNo }]);
    expect(note.lines.map((l) => l.restock)).toEqual([true, false]);
    expect(books(h)).toEqual([]);
  });

  it('cancelling a credit note takes the stock out again, unless that stock has been sold meanwhile', async () => {
    const h = await shopHarness();
    const b = bill(h, [{ itemId: h.ids.can, qtyMilli: 3000 }]);
    const before = qty(h, h.ids.can);
    const note = h.creditNotes.issue(h.ownerToken, { billId: b.id, reason: 'back', lines: [{ lineNo: 1, qtyMilli: 3000 }] });
    expect(qty(h, h.ids.can)).toBe(before + 3000);
    const cancelled = h.creditNotes.cancel(h.ownerToken, note.id, 'issued by mistake');
    expect(cancelled).toMatchObject({ status: 'CANCELLED', cancelReason: 'issued by mistake' });
    expect(qty(h, h.ids.can)).toBe(before);
    expect(h.creditNotes.returnable(h.ownerToken, b.id).lines[0]?.returnableMilli).toBe(3000); // returnable again
    expect(codeOf(() => h.creditNotes.cancel(h.ownerToken, note.id, 'twice'))).toBe('CONFLICT');

    // issue again, then sell every can so the returned ones are gone
    const again = h.creditNotes.issue(h.ownerToken, { billId: b.id, reason: 'back again', lines: [{ lineNo: 1, qtyMilli: 3000 }] });
    const stockNow = qty(h, h.ids.can);
    bill(h, [{ itemId: h.ids.can, qtyMilli: stockNow }]);
    expect(codeOf(() => h.creditNotes.cancel(h.ownerToken, again.id, 'too late'))).toBe('CONFLICT');
    expect(h.creditNotes.get(h.ownerToken, again.id).status).toBe('ISSUED'); // nothing half-done
    expect(books(h)).toEqual([]);
  });
});

describe('what the customer owes', () => {
  it('on an unpaid bill, a return reduces what the bill and the customer owe, and the statement says so', async () => {
    const h = await shopHarness();
    const b = bill(h, [{ itemId: h.ids.can, qtyMilli: 2000 }]);
    expect(balance(h)).toBe(b.totals.totalPaise);
    const note = h.creditNotes.issue(h.ownerToken, { billId: b.id, reason: 'one can cracked', lines: [{ lineNo: 1, qtyMilli: 1000 }] });
    expect(balance(h)).toBe(b.totals.totalPaise - note.totals.totalPaise);
    const after = h.sales.get(h.ownerToken, b.id);
    expect(after.outstandingPaise).toBe(b.totals.totalPaise - note.totals.totalPaise);
    expect(after.creditNotes).toEqual([{ id: note.id, noteNo: note.noteNo, noteDate: note.noteDate, totalPaise: note.totals.totalPaise, status: 'ISSUED' }]);
    const labels = h.customers.statement(h.ownerToken, h.ids.farm).entries.map((e) => e.label);
    expect(labels).toEqual(['Sale', 'Credit note (goods returned)']);

    h.creditNotes.cancel(h.ownerToken, note.id, 'mistake');
    expect(balance(h)).toBe(b.totals.totalPaise);
    expect(h.sales.get(h.ownerToken, b.id).outstandingPaise).toBe(b.totals.totalPaise);
    expect(h.customers.statement(h.ownerToken, h.ids.farm).entries.map((e) => e.label)).toEqual(['Sale', 'Credit note (goods returned)', 'Credit note cancelled']);
    expect(books(h)).toEqual([]);
  });

  it('on a paid bill the money must be refunded: the program says how much, and refuses a return that would leave the customer in credit', async () => {
    const h = await shopHarness();
    const b = bill(h, [{ itemId: h.ids.can, qtyMilli: 2000 }]);
    h.payments.record(h.ownerToken, { customerId: h.ids.farm, amountPaise: b.totals.totalPaise, method: 'Cash', saleBillId: b.id });
    expect(balance(h)).toBe(0);
    const input = { billId: b.id, reason: 'returned', lines: [{ lineNo: 1, qtyMilli: 1000 }] };
    const pv = h.creditNotes.preview(h.ownerToken, input);
    expect(pv).toMatchObject({ minRefundPaise: pv.totals.totalPaise, maxRefundPaise: pv.totals.totalPaise, advanceAllowed: false, billOutstandingBeforePaise: 0, billOutstandingAfterPaise: 0 });

    let refused: AppError | null = null;
    try {
      h.creditNotes.issue(h.ownerToken, input);
    } catch (e) {
      refused = e as AppError;
    }
    expect(refused?.code).toBe('VALIDATION');
    expect(refused?.details).toEqual({ minRefundPaise: pv.totals.totalPaise });
    expect(h.creditNotes.list(h.ownerToken).total).toBe(0); // nothing was saved, and no number was used

    const note = h.creditNotes.issue(h.ownerToken, { ...input, refundPaise: pv.totals.totalPaise, refundMethod: 'Cash' });
    expect(note.noteNo).toBe('CN260001'); // the refused attempt did not burn a number
    expect(note).toMatchObject({ refundPaise: pv.totals.totalPaise, refundMethod: 'Cash' });
    expect(balance(h)).toBe(0);
    expect(h.customers.statement(h.ownerToken, h.ids.farm).entries.map((e) => e.label)).toEqual(['Sale', 'Payment', 'Refund paid', 'Credit note (goods returned)']);
    expect(h.sales.get(h.ownerToken, b.id).outstandingPaise).toBe(0); // never negative

    // cancelling it: the customer owes the credit back (they were refunded in cash)
    h.creditNotes.cancel(h.ownerToken, note.id, 'refund was a mistake');
    expect(balance(h)).toBe(note.totals.totalPaise);
    expect(books(h)).toEqual([]);
  });

  it('a refund can also be partial when the customer still owes something; and where advances are allowed, no refund is needed', async () => {
    const h = await shopHarness();
    const b = bill(h, [{ itemId: h.ids.can, qtyMilli: 2000 }]);
    const half = Math.floor(b.totals.totalPaise / 2);
    h.payments.record(h.ownerToken, { customerId: h.ids.farm, amountPaise: half, method: 'UPI', saleBillId: b.id });
    const input = { billId: b.id, reason: 'returned', lines: [{ lineNo: 1, qtyMilli: 2000 }] }; // return everything: credit = full total, customer owes only the unpaid half
    const pv = h.creditNotes.preview(h.ownerToken, input);
    expect(pv.minRefundPaise).toBe(half); // total - balance = the part they had already paid

    h.payments.setAdvanceAllowed(h.ownerToken, h.ids.farm, true);
    const adv = h.creditNotes.preview(h.ownerToken, input);
    expect(adv).toMatchObject({ advanceAllowed: true, minRefundPaise: 0 });
    const note = h.creditNotes.issue(h.ownerToken, input);
    expect(balance(h)).toBe(-half); // the customer holds a credit of what they paid
    expect(note.refundPaise).toBe(0);
    expect(books(h)).toEqual([]);
  });
});

describe('what can and cannot be credited', () => {
  it('only issued bills; a bill with a credit note cannot be cancelled until the credit note is', async () => {
    const h = await shopHarness();
    const draft = h.sales.saveDraft(h.ownerToken, { customerId: h.ids.farm, invoiceDate: '2026-11-01', lines: [{ itemId: h.ids.can, qtyMilli: 1000 }] });
    expect(codeOf(() => h.creditNotes.issue(h.ownerToken, { billId: draft.id, reason: 'x y z', lines: [{ lineNo: 1, qtyMilli: 1000 }] }))).toBe('CONFLICT');
    expect(codeOf(() => h.creditNotes.returnable(h.ownerToken, draft.id))).toBe('CONFLICT');
    expect(codeOf(() => h.creditNotes.returnable(h.ownerToken, 9999))).toBe('NOT_FOUND');

    const b = bill(h, [{ itemId: h.ids.can, qtyMilli: 1000 }]);
    const note = h.creditNotes.issue(h.ownerToken, { billId: b.id, reason: 'back', lines: [{ lineNo: 1, qtyMilli: 1000 }] });
    expect(codeOf(() => h.sales.cancel(h.ownerToken, b.id, 'cancel it'))).toBe('CONFLICT');
    h.creditNotes.cancel(h.ownerToken, note.id, 'oops');
    expect(h.sales.cancel(h.ownerToken, b.id, 'now cancel it').status).toBe('CANCELLED');
    expect(codeOf(() => h.creditNotes.issue(h.ownerToken, { billId: b.id, reason: 'x y z', lines: [{ lineNo: 1, qtyMilli: 1000 }] }))).toBe('CONFLICT'); // a cancelled bill has nothing to credit
  });

  it('refuses bad input with a plain message', async () => {
    const h = await shopHarness();
    const b = bill(h, [{ itemId: h.ids.can, qtyMilli: 2000 }], { date: '2026-11-03' });
    const ok = { billId: b.id, reason: 'returned', lines: [{ lineNo: 1, qtyMilli: 1000 }] };
    const bad = (patch: object): string => {
      try {
        h.creditNotes.issue(h.ownerToken, { ...ok, ...patch });
      } catch (e) {
        return (e as AppError).message;
      }
      return 'NO_ERROR';
    };
    expect(bad({ reason: ' ' })).toMatch(/reason/);
    expect(bad({ lines: [] })).toMatch(/at least one line/);
    expect(bad({ noteDate: '2026-11-08' })).toMatch(/future/); // the test clock says 7 November
    expect(bad({ noteDate: '2026-11-02' })).toMatch(/before the invoice/);
    expect(bad({ noteDate: 'yesterday' })).toMatch(/valid date/);
    expect(bad({ lines: [{ lineNo: 1, qtyMilli: 2001 }] })).toMatch(/only 2 of/);
    expect(bad({ lines: [{ lineNo: 1, qtyMilli: 0 }] })).toMatch(/quantity/);
    expect(bad({ lines: [{ lineNo: 1, qtyMilli: 500 }, { lineNo: 1, qtyMilli: 500 }] })).toMatch(/twice/);
    expect(bad({ lines: [{ lineNo: 7, qtyMilli: 1000 }] })).toMatch(/no line 7/);
    expect(bad({ refundPaise: 1, refundMethod: 'Barter', ...{ lines: [{ lineNo: 1, qtyMilli: 1000 }] } })).toMatch(/how the refund was paid/);
    expect(bad({ refundPaise: 5, refundMethod: undefined })).toMatch(/how the refund was paid/);
    expect(bad({ refundPaise: 99999999, refundMethod: 'Cash' })).toMatch(/more than the credit note total/);
    expect(bad({ refundPaise: -1 })).toMatch(/zero or a positive/);
    expect(h.creditNotes.list(h.ownerToken).total).toBe(0);
  });

  it('numbers its own series, gap-free; the prefix is chosen in Settings and then stays fixed for the financial year', async () => {
    const h = await shopHarness();
    h.settings.update(h.ownerToken, { creditNotePrefix: 'cr' });
    const b = bill(h, [{ itemId: h.ids.can, qtyMilli: 3000 }]);
    const one = h.creditNotes.issue(h.ownerToken, { billId: b.id, reason: 'one back', lines: [{ lineNo: 1, qtyMilli: 1000 }] });
    h.settings.update(h.ownerToken, { creditNotePrefix: 'xx' }); // too late for this year: numbers never change midway
    const two = h.creditNotes.issue(h.ownerToken, { billId: b.id, reason: 'two back', lines: [{ lineNo: 1, qtyMilli: 1000 }] });
    expect([one.noteNo, two.noteNo]).toEqual(['CR260001', 'CR260002']);
    expect(b.billNo).toBe('BZ260001'); // invoices keep their own series
    expect(codeOf(() => h.settings.update(h.ownerToken, { creditNotePrefix: 'TOO-LONG-PREFIX' }))).toBe('VALIDATION');
  });
});

describe('who may do it', () => {
  it('issuing needs creditnote.issue (not an employee default), cancelling needs bill.cancel', async () => {
    const h = await shopHarness();
    const b = bill(h, [{ itemId: h.ids.can, qtyMilli: 2000 }]);
    const input = { billId: b.id, reason: 'returned', lines: [{ lineNo: 1, qtyMilli: 1000 }] };
    const clerk = await makeEmployee(h, 'clerk', ['sale.create', 'customer.view']);
    expect(codeOf(() => h.creditNotes.issue(clerk, input))).toBe('PERMISSION_DENIED');
    expect(codeOf(() => h.creditNotes.preview(clerk, input))).toBe('PERMISSION_DENIED');
    expect(h.creditNotes.returnable(clerk, b.id).lines).toHaveLength(1); // may look

    const manager = await makeEmployee(h, 'manager', ['creditnote.issue', 'sale.create']);
    const note = h.creditNotes.issue(manager, input);
    expect(codeOf(() => h.creditNotes.cancel(manager, note.id, 'cancel it'))).toBe('PERMISSION_DENIED');
    const boss = await makeEmployee(h, 'boss', ['creditnote.issue', 'bill.cancel', 'sale.create']);
    expect(h.creditNotes.cancel(boss, note.id, 'cancel it').status).toBe('CANCELLED');
    const audit = h.db.prepare("SELECT action, user_id FROM audit_log WHERE action LIKE 'CREDIT_NOTE_%' ORDER BY id").all() as { action: string }[];
    expect(audit.map((a) => a.action)).toEqual(['CREDIT_NOTE_ISSUE', 'CREDIT_NOTE_CANCEL']);
  });
});

describe('the database protects credit notes by itself', () => {
  it('refuses edits, deletes and over-returns even when the program is bypassed', async () => {
    const h = await shopHarness();
    const b = bill(h, [{ itemId: h.ids.can, qtyMilli: 2000 }]);
    const note = h.creditNotes.issue(h.ownerToken, { billId: b.id, reason: 'returned', lines: [{ lineNo: 1, qtyMilli: 1500 }] });
    const run = (sql: string): void => void h.db.prepare(sql).run();
    expect(() => run(`UPDATE credit_note SET total_paise = 1 WHERE id = ${String(note.id)}`)).toThrow(/only be cancelled/);
    expect(() => run(`UPDATE credit_note SET status = 'CANCELLED' WHERE id = ${String(note.id)}`)).toThrow(/only be cancelled/); // no reason
    expect(() => run(`DELETE FROM credit_note WHERE id = ${String(note.id)}`)).toThrow(/cannot be deleted/);
    expect(() => run(`UPDATE credit_note_line SET qty_milli = 1`)).toThrow(/cannot be changed/);
    expect(() => run('DELETE FROM credit_note_line')).toThrow(/cannot be deleted/);
    const lineId = (h.db.prepare('SELECT id FROM sale_bill_line WHERE bill_id = ?').get(b.id) as { id: number }).id;
    expect(() => run(`INSERT INTO credit_note_line (credit_note_id, line_no, sale_line_id, item_id, description, qty_milli, uom_label, taxable_paise, gst_rate_bp, total_paise, restock)
                      VALUES (${String(note.id)}, 9, ${String(lineId)}, ${String(h.ids.can)}, 'x', 600, 'LTR', 1, 1800, 1, 1)`)).toThrow(/more goods returned than were sold/); // 1500 + 600 > 2000
  });

  it('the integrity check notices goods returned beyond what was sold', async () => {
    const h = await shopHarness();
    const b = bill(h, [{ itemId: h.ids.can, qtyMilli: 1000 }]);
    h.creditNotes.issue(h.ownerToken, { billId: b.id, reason: 'returned', lines: [{ lineNo: 1, qtyMilli: 1000 }] });
    h.db.exec('DROP TRIGGER trg_credit_note_line_over_return; DROP TRIGGER trg_credit_note_line_no_update'); // simulate a damaged database
    h.db.exec('UPDATE credit_note_line SET qty_milli = 5000');
    expect(books(h)).toEqual([expect.objectContaining({ kind: 'CREDIT_NOTE_OVER_RETURNED', cached: 1000, ledger: 5000 })]);
  });
});

describe('listing and printing', () => {
  it('lists credit notes with filters; the total ignores cancelled ones', async () => {
    const h = await shopHarness();
    const b = bill(h, [{ itemId: h.ids.can, qtyMilli: 3000 }]);
    const n1 = h.creditNotes.issue(h.ownerToken, { billId: b.id, reason: 'first', lines: [{ lineNo: 1, qtyMilli: 1000 }] });
    const n2 = h.creditNotes.issue(h.ownerToken, { billId: b.id, reason: 'second', lines: [{ lineNo: 1, qtyMilli: 1000 }] });
    h.creditNotes.cancel(h.ownerToken, n2.id, 'second was a mistake');
    const all = h.creditNotes.list(h.ownerToken);
    expect(all.total).toBe(2);
    expect(all.totalCreditedPaise).toBe(n1.totals.totalPaise);
    expect(all.rows.map((r) => r.noteNo)).toEqual([n2.noteNo, n1.noteNo]); // newest first
    expect(h.creditNotes.list(h.ownerToken, { status: 'ISSUED' }).rows).toHaveLength(1);
    expect(h.creditNotes.list(h.ownerToken, { billId: b.id }).total).toBe(2);
    expect(h.creditNotes.list(h.ownerToken, { search: b.billNo ?? '' }).total).toBe(2);
    expect(h.creditNotes.list(h.ownerToken, { customerId: 9999 }).total).toBe(0);
    expect(codeOf(() => h.creditNotes.list(h.ownerToken, { fromDate: '2026-11-05', toDate: '2026-11-01' }))).toBe('VALIDATION');
  });

  it('prints an A4 credit note that refers to the invoice, shows the reason and the tax, and escapes anything typed', async () => {
    const h = await shopHarness();
    const b = bill(h, [{ itemId: h.ids.can, qtyMilli: 2000 }]);
    const note = h.creditNotes.issue(h.ownerToken, { billId: b.id, reason: 'cracked <b>lid</b> & "leaking"', lines: [{ lineNo: 1, qtyMilli: 1000 }] });
    const out = h.print.creditNote(h.ownerToken, note.id);
    expect(out.fileName).toBe('CreditNote-CN260001.pdf');
    expect(out.html).toContain('Credit Note No :');
    expect(out.html).toContain('CN260001');
    expect(out.html).toContain('Against Invoice :');
    expect(out.html).toContain(b.billNo ?? 'x');
    expect(out.html).toContain('TEST DAIRY FARM');
    expect(out.html).toContain('cracked &lt;b&gt;lid&lt;/b&gt; &amp; &quot;leaking&quot;');
    expect(out.html).not.toContain('<b>lid</b>');
    expect(out.html).toContain('Credit Note</td>'); // the title
    expect(out.html).not.toContain('Order No');
    expect(out.html).not.toContain('CANCELLED');
    expect(out.copies).toEqual(['Original for Recipient', 'Duplicate for Transporter', 'Triplicate for Supplier']);

    h.creditNotes.cancel(h.ownerToken, note.id, 'mistake');
    const after = h.print.creditNote(h.ownerToken, note.id);
    expect(after.html).toContain('CANCELLED');
    expect(after.warnings[0]).toMatch(/cancelled/);

    h.print.recordCreditNotePrint(h.ownerToken, note.id, 'PDF', after.copies);
    const logged = h.db.prepare("SELECT detail_json FROM audit_log WHERE action = 'CREDIT_NOTE_PRINT'").get() as { detail_json: string };
    expect(JSON.parse(logged.detail_json)).toMatchObject({ noteNo: 'CN260001', kind: 'PDF', status: 'CANCELLED' });
  });
});
