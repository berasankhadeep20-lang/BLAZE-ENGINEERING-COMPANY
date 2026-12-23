SAVING THE OLD PROGRAM'S DATA  (so it can be brought into Blaze Billing)

What this does
  Opens the old program's database (the MyDb.sdf file) and saves every table as an ordinary spreadsheet file
  (CSV), then packs them into one file, legacy-export.zip. It only READS the database. Nothing is changed or deleted.

Before you start: the password (it may be built into the old program)
  The database file is protected with a password, which the old program knows. To find it:
    1. Right-click the old program's icon on the desktop -> "Open file location".
    2. Look for a file whose name ends in ".config" (for example  OldProgram.exe.config).
    3. Open it with Notepad, press Ctrl+F and search for  Password .
       You will see something like   Data Source=...MyDb.sdf;Password=XXXX   (XXXX is the password).
  If there is no such file, or you do not know of any password, just try the tool anyway: press Enter when it asks for the
  password. If the database needs one, the tool says so and tells you how to send me the old program's files, and I will find the
  built-in password for you. If there is no such file, ask whoever supplied the old software. (If you cannot find it, tell me what you found
  and we will think of another way.)

How to run it (on the computer where the old program is installed is easiest)
    1. Copy this whole folder, and the MyDb.sdf file, to the desktop of that computer.
    2. Double-click   "Export old data.bat".
    3. When asked, type the password (it is not shown on screen) and press Enter.
    4. Wait. When it says "Done", the file  legacy-export.zip  appears in the same folder.
    5. Send me legacy-export.zip.

If it cannot find the database engine
  It looks in the old program's folder and in Program Files. If it asks "Where is the old program installed?",
  type that folder (for example  C:\OldProgram). If the computer has no copy of the engine at all, install the free
  "Microsoft SQL Server Compact 3.5 Service Pack 2" from Microsoft (pick the 32-bit or 64-bit version to match Windows) and run again.

If it fails
  Copy the red lines it shows and send them to me.

Privacy
  legacy-export.zip contains your real customers, prices and balances. Send it only to the person helping you.
  Do NOT put it on GitHub or anywhere public.
