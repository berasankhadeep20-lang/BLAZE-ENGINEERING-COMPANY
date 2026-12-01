-- 005: credit notes (goods returned by a customer). See docs/adr/0012-credit-notes.md.
-- SQLite cannot alter a CHECK constraint, so two small tables are rebuilt: number_series (a new series) and customer_ledger (new entry types).

-- ---- number_series gains CREDIT_NOTE
CREATE TABLE number_series_new (
  series TEXT NOT NULL CHECK (series IN ('SALE','PURCHASE','RECEIPT','SUPPLIER_RECEIPT','CREDIT_NOTE')),
  fy TEXT NOT NULL,
  prefix TEXT NOT NULL,
  next_no INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (series, fy)
);
INSERT INTO number_series_new (series, fy, prefix, next_no) SELECT series, fy, prefix, next_no FROM number_series;
DROP TABLE number_series;
ALTER TABLE number_series_new RENAME TO number_series;

-- ---- customer_ledger gains CREDIT_NOTE, CREDIT_NOTE_CANCEL and REFUND (its append-only triggers go with the old table and are recreated)
CREATE TABLE customer_ledger_new (
  id INTEGER PRIMARY KEY, at TEXT NOT NULL,
  customer_id INTEGER NOT NULL REFERENCES customer(id),
  entry_type TEXT NOT NULL CHECK (entry_type IN
    ('SALE','PAYMENT','SALE_CANCEL','PAYMENT_REVERSAL','ADJUSTMENT','OPENING','CREDIT_NOTE','CREDIT_NOTE_CANCEL','REFUND')),
  amount_paise INTEGER NOT NULL,                     -- +ve increases dues, -ve reduces
  balance_after_paise INTEGER NOT NULL,
  ref_type TEXT, ref_id INTEGER, ref_no TEXT, note TEXT,
  user_id INTEGER NOT NULL REFERENCES user(id)
);
INSERT INTO customer_ledger_new (id, at, customer_id, entry_type, amount_paise, balance_after_paise, ref_type, ref_id, ref_no, note, user_id)
  SELECT id, at, customer_id, entry_type, amount_paise, balance_after_paise, ref_type, ref_id, ref_no, note, user_id FROM customer_ledger;
DROP TABLE customer_ledger;
ALTER TABLE customer_ledger_new RENAME TO customer_ledger;
CREATE INDEX idx_cledger_cust ON customer_ledger(customer_id, at);
CREATE TRIGGER trg_customer_ledger_no_update BEFORE UPDATE ON customer_ledger
BEGIN SELECT RAISE(ABORT,'customer_ledger is append-only'); END;
CREATE TRIGGER trg_customer_ledger_no_delete BEFORE DELETE ON customer_ledger
BEGIN SELECT RAISE(ABORT,'customer_ledger is append-only'); END;

-- ---- the credit note and its lines
CREATE TABLE credit_note (
  id INTEGER PRIMARY KEY,
  note_no TEXT NOT NULL UNIQUE,
  fy TEXT NOT NULL,
  sale_bill_id INTEGER NOT NULL REFERENCES sale_bill(id),
  customer_id INTEGER NOT NULL REFERENCES customer(id),
  note_date TEXT NOT NULL,                           -- local date
  reason TEXT NOT NULL,
  tax_type TEXT NOT NULL CHECK (tax_type IN ('INTRA','INTER')),
  taxable_paise INTEGER NOT NULL,
  cgst_paise INTEGER NOT NULL DEFAULT 0, sgst_paise INTEGER NOT NULL DEFAULT 0, igst_paise INTEGER NOT NULL DEFAULT 0,
  round_off_paise INTEGER NOT NULL DEFAULT 0,
  total_paise INTEGER NOT NULL CHECK (total_paise > 0),
  refund_paise INTEGER NOT NULL DEFAULT 0 CHECK (refund_paise >= 0),
  refund_method TEXT,
  status TEXT NOT NULL DEFAULT 'ISSUED' CHECK (status IN ('ISSUED','CANCELLED')),
  cancel_reason TEXT, cancelled_by INTEGER REFERENCES user(id), cancelled_at TEXT,
  created_by INTEGER NOT NULL REFERENCES user(id), created_at TEXT NOT NULL
);
CREATE INDEX idx_credit_note_bill ON credit_note(sale_bill_id);
CREATE INDEX idx_credit_note_customer ON credit_note(customer_id, note_date);

CREATE TABLE credit_note_line (
  id INTEGER PRIMARY KEY,
  credit_note_id INTEGER NOT NULL REFERENCES credit_note(id),
  line_no INTEGER NOT NULL,
  sale_line_id INTEGER NOT NULL REFERENCES sale_bill_line(id),
  item_id INTEGER NOT NULL REFERENCES item(id),
  description TEXT NOT NULL, hsn TEXT,               -- frozen copies
  qty_milli INTEGER NOT NULL CHECK (qty_milli > 0),
  uom_label TEXT NOT NULL,
  taxable_paise INTEGER NOT NULL,
  gst_rate_bp INTEGER NOT NULL,
  cgst_paise INTEGER NOT NULL DEFAULT 0, sgst_paise INTEGER NOT NULL DEFAULT 0, igst_paise INTEGER NOT NULL DEFAULT 0,
  total_paise INTEGER NOT NULL,
  restock INTEGER NOT NULL CHECK (restock IN (0,1)), -- 1 = the goods went back into stock
  UNIQUE (credit_note_id, line_no)
);
CREATE INDEX idx_credit_note_line_sale ON credit_note_line(sale_line_id);

-- a credit note is never deleted and never edited: it can only be cancelled, with a reason
CREATE TRIGGER trg_credit_note_no_delete BEFORE DELETE ON credit_note
BEGIN SELECT RAISE(ABORT,'credit notes cannot be deleted; cancel them instead'); END;
CREATE TRIGGER trg_credit_note_guard BEFORE UPDATE ON credit_note
WHEN NOT (OLD.status = 'ISSUED' AND NEW.status = 'CANCELLED'
          AND NEW.cancel_reason IS NOT NULL AND length(trim(NEW.cancel_reason)) > 0
          AND NEW.note_no = OLD.note_no AND NEW.total_paise = OLD.total_paise
          AND NEW.sale_bill_id = OLD.sale_bill_id AND NEW.customer_id = OLD.customer_id)
BEGIN SELECT RAISE(ABORT,'a credit note can only be cancelled, with a reason'); END;
CREATE TRIGGER trg_credit_note_line_no_update BEFORE UPDATE ON credit_note_line
BEGIN SELECT RAISE(ABORT,'credit note lines cannot be changed'); END;
CREATE TRIGGER trg_credit_note_line_no_delete BEFORE DELETE ON credit_note_line
BEGIN SELECT RAISE(ABORT,'credit note lines cannot be deleted'); END;
-- the database itself refuses to take back more than was sold, whatever the program does
CREATE TRIGGER trg_credit_note_line_over_return BEFORE INSERT ON credit_note_line
WHEN (SELECT l.qty_milli FROM sale_bill_line l WHERE l.id = NEW.sale_line_id)
     < NEW.qty_milli + COALESCE((SELECT SUM(x.qty_milli) FROM credit_note_line x JOIN credit_note n ON n.id = x.credit_note_id
                                 WHERE x.sale_line_id = NEW.sale_line_id AND n.status = 'ISSUED'), 0)
BEGIN SELECT RAISE(ABORT,'more goods returned than were sold'); END;
