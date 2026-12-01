import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase, type Db } from '../../src/infrastructure/db/connection';
import { MigrationError, loadMigrations, migrate, type MigrationFile } from '../../src/infrastructure/db/migrate';

const REAL_DIR = join(__dirname, '../../src/infrastructure/db/migrations');
const dirs: string[] = [];
const dbs: Db[] = [];

function tmpDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'blaze-mig-'));
  dirs.push(d);
  return d;
}
function memDb(): Db {
  const db = openDatabase(':memory:');
  dbs.push(db);
  return db;
}
afterEach(() => {
  while (dbs.length) dbs.pop()?.close();
  while (dirs.length) rmSync(dirs.pop() as string, { recursive: true, force: true });
});

describe('migration runner', () => {
  it('applies the real migrations and records them', () => {
    const db = memDb();
    const applied = migrate(db, loadMigrations(REAL_DIR));
    expect(applied).toEqual([1, 2, 3, 4, 5]);
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[];
    const names = tables.map((t) => t.name);
    for (const t of ['item', 'customer', 'sale_bill', 'purchase_bill', 'stock_movement', 'customer_ledger', 'audit_log', 'schema_migrations', 'credit_note', 'credit_note_line']) {
      expect(names).toContain(t);
    }
  });

  it('is idempotent', () => {
    const db = memDb();
    const m = loadMigrations(REAL_DIR);
    migrate(db, m);
    expect(migrate(db, m)).toEqual([]);
  });

  it('applies only new migrations on a later run', () => {
    const db = memDb();
    const dir = tmpDir();
    writeFileSync(join(dir, '001_a.sql'), 'CREATE TABLE a (id INTEGER);');
    migrate(db, loadMigrations(dir));
    writeFileSync(join(dir, '002_b.sql'), 'CREATE TABLE b (id INTEGER);');
    expect(migrate(db, loadMigrations(dir))).toEqual([2]);
  });

  it('rolls back a failing migration completely', () => {
    const db = memDb();
    const dir = tmpDir();
    writeFileSync(join(dir, '001_bad.sql'), 'CREATE TABLE ok_table (id INTEGER); CREATE TABLE ok_table (id INTEGER);');
    expect(() => migrate(db, loadMigrations(dir))).toThrow(MigrationError);
    const t = db.prepare("SELECT name FROM sqlite_master WHERE name='ok_table'").all();
    expect(t).toHaveLength(0);
    expect(db.prepare('SELECT COUNT(*) AS c FROM schema_migrations').get()).toEqual({ c: 0 });
  });

  it('refuses to run if an applied migration file was modified', () => {
    const db = memDb();
    const dir = tmpDir();
    const f = join(dir, '001_a.sql');
    writeFileSync(f, 'CREATE TABLE a (id INTEGER);');
    migrate(db, loadMigrations(dir));
    writeFileSync(f, 'CREATE TABLE a (id INTEGER, extra TEXT);');
    expect(() => migrate(db, loadMigrations(dir))).toThrow(/modified/);
  });

  it('refuses a database that is newer than the app', () => {
    const db = memDb();
    const dir = tmpDir();
    writeFileSync(join(dir, '001_a.sql'), 'CREATE TABLE a (id INTEGER);');
    writeFileSync(join(dir, '002_b.sql'), 'CREATE TABLE b (id INTEGER);');
    migrate(db, loadMigrations(dir));
    const older = loadMigrations(dir).slice(0, 1);
    expect(() => migrate(db, older)).toThrow(/newer than the app/);
  });

  it('calls beforeMigrate with the pending list, and aborts if it throws', () => {
    const db = memDb();
    const dir = tmpDir();
    writeFileSync(join(dir, '001_a.sql'), 'CREATE TABLE a (id INTEGER);');
    let seen: MigrationFile[] = [];
    expect(() =>
      migrate(db, loadMigrations(dir), {
        beforeMigrate: (p) => {
          seen = p;
          throw new Error('backup failed');
        },
      }),
    ).toThrow('backup failed');
    expect(seen.map((m) => m.version)).toEqual([1]);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name='a'").all()).toHaveLength(0);
  });

  it('rejects gaps in migration numbering', () => {
    const dir = tmpDir();
    writeFileSync(join(dir, '001_a.sql'), 'SELECT 1;');
    writeFileSync(join(dir, '003_c.sql'), 'SELECT 1;');
    expect(() => loadMigrations(dir)).toThrow(/contiguous/);
  });
});

describe('line endings', () => {
  it('a migration checks out the same on Windows (CRLF) as elsewhere (LF): same checksum, same result', () => {
    const lf = tmpDir();
    const crlf = tmpDir();
    writeFileSync(join(lf, '001_a.sql'), 'CREATE TABLE a (id INTEGER);\nINSERT INTO a VALUES (1);\n');
    writeFileSync(join(crlf, '001_a.sql'), 'CREATE TABLE a (id INTEGER);\r\nINSERT INTO a VALUES (1);\r\n');
    expect(loadMigrations(crlf)[0]?.checksum).toBe(loadMigrations(lf)[0]?.checksum);
    const db = memDb();
    migrate(db, loadMigrations(lf));
    expect(() => migrate(db, loadMigrations(crlf))).not.toThrow(); // a database made from one is accepted by the other
  });
});

describe('migration 005 (credit notes) rebuilds two tables without losing anything', () => {
  it('keeps every ledger row and number series, keeps the ledger append-only, and accepts the new entry types', () => {
    const db = memDb();
    const all = loadMigrations(REAL_DIR);
    migrate(db, all.slice(0, 4)); // a database as the previous version left it
    db.exec("INSERT INTO user (id, username, display_name, password_hash, role, created_at) VALUES (1, 'owner', 'Owner', 'x', 'OWNER', '2026-11-01T00:00:00Z')");
    db.exec("INSERT INTO customer (id, name, state, balance_paise, created_by, created_at) VALUES (1, 'C', 'West Bengal', 5000, 1, '2026-11-01T00:00:00Z')");
    db.exec("INSERT INTO customer_ledger (at, customer_id, entry_type, amount_paise, balance_after_paise, ref_no, user_id) VALUES ('2026-11-01T00:00:00Z', 1, 'SALE', 5000, 5000, 'BZ260001', 1)");
    db.exec("INSERT INTO number_series (series, fy, prefix, next_no) VALUES ('SALE', '26', 'BZ26', 2), ('RECEIPT', '26', 'RC26', 7)");
    expect(() => db.exec("INSERT INTO customer_ledger (at, customer_id, entry_type, amount_paise, balance_after_paise, user_id) VALUES ('2026-11-01T00:00:00Z', 1, 'CREDIT_NOTE', -1, 4999, 1)")).toThrow(/CHECK/); // not before the upgrade

    expect(migrate(db, all)).toEqual([5]);
    expect(db.prepare('SELECT entry_type, amount_paise, balance_after_paise, ref_no FROM customer_ledger').all()).toEqual([{ entry_type: 'SALE', amount_paise: 5000, balance_after_paise: 5000, ref_no: 'BZ260001' }]);
    expect(db.prepare('SELECT series, prefix, next_no FROM number_series ORDER BY series').all()).toEqual([{ series: 'RECEIPT', prefix: 'RC26', next_no: 7 }, { series: 'SALE', prefix: 'BZ26', next_no: 2 }]);
    expect(() => db.exec("UPDATE customer_ledger SET amount_paise = 1")).toThrow(/append-only/); // the guard triggers were recreated
    expect(() => db.exec('DELETE FROM customer_ledger')).toThrow(/append-only/);
    for (const t of ['CREDIT_NOTE', 'CREDIT_NOTE_CANCEL', 'REFUND']) {
      db.exec(`INSERT INTO customer_ledger (at, customer_id, entry_type, amount_paise, balance_after_paise, user_id) VALUES ('2026-11-02T00:00:00Z', 1, '${t}', 1, 1, 1)`);
    }
    db.exec("INSERT INTO number_series (series, fy, prefix, next_no) VALUES ('CREDIT_NOTE', '26', 'CN26', 1)");
    expect(() => db.exec("INSERT INTO number_series (series, fy, prefix, next_no) VALUES ('NONSENSE', '26', 'X', 1)")).toThrow(/CHECK/);
  });
});
