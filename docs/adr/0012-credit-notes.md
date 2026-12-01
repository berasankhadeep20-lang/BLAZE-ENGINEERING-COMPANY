# ADR 0012: Credit notes (goods returned by a customer)

**Status:** accepted (v0.5.0)

## The concept
An issued tax invoice is never edited. When a customer returns goods, GST law expects a separate document, a **credit note**, that refers to the invoice and reverses part (or all) of it. Three things must stay true together:
1. **The tax document**: the credit note carries its own number, the same GST rates as the original lines, and the same CGST+SGST or IGST split.
2. **The goods**: returned goods go back into stock only if they can be resold; damaged goods that come back are written off (stock unchanged).
3. **The money**: the customer's dues fall by the credit note total. If the invoice was already paid, the customer is now owed money: either it is refunded in cash in the same step, or the customer's account is allowed to hold a credit (the owner's existing "advance" switch).

## Decisions
- A credit note is issued against **one confirmed invoice**; it cannot be edited, only **cancelled with a reason** (same rule as payments and bills). There is no draft stage: the screen shows a full preview and the owner confirms.
- Quantities: each line returns up to what was sold minus what earlier (non-cancelled) credit notes already took back. The database refuses an over-return even if the program had a bug (trigger).
- Amounts: the credited taxable value of a line is the original taxable value in proportion to the quantity returned (rounded half up). Returning the **whole remaining quantity** credits exactly the remaining taxable value, so several partial returns can never add up to more or less than the invoice. Tax is recomputed on the credited value with the original rate and tax type; the round-off setting applies to the note total.
- Numbering: its own gap-free series (`CN` + 2-digit financial year + sequence), prefix editable in Settings.
- Stock: `RETURN` movements (+) for lines marked "back in stock". Cancelling the note takes that stock out again and is refused if it has since been sold.
- Customer account, in one transaction: if cash is refunded, `REFUND` (+amount) is posted first and then `CREDIT_NOTE` (-total), so the balance never dips below zero at any moment (the customer table itself forbids a negative balance unless advances are allowed). Cancelling posts `CREDIT_NOTE_CANCEL` (+total) only: if cash was refunded, the customer now owes it back, which is exactly the truth until they pay.
- What a bill still owes = total - payments (not reversed) - credit notes (not cancelled), never below zero. A bill with credit notes cannot be cancelled; cancel the credit notes first.
- Refund rule: if the credit would take the customer's balance below zero and advances are not allowed for them, the cash refund must be at least the shortfall.
- Delivery charges are not credited (a credit note covers goods only).
- Permission `creditnote.issue` (grantable, not an employee default because it moves money); cancelling needs `bill.cancel`.
- Reports: a **credit note register** is added. The existing sales reports still show gross billing; net sales = gross minus the register.

## Schema (migration 005)
New tables `credit_note`, `credit_note_line` (with guard triggers). SQLite cannot change a CHECK constraint in place, so `customer_ledger` (new entry types) and `number_series` (new series) are rebuilt inside the migration: rows are copied, the append-only triggers are recreated, and the migration runner's pre-upgrade safety backup protects the data.

## Not included
Debit notes (extra charges to a customer), crediting delivery charges, and credit notes against bills from before this program (those can be handled by an adjustment).
