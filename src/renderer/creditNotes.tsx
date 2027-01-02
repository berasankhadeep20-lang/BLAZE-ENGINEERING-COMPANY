import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { formatINR } from '../domain/money';
import { displayDate } from '../shared/format';
import { call, can, errText, type User } from './api';
import { askText, Err, Field, formatQty, Modal, Msg, rs, Search, toMilli, toPaise, todayLocal, useAction, useLoad } from './ui';

interface Returnable {
  bill: { id: number; billNo: string; invoiceDate: string; customerName: string; outstandingPaise: number };
  lines: { lineNo: number; description: string; uomLabel: string; soldMilli: number; returnedMilli: number; returnableMilli: number }[];
  customerBalancePaise: number;
  advanceAllowed: boolean;
}
interface Totals { taxablePaise: number; cgstPaise: number; sgstPaise: number; igstPaise: number; roundOffPaise: number; totalPaise: number; amountInWords: string }
interface Preview { taxType: string; totals: Totals; minRefundPaise: number; maxRefundPaise: number; advanceAllowed: boolean; customerBalancePaise: number; billOutstandingBeforePaise: number; billOutstandingAfterPaise: number }
interface Note {
  id: number; noteNo: string; status: 'ISSUED' | 'CANCELLED'; noteDate: string; reason: string; bill: { id: number; billNo: string; invoiceDate: string };
  customer: { name: string; gstinDisplay: string }; taxType: string; totals: Totals; refundPaise: number; refundMethod: string | null; cancelReason: string | null;
  lines: { lineNo: number; description: string; qtyMilli: number; uomLabel: string; ratePaise: number; taxablePaise: number; gstRateBp: number; totalPaise: number; restock: boolean }[];
}
type Sel = Record<number, { on: boolean; qty: string; restock: boolean }>;

function TotalsLines({ t, taxType }: { t: Totals; taxType: string }): ReactNode {
  return (
    <>
      <div className="row"><span>Goods returned (before tax)</span><span>{formatINR(t.taxablePaise)}</span></div>
      {taxType === 'INTER' ? <div className="row"><span>IGST</span><span>{formatINR(t.igstPaise)}</span></div> : (<><div className="row"><span>CGST</span><span>{formatINR(t.cgstPaise)}</span></div><div className="row"><span>SGST</span><span>{formatINR(t.sgstPaise)}</span></div></>)}
      {t.roundOffPaise !== 0 && <div className="row"><span>Round off</span><span>{t.roundOffPaise > 0 ? '+' : '-'}{formatINR(Math.abs(t.roundOffPaise))}</span></div>}
      <div className="row big"><span>Credit note total</span><span>Rs. {formatINR(t.totalPaise)}</span></div>
    </>
  );
}

function PrintButtons({ id, onMsg }: { id: number; onMsg: (m: { ok: boolean; text: string } | null) => void }): ReactNode {
  return (
    <>
      <button className="primary" onClick={() => void call('print.creditNotePrint', id).then(() => onMsg(null), (e: unknown) => onMsg({ ok: false, text: errText(e) }))}>Print credit note</button>
      <button onClick={() => void call<{ saved: boolean; path?: string }>('print.creditNotePdf', id).then((r) => onMsg(r.saved ? { ok: true, text: `Saved: ${r.path ?? ''}` } : null), (e: unknown) => onMsg({ ok: false, text: errText(e) }))}>Save as PDF</button>
    </>
  );
}

export function CreditNoteView({ id, user, onClose, onChanged }: { id: number; user: User; onClose: () => void; onChanged: () => void }): ReactNode {
  const { data: n, error, reload } = useLoad<Note>('creditNotes.get', id);
  const [st, run] = useAction();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <Modal wide title={n ? `Credit note ${n.noteNo} · ${n.customer.name}` : 'Loading…'} onClose={onClose}>
      <Err text={error ?? st.error} />
      {n && (<>
        <p className="muted">{displayDate(n.noteDate)} · against invoice <b>{n.bill.billNo}</b> of {displayDate(n.bill.invoiceDate)} · {n.customer.gstinDisplay}
          {n.status === 'CANCELLED' && <span className="chip bad" style={{ marginLeft: 8 }}>cancelled: {n.cancelReason}</span>}</p>
        <p>Reason: <b>{n.reason}</b></p>
        <table className="tight"><thead><tr><th>Item</th><th className="r">Qty returned</th><th className="r">Rate</th><th className="r">Taxable</th><th className="r">GST %</th><th className="r">Total</th><th>Goods</th></tr></thead><tbody>
          {n.lines.map((l) => (<tr key={l.lineNo}><td>{l.description}</td><td className="r">{formatQty(l.qtyMilli)} {l.uomLabel}</td><td className="r">{formatINR(l.ratePaise)}</td><td className="r">{formatINR(l.taxablePaise)}</td><td className="r">{String(l.gstRateBp / 100)}</td><td className="r">{formatINR(l.totalPaise)}</td><td>{l.restock ? 'back in stock' : 'written off (not resaleable)'}</td></tr>))}
        </tbody></table>
        <div className="card totals" style={{ maxWidth: 380, marginLeft: 'auto', marginTop: 12 }}><TotalsLines t={n.totals} taxType={n.taxType} /><div className="muted" style={{ fontSize: 12 }}>{n.totals.amountInWords}</div></div>
        {n.refundPaise > 0 && <p>Cash refunded to the customer: <b>Rs. {formatINR(n.refundPaise)}</b> ({n.refundMethod})</p>}
        <div className="actions"><PrintButtons id={n.id} onMsg={setMsg} />
          {n.status === 'ISSUED' && can(user, 'bill.cancel') && (
            <button onClick={() => void askText('Why is this credit note being cancelled?', { title: 'Cancel credit note', confirmLabel: 'Cancel the credit note' }).then((why) => { if (why) void run(async () => { await call('creditNotes.cancel', n.id, why); reload(); onChanged(); }); })}>Cancel this credit note</button>
          )}</div>
        <Msg m={msg} />
        {n.status === 'ISSUED' && <p className="muted">Cancelling takes the returned goods out of stock again and puts the amount back on the customer's account. If cash was refunded, the customer will owe it back.</p>}
      </>)}
    </Modal>
  );
}

export function ReturnForm({ billId, onClose, onIssued }: { billId: number; user?: User; onClose: () => void; onIssued: () => void }): ReactNode {
  const ret = useLoad<Returnable>('creditNotes.returnable', billId);
  const settings = useLoad<{ paymentMethods: string[] }>('settings.get');
  const [sel, setSel] = useState<Sel>({});
  const [reason, setReason] = useState('');
  const [date, setDate] = useState(todayLocal());
  const [refund, setRefund] = useState('');
  const [touched, setTouched] = useState(false);
  const [method, setMethod] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [prevErr, setPrevErr] = useState('');
  const [st, run] = useAction();
  const [done, setDone] = useState<Note | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const s = (lineNo: number, soldDefault: number): { on: boolean; qty: string; restock: boolean } => sel[lineNo] ?? { on: false, qty: formatQty(soldDefault), restock: true };
  const patch = (lineNo: number, soldDefault: number, p: Partial<{ on: boolean; qty: string; restock: boolean }>): void => setSel({ ...sel, [lineNo]: { ...s(lineNo, soldDefault), ...p } });

  const built = useMemo(() => {
    if (!ret.data) return { input: null, why: 'Loading…' };
    const lines = [];
    for (const l of ret.data.lines) {
      const x = sel[l.lineNo];
      if (!x?.on) continue;
      const q = toMilli(x.qty);
      if (q === null || q <= 0 || q > l.returnableMilli) return { input: null, why: `Type how many of ${l.description} came back (up to ${formatQty(l.returnableMilli)}).` };
      lines.push({ lineNo: l.lineNo, qtyMilli: q, restock: x.restock });
    }
    if (lines.length === 0) return { input: null, why: 'Tick the items that came back.' };
    if (reason.trim().length < 3) return { input: null, why: 'Type the reason for the return.' };
    const r = refund.trim() ? toPaise(refund) : 0;
    if (r === null || r < 0) return { input: null, why: 'The refund is not a number.' };
    return { why: '', input: { billId, noteDate: date, reason, lines, ...(r > 0 ? { refundPaise: r, refundMethod: method || settings.data?.paymentMethods[0] || 'Cash' } : {}) } };
  }, [ret.data, sel, reason, date, refund, method, settings.data, billId]);

  useEffect(() => {
    setPrevErr('');
    if (!built.input) {
      setPreview(null);
      return;
    }
    const t = setTimeout(() => {
      call<Preview>('creditNotes.preview', built.input).then((p) => {
        setPreview(p);
        if (!touched) setRefund(p.minRefundPaise > 0 ? rs(p.minRefundPaise) : '');
      }, (e: unknown) => { setPreview(null); setPrevErr(errText(e)); });
    }, 350);
    return () => clearTimeout(t);
  }, [built, touched]);

  if (done) {
    return (
      <Modal title={`Credit note ${done.noteNo} issued`} onClose={() => { onIssued(); }}>
        <p>For <b>{done.customer.name}</b>, against invoice {done.bill.billNo}. Total <b>Rs. {formatINR(done.totals.totalPaise)}</b>.{done.refundPaise > 0 && <> Refunded in cash: <b>Rs. {formatINR(done.refundPaise)}</b>.</>}</p>
        <div className="actions"><PrintButtons id={done.id} onMsg={setMsg} /><button onClick={() => onIssued()}>Done</button></div>
        <Msg m={msg} />
      </Modal>
    );
  }
  const r = ret.data;
  return (
    <Modal wide title={r ? `Goods returned: invoice ${r.bill.billNo} · ${r.bill.customerName}` : 'Loading…'} onClose={onClose}>
      <Err text={ret.error} />
      {r && (<>
        <p className="muted">Tick what the customer sent back. Goods that can be sold again go back into stock; broken or unsaleable goods do not. The tax is reversed at the same rate as on the invoice.</p>
        <table className="tight"><thead><tr><th /><th>Item</th><th className="r">Sold</th><th className="r">Already returned</th><th className="r">Returning now</th><th>Can be sold again?</th></tr></thead><tbody>
          {r.lines.map((l) => {
            const x = s(l.lineNo, l.returnableMilli);
            const none = l.returnableMilli <= 0;
            return (
              <tr key={l.lineNo} style={none ? { opacity: 0.5 } : undefined}>
                <td><input type="checkbox" style={{ width: 'auto' }} disabled={none} checked={x.on} onChange={(e) => patch(l.lineNo, l.returnableMilli, { on: e.target.checked })} /></td>
                <td>{l.description}</td><td className="r">{formatQty(l.soldMilli)} {l.uomLabel}</td><td className="r">{formatQty(l.returnedMilli)}</td>
                <td className="num"><input style={{ width: 90 }} disabled={none || !x.on} value={x.qty} onChange={(e) => patch(l.lineNo, l.returnableMilli, { qty: e.target.value })} /></td>
                <td><label style={{ fontWeight: 400, margin: 0 }}><input type="checkbox" style={{ width: 'auto', marginRight: 6 }} disabled={none || !x.on} checked={x.restock} onChange={(e) => patch(l.lineNo, l.returnableMilli, { restock: e.target.checked })} />Yes, back in stock</label></td>
              </tr>
            );
          })}
        </tbody></table>
        <div className="editor" style={{ marginTop: 12 }}>
          <div>
            <div className="form"><Field label="Reason for the return (printed on the credit note)"><input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="for example: lid cracked in transit" /></Field>
              <Field label="Credit note date"><input type="date" value={date} min={r.bill.invoiceDate} max={todayLocal()} onChange={(e) => setDate(e.target.value)} /></Field></div>
            <h2 style={{ marginTop: 14 }}>Money</h2>
            {preview && <p className="muted">{r.advanceAllowed ? 'This customer may hold a credit on their account.' : preview.minRefundPaise > 0 ? `This customer has already paid for these goods, so at least Rs. ${formatINR(preview.minRefundPaise)} must be handed back in cash now.` : 'The credit reduces what this customer still owes you. No cash needs to be refunded.'}</p>}
            <div className="form">
              <Field label="Cash refunded now (Rs.)" hint="Leave empty if no money is being handed back"><input value={refund} onChange={(e) => { setTouched(true); setRefund(e.target.value); }} /></Field>
              <Field label="Refunded by"><select value={method || settings.data?.paymentMethods[0] || ''} onChange={(e) => setMethod(e.target.value)}>{settings.data?.paymentMethods.map((m) => (<option key={m}>{m}</option>))}</select></Field>
            </div>
          </div>
          <div className="card totals">
            <h2>Credit note</h2>
            {preview ? (<><TotalsLines t={preview.totals} taxType={preview.taxType} />
              <p className="muted" style={{ fontSize: 12, marginTop: 8 }}>{preview.totals.amountInWords}<br />This bill still owes: Rs. {formatINR(preview.billOutstandingBeforePaise)} → Rs. {formatINR(preview.billOutstandingAfterPaise)}</p></>) : <p className="muted">{built.why || prevErr || 'Working it out…'}</p>}
            {!preview && prevErr && <div className="err">{prevErr}</div>}
            <Err text={st.error} />
            <div className="actions"><button className="primary" disabled={st.busy || !built.input} onClick={() => void run(async () => { if (built.input) setDone(await call<Note>('creditNotes.issue', built.input)); })}>Issue credit note</button><button onClick={onClose}>Cancel</button></div>
          </div>
        </div>
      </>)}
    </Modal>
  );
}

export function CreditNotesList({ user }: { user: User }): ReactNode {
  const [q, setQ] = useState('');
  const [view, setView] = useState<number | null>(null);
  const { data, error, reload } = useLoad<{ rows: { id: number; noteNo: string; noteDate: string; billNo: string; customerName: string; totalPaise: number; refundPaise: number; status: string }[]; totalCreditedPaise: number }>('creditNotes.list', { search: q });
  return (
    <>
      <Search value={q} onChange={setQ}><span className="muted">{data ? `Credited in total: Rs. ${formatINR(data.totalCreditedPaise)}` : ''}</span></Search>
      <Err text={error} />
      <table><thead><tr><th>Credit note</th><th>Date</th><th>Against invoice</th><th>Customer</th><th className="r">Total</th><th className="r">Refunded</th><th>Status</th><th /></tr></thead><tbody>
        {data?.rows.map((n) => (
          <tr key={n.id}><td>{n.noteNo}</td><td>{displayDate(n.noteDate)}</td><td>{n.billNo}</td><td>{n.customerName}</td><td className="r">{formatINR(n.totalPaise)}</td><td className="r">{n.refundPaise ? formatINR(n.refundPaise) : ''}</td>
            <td>{n.status === 'CANCELLED' ? <span className="chip bad">cancelled</span> : ''}</td><td><button onClick={() => setView(n.id)}>Open</button></td></tr>
        ))}
        {data && data.rows.length === 0 && <tr><td colSpan={8} className="muted">No credit notes yet. To record goods a customer returned, open the bill and click "Goods returned".</td></tr>}
      </tbody></table>
      {view !== null && <CreditNoteView id={view} user={user} onClose={() => setView(null)} onChanged={reload} />}
    </>
  );
}
