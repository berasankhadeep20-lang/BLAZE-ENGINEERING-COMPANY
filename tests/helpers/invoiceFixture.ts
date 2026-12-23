import { renderInvoiceHtml, type InvoiceBusiness } from '../../src/application/print/invoiceHtml';
import type { SaleBillDto } from '../../src/application/sales/saleService';
import { computeBill } from '../../src/domain/gst';
import { amountInWords } from '../../src/domain/words';

export const business: InvoiceBusiness = {
  name: 'BLAZE ENGINEERING', address: '12 Example Road, Kolkata 700001, West Bengal', phone: '9800000000', email: 'shop@example.com', gstin: '19ABCDE1234F1ZX', title: 'Tax Invoice cum Challan',
  terms: 'Goods once sold will not be taken back. Interest at 18% p.a. on overdue bills.', declaration: 'Certified that the particulars given above are true and correct',
  bankName: 'EXAMPLE BANK', bankBranch: 'Park Street', bankAccountNo: '123456789012', bankIfsc: 'EXMP0000123', logoDataUri: null,
} as InvoiceBusiness;

export interface FixtureLine { desc: string; qty: number; rate: number; disc: number }

/** A bill built from plain numbers (no database), with the GST worked out by the real calculator. */
export function fixtureBill(lines: FixtureLine[], taxType: 'INTRA' | 'INTER' = 'INTRA', status: 'CONFIRMED' | 'DRAFT' | 'CANCELLED' = 'CONFIRMED', delivery = 0): SaleBillDto {
  const calc = computeBill({
    lines: lines.map((l) => ({ qtyMilli: l.qty, ratePaise: l.rate, discountPaise: l.disc, gstRateBp: 1800 })), taxType, delivery: delivery ? { amountPaise: delivery, gstRateBp: 1800 } : null, roundOff: 'NEAREST_RUPEE',
  });
  return {
    id: 1, billNo: 'BZ260150', status, fy: '26', invoiceDate: '2026-11-05', orderNo: null, orderDate: null, transportMode: null, vehicleNo: null, supplyDate: null, placeOfSupply: 'Kolkata',
    customer: { id: 1, name: 'TEST DAIRY FARM', address: 'Village Example, West Bengal', gstin: null, gstinDisplay: 'UN-REGD', state: 'West Bengal' }, taxType,
    lines: lines.map((l, i) => {
      const r = calc.lines[i];
      if (!r) throw new Error('fixture');
      return { lineNo: i + 1, itemId: i + 1, description: l.desc, hsn: '3923', qtyMilli: l.qty, uomLabel: '40 - LTR', ratePaise: l.rate, discountPaise: l.disc, taxablePaise: r.taxablePaise, gstRateBp: 1800,
        cgstPaise: r.cgstPaise, sgstPaise: r.sgstPaise, igstPaise: r.igstPaise, totalPaise: r.totalPaise, belowCost: false, listRatePaise: l.rate, rateChanged: false };
    }),
    totals: { goodsTaxablePaise: calc.goodsTaxablePaise, taxableTotalPaise: calc.taxableTotalPaise, cgstPaise: calc.cgstPaise, sgstPaise: calc.sgstPaise, igstPaise: calc.igstPaise, totalTaxPaise: calc.totalTaxPaise,
      deliveryPaise: delivery, deliveryGstRateBp: 1800, deliveryTaxPaise: 0, roundOffPaise: calc.roundOffPaise, totalPaise: calc.totalPaise, amountInWords: amountInWords(calc.totalPaise) },
    receivedAtSalePaise: 0, paymentMethod: null, outstandingPaise: null, creditedPaise: 0, creditNotes: [], paymentStatus: null, payments: [], notes: null, createdByName: null, createdAt: '', confirmedByName: null,
    confirmedAt: null, cancelledByName: null, cancelledAt: null, cancelReason: null,
  };
}

export const manyLines = (n: number): FixtureLine[] => Array.from({ length: n }, (_, i) => ({ desc: `ITEM NUMBER ${String(i + 1)} PLASTIC MILK CAN`, qty: 2000 + i * 500, rate: 92500 + i * 1000, disc: i % 3 === 0 ? 5000 : 0 }));
export const render = (bill: SaleBillDto, labels: string[] = ['Original for Recipient'], biz: InvoiceBusiness = business): string => renderInvoiceHtml({ bill, business: biz, copyLabels: labels });

/** Splits the rendered HTML into its sheets (one printed page each). */
export const sheetsOf = (html: string): string[] => html.split('<div class="sheet">').slice(1);
