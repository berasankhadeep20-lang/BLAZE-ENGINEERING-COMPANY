# ADR 0013: Bringing the old program's data into Blaze Billing

**Status:** proposed (waiting for the exported data)

## What we know
The old program stored its data in `MyDb.sdf`, a SQL Server Compact database. The file is password-protected, and the engine that reads it exists only on Windows. So the data is first saved from the old computer as plain CSV files (`tools/legacy-export/`): one file per table, plus the structure (columns, keys, relations).

## The approach (decided in advance, details after we see the real tables)
1. **Read, never guess.** The import reads the exported CSV files into temporary "staging" tables (`legacy_*`) that are separate from the live data. Nothing touches the live data until the owner has reviewed a report.
2. **Map to the new model:** customers, suppliers, items (code, name, HSN, unit, rates, GST rate, reorder level), categories, and what they need to start from: **customer dues** and **supplier dues** as opening balances, and **stock quantities** as opening stock. These are posted as `OPENING` ledger entries dated the import day, so the books balance from the first day.
3. **Clashes are decided and shown, not hidden.** The import report lists every problem with a proposed fix: duplicate names or codes, a missing state (needed to choose CGST+SGST or IGST), invalid or duplicate GSTINs (invalid ones are kept as notes, not as GSTINs), a rate with no GST, negative stock, missing units, odd phone numbers. The owner can accept the proposals or correct the source data and re-run.
4. **Dry run first, then import once.** A dry run shows exactly what would be created and the totals (number of customers, total dues, total stock value). The real import is a single all-or-nothing transaction, preceded by an automatic backup, and recorded in the audit trail. Running it twice does not duplicate anything (each imported record remembers the old program's id).
5. **Old bills.** Whether and how to bring the old invoices over (as read-only history, or only their totals into customer statements) is decided once we see how much history there is and in what shape. Imported history is never mixed into the new numbering series.

## Privacy
The export contains real business data. It is never committed to the repository (`.gitignore` covers `*.sdf`, `legacy-export/`, `*.blazebak`) and is shared only with the person doing the import.
