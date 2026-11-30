# Blaze Billing: user guide

Written for the shop, in plain words. Everything here is done inside the program.

## 1. The first time

1. **Install** the program and open it. Windows may warn that it does not recognise the publisher. Click **More info**, then **Run anyway**.
2. **Create the owner account.** Choose a name, a username and a password. The program then shows a **recovery code once**. Write it on paper and keep it somewhere safe, away from the computer. It is the only way back in if the owner password is forgotten.
3. **Settings** (left menu). Fill in your business name, **state** and **invoice prefix** (for example BZ), plus GSTIN, address, phone, bank details and terms. Bills cannot be issued until the state and prefix are set. Choose a **logo** if you have one.
4. **Backup** (left menu). Click **Back up now** and choose a folder on a USB drive. From now on the program also backs up by itself, once a day, when someone signs out or closes it.
5. **Add your products.** Inventory, then **Add item**. Fill in the rates and GST, and type the stock you have today.
6. **Add your customers and suppliers.** If a customer already owes you money from before, type it as the opening balance.

## 2. Every day

**Making a bill** (Sale bills, then New bill)
- Choose the customer (or click **New customer** to add one on the spot).
- Search for an item and click it. The item's current rate appears first. You may change the rate for this bill, and add a discount. The program shows what you last charged this customer.
- Add a delivery charge if there is one. Type the money received now, if any.
- The total updates as you type. If a line is priced below what the goods cost you, the program asks you to confirm.
- Click **Issue bill**, then **Print invoice** or **Save as PDF**.

**A customer pays later**: Customers and dues, then **Statement / payment**, or open the bill and use **Record payment**. Payments settle the oldest bills first.

**Goods arrive from a supplier** (Purchase bills, then New purchase)
- Type the supplier's invoice number and date, add the items, and the quantity on their invoice. If only part has arrived, lower the **Received** number. Stock only goes up by what you received.
- When the rest arrives, open the purchase and click **Goods arrived: add to stock**.
- A half-finished purchase can be saved as a draft and finished later.

**Stock does not match the shelf**: Inventory, then **Stock** next to the item. Choose what happened and give a reason. Every correction is recorded.

**Reports**: best sellers, sales and purchases by day or month, what a customer has bought, items that are not selling, purchases by supplier. Each can be saved as PDF or opened in Excel. Inventory and Customers also have printable lists (stock list, who owes what).

## 3. Mistakes
- **A wrong bill cannot be edited.** Open it and click **Cancel this bill** (give a reason). If a payment was recorded against it, reverse that payment first. Then make the bill again. Cancelling returns the stock.
- **A cheque bounced**: open the customer's statement and click **Reverse** next to that payment.
- **Wrong stock figure**: use **Stock** on the item (never edit by guessing).

## 4. Other people using the program
The owner opens **Users and permissions**, adds each person, gives a temporary password, and ticks exactly what they may do. They choose their own password the first time they sign in. Everything people do is recorded under their name. Customers added by an employee wait for the owner's approval before a bill can be issued to them (the owner approves them on the Customers screen).

## 5. Backups: the part that matters most
- Keep backups on a USB drive, and keep a second copy somewhere else (for example at home). The computer can fail, be stolen or catch a virus.
- A backup is only reported as saved after the program has read it back and checked it. If a backup fails you will see a red message on the dashboard. Do not ignore it.
- A backup contains all your business data and the password hashes, and it is not locked with a password. Keep the drive safe (Windows BitLocker can lock it).
- **Restoring** (Backup screen, **Choose a backup file**) puts everything back as it was on the day of the backup. Anything recorded since is lost, so the program shows exactly what will change and asks you to confirm. It saves your current data first, so a restore can itself be undone.
- Try a restore once on a spare computer, so you know it works before you need it.

## 6. If something goes wrong
- **Forgot the owner password**: on the sign-in screen click *Forgot the owner password?* and use the recovery code.
- **Forgot an employee's password**: the owner opens Users and permissions and clicks **Reset password**.
- **The program shows an error you do not understand**: note what you were doing. Details are saved in `%APPDATA%\Blaze Billing\blaze.log`. Send that file to whoever looks after the program.
- **Updating**: run the new installer over the old one. Your data stays where it is (`%APPDATA%\Blaze Billing\data`), and the program saves a safety copy before changing anything.
- **Try the demo** (sign-in screen) to practise with sample data. It never touches your real records.
