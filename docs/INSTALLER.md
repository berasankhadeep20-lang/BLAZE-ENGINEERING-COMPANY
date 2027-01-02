# Getting the Windows installer

You do not build anything on your own computer. GitHub builds the installer for you.

1. Put this project in your GitHub repository (extract the zip into the repository folder, then commit and push).
2. On GitHub open the repository, click **Actions**, choose **Build Windows installer** on the left, then **Run workflow**.
3. Wait about 5 to 10 minutes. When the run turns green, open it and scroll down to **Artifacts**.
4. Download **Blaze-Billing-Windows-Installer** (a zip), unzip it, and run **Blaze-Billing-Setup-0.1.0.exe**.
   (If you push a tag such as `v0.1.0`, the installer is also attached to a GitHub Release.)

## When Windows warns you
The installer is not code-signed yet, so Windows SmartScreen may say "Windows protected your PC". Click **More info**, then **Run anyway**. (Signing needs a paid certificate.)

## After installing
- Start **Blaze Billing** from the desktop or Start menu. The first time, it asks you to create the owner account and shows a **recovery code once**: write it down.
- Your data lives in `%APPDATA%\Blaze Billing\data\`. Uninstalling the program does NOT delete it. Back up regularly from the Backup screen.
- Problems are written to `%APPDATA%\Blaze Billing\blaze.log`.

## What version 0.5.3 contains
- **Fixed: buttons that asked you to type a reason or a password did nothing.** This affected **Reset password** (Users and permissions), **Cancel this bill**, **Cancel this purchase**, **Cancel this credit note**, **Reverse** (a payment) and **Reject** (a customer). They used a box that the desktop program does not have. They now open the program's own dialog.
- Accounts are never deleted (so the record of who did what always stays). To stop someone using the program, **Disable** the account.

### Version 0.5.2
- **Fixed: adding a product with a new category.** If the product was rejected (for example a mistake in the item code), the new category used to be created anyway but not shown, and saving again said "category already exists". Now the category is saved together with the product, in one step: if the product is rejected, no category is created, and if the category name already exists (in any capitalisation) the existing category is simply used.

### Version 0.5.1
- **Discounts are typed as a percentage** on sale and purchase bills; the program works out the amount, and bills and printouts show the amount.
- **Invoice printing fixed.** Large figures no longer spill out of their column (column widths now fit the figures on the bill). The block with the bank details, terms, "Certified that the particulars given above are true and correct", the signatory, the common seal and the buyer's signature is now always at the **bottom of the page**, however short or long the bill is. A bill too long for one page continues on the next ("Page 1 of 2"), and the totals and the signature block are together at the bottom of the last page.

### Version 0.5.0
- **Credit notes for returned goods**: on a bill, **Goods returned**. Whole or partial quantities, GST reversed at the original rates (CGST+SGST or IGST), goods back in stock or written off, cash refund recorded when the bill was already paid, a printable A4 credit note, its own number series, and cancellation if one is issued by mistake. A credit note register is in Reports. See the user guide.
- The update upgrades your existing data automatically (and saves a safety copy first).

### Version 0.4.0

- **Automatic backup**: when someone signs out or closes the program, it backs up (once a day) to the folder chosen on the Backup page. It can be turned off in Settings, and a failure never stops anyone signing out.
- **Printed lists and Excel files**: stock list, who owes what, customer and supplier statements.
- **Half-finished purchases** can be saved as drafts and reopened. **New customer** can be added from inside the bill screen.
- A proper **program icon**, and a plain-language **user guide** (`docs/USER_GUIDE.md`).

(Everything below was already in 0.3.0.)

### Earlier versions
- **Settings** (owner): business name, state, invoice prefix, GSTIN, address, phone, email, bank details, terms. Fill in the state and the prefix first: bills cannot be issued without them.
- **Inventory**: add and edit items (with the stock you have now), categories, correct stock after a count or damage, deactivate items.
- **Customers and suppliers**: add, edit, statements, record payments received or made; new customers added by an employee wait for the owner to approve them.
- **Sale bills**: choose the customer, add items (the item's current rate is shown first and can be changed for this bill), live totals, discounts, delivery charge, money received now, a warning if a bill is priced below cost, issue, print, save as PDF, record later payments, cancel with a reason.
- **Purchase bills**: the supplier's invoice, invoiced versus received quantities (stock only goes up by what arrived), add the rest later, pay the supplier, cancel.
- **Reports**: best sellers, sales and purchases by day or month, what a customer has bought, items that are not selling, purchases by supplier.
- **Users and permissions** (owner): add employees with a temporary password (they must choose their own), tick exactly what each person may do, reset passwords, disable and re-enable people. Everything is recorded under the person's name.
- **Restore from a backup**: choose a backup file, see what is in it and exactly what would be lost, confirm, and the program restarts to finish. A safety copy of your current data is saved first, so a restore can be undone.
- **Logo** on your invoices (Settings), **Save for Excel (CSV)** and **Save as PDF** on every report, **statement as PDF** for a customer, and **Reverse** for a payment (for example a bounced cheque).
- Dashboard, backup with verification, demo mode, and sign-in as before.

Not in this version yet: importing last year's data from the old software (waiting for the data).

## Updating from an earlier version
Run the new installer over the old one. Your data stays (it lives in `%APPDATA%\Blaze Billing\data\`).

## For developers
- `npm test` / `npm run check`: typecheck, lint and tests (run on Node).
- `npm run build`: bundles the program into `dist/`.
- `npm run dist:win`: what the workflow runs. It first swaps the database engine for its Electron build, so afterwards run `npm rebuild better-sqlite3` before running the tests again.
