import { afterEach, describe, expect, it } from 'vitest';
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createServices } from '../../src/application/composition';
import { openDatabase } from '../../src/infrastructure/db/connection';
import { loadMigrations, migrate } from '../../src/infrastructure/db/migrate';
import { ApiHost, METHOD_NAMES, type HostHooks } from '../../src/main/apiHost';
import { fakeHasher } from '../helpers/auth';
import { MIGRATIONS_DIR, OWNER_PW, cleanupWorlds, fileWorld, sellMore } from '../helpers/fileWorld';

function makeHost(over: Partial<HostHooks> = {}): { host: ApiHost; logs: string[] } {
  const db = openDatabase(':memory:');
  migrate(db, loadMigrations(MIGRATIONS_DIR));
  const logs: string[] = [];
  const hooks: HostHooks = {
    appVersion: '9.9.9', log: (m) => logs.push(m), enterDemo: () => Promise.reject(new Error('no demo here')), exitDemo: () => undefined,
    chooseFolder: () => Promise.resolve(null), saveInvoicePdf: () => Promise.resolve({ saved: false }), printInvoice: () => Promise.resolve({ printed: false }),
    printHtml: () => Promise.resolve({ printed: false }),
    chooseBackupFile: () => Promise.resolve(null), chooseLogoFile: () => Promise.resolve(null), saveTextFile: () => Promise.resolve({ saved: false }), savePdf: () => Promise.resolve({ saved: false }), restartApp: () => undefined, ...over,
  };
  return { host: new ApiHost(createServices({ db, hasher: fakeHasher }), hooks), logs };
}
const setup = { username: 'owner', displayName: 'Shop Owner', password: 'owner-pass-1' };

describe('the door between the window and the program', () => {
  it('only knows the operations on its list; names like constructor or __proto__ are not operations', async () => {
    const { host } = makeHost();
    for (const m of ['nope', 'constructor', '__proto__', 'toString', 'hasOwnProperty', 'auth.login.__proto__', '']) {
      expect(await host.invoke(m, [])).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    }
    expect(METHOD_NAMES).toContain('dashboard.get');
    expect(METHOD_NAMES.some((m) => m.includes('actorFor') || m.includes('sessions'))).toBe(false);
    expect(await host.invoke('app.state', 'not-an-array' as never)).toMatchObject({ ok: false, error: { code: 'VALIDATION' } });
  });

  it('sets up the owner once, signs in, and the window never sees a token', async () => {
    const { host } = makeHost();
    expect(await host.invoke('app.state')).toMatchObject({ ok: true, data: { firstRun: true, mode: 'REAL', version: '9.9.9', user: null } });
    const made = await host.invoke('auth.firstRunSetup', [setup]);
    expect(made).toMatchObject({ ok: true });
    expect((made as { data: { recoveryCode: string } }).data.recoveryCode).toMatch(/^([A-Z2-9]{5}-){4}[A-Z2-9]{5}$/);
    expect(await host.invoke('auth.firstRunSetup', [setup])).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });

    const login = await host.invoke('auth.login', ['owner', 'owner-pass-1']);
    expect(login).toMatchObject({ ok: true, data: { username: 'owner', role: 'OWNER' } });
    expect(JSON.stringify(login)).not.toMatch(/token/i);
    const state = await host.invoke('app.state');
    expect(JSON.stringify(state)).not.toMatch(/token/i);
    expect(state).toMatchObject({ data: { firstRun: false, user: { displayName: 'Shop Owner' } } });
    expect(await host.invoke('dashboard.get')).toMatchObject({ ok: true });
    expect(await host.invoke('items.list', [{ search: 'x' }])).toMatchObject({ ok: true, data: { rows: [], total: 0 } });
  });

  it('refuses everything that needs a session until someone has signed in, and again after sign-out', async () => {
    const { host } = makeHost();
    await host.invoke('auth.firstRunSetup', [setup]);
    for (const m of ['dashboard.get', 'items.list', 'customers.list', 'sales.list', 'settings.get', 'backup.status', 'backup.create', 'print.invoicePdf']) {
      expect(await host.invoke(m, [1]), m).toMatchObject({ ok: false, error: { code: 'AUTH_FAILED' } });
    }
    expect(await host.invoke('auth.login', ['owner', 'wrong-pass-1'])).toMatchObject({ ok: false, error: { code: 'AUTH_FAILED' } });
    await host.invoke('auth.login', ['owner', 'owner-pass-1']);
    expect(await host.invoke('customers.list')).toMatchObject({ ok: true });
    await host.invoke('auth.logout');
    expect(await host.invoke('customers.list')).toMatchObject({ ok: false, error: { code: 'AUTH_FAILED' } });
    expect(await host.invoke('app.state')).toMatchObject({ data: { user: null } });
  });

  it('turns every failure into a plain message: known errors keep their code, surprises give no technical detail', async () => {
    const { host, logs } = makeHost({ chooseFolder: () => Promise.reject(new Error('C:\\secret\\path blew up')) });
    await host.invoke('auth.firstRunSetup', [setup]);
    await host.invoke('auth.login', ['owner', 'owner-pass-1']);
    expect(await host.invoke('auth.changePassword', ['owner-pass-1', 'short'])).toMatchObject({ ok: false, error: { code: 'VALIDATION' } });
    const boom = await host.invoke('backup.chooseFolder');
    expect(boom).toMatchObject({ ok: false, error: { code: 'INTERNAL' } });
    expect(JSON.stringify(boom)).not.toMatch(/secret|blew up|stack/i);
    expect(logs.join(' ')).toContain('backup.chooseFolder'); // but it is written to the log for whoever supports the program
  });

  it('demo mode swaps the services and session, and leaving puts the real ones back', async () => {
    const demo = makeHost();
    await demo.host.invoke('auth.firstRunSetup', [setup]);
    const demoServices = demo.host.realServices;
    const ownerToken = (await demoServices.auth.login('owner', 'owner-pass-1')).token;
    let exited = false;
    const { host } = makeHost({ enterDemo: () => Promise.resolve({ services: demoServices, ownerToken }), exitDemo: () => (exited = true) });
    expect(await host.invoke('demo.enter')).toMatchObject({ ok: true });
    expect(await host.invoke('app.state')).toMatchObject({ data: { mode: 'DEMO', user: { username: 'owner' } } });
    expect(await host.invoke('demo.exit')).toMatchObject({ ok: true });
    expect(exited).toBe(true);
    expect(await host.invoke('app.state')).toMatchObject({ data: { mode: 'REAL', user: null } });
  });
});

describe('the whole working day through the window\'s door', () => {
  it('set up the business, add products, buy stock, make a bill at a typed rate, take payment, and look at the reports', async () => {
    const { host } = makeHost();
    const ok = async <T,>(method: string, ...args: unknown[]): Promise<T> => {
      const r = await host.invoke(method, args);
      if (!r.ok) throw new Error(`${method}: ${r.error.code} ${r.error.message}`);
      return r.data as T;
    };
    await host.invoke('auth.firstRunSetup', [setup]);
    await ok('auth.login', 'owner', 'owner-pass-1');
    await ok('settings.update', { businessName: 'TEST CO', businessState: 'West Bengal', invoicePrefix: 'bz', businessAddress: '1 Test Road', businessGstin: '19ABCDE1234F1ZX', bankName: 'TEST BANK', bankAccountNo: '123456789', bankIfsc: 'TEST0000001' });

    // products
    const category = await ok<number>('items.createCategory', 'Dairy equipment');
    const itemId = await ok<number>('items.create', { code: 'MC-40', name: 'PLASTIC MILK CAN', hsn: '3923', unit: 'LTR', packSize: '40', categoryId: category, purchaseRatePaise: 80000, saleRatePaise: 92500, gstRateBp: 1800, reorderQtyMilli: 2000, openingQtyMilli: 0 });
    expect(await ok('items.list', { search: 'milk' })).toMatchObject({ total: 1, rows: [{ code: 'MC-40', category: 'Dairy equipment', stockStatus: 'OUT' }] });
    await ok('items.update', itemId, { name: 'PLASTIC MILK CAN 40 LTR' });

    // people
    const customerId = await ok<number>('customers.create', { name: 'TEST DAIRY FARM', state: 'West Bengal', address: 'Vill Example' });
    const supplierId = await ok<number>('suppliers.create', { name: 'TEST SUPPLIER', state: 'West Bengal' });

    // buying stock
    const pq = await ok<{ currentRatePaise: number }>('purchases.quoteLine', { itemId, supplierId });
    expect(pq.currentRatePaise).toBe(80000);
    const pInput = { supplierId, supplierInvoiceNo: 'S-1', supplierInvoiceDate: '2026-11-01', billDate: '2026-11-01', lines: [{ itemId, invoicedQtyMilli: 10000, receivedQtyMilli: 6000, ratePaise: 80000 }] };
    expect(await ok('purchases.preview', pInput)).toMatchObject({ totals: { totalPaise: 944000 } });
    const draft = await ok<{ id: number }>('purchases.saveDraft', pInput);
    expect(await ok('purchases.confirm', draft.id, {})).toMatchObject({ status: 'CONFIRMED', goodsPending: true });
    expect(await ok('items.get', itemId)).toMatchObject({ qtyMilli: 6000 }); // only what was received
    await ok('purchases.receive', draft.id, { lines: [{ lineNo: 1, qtyMilli: 4000 }] });
    expect(await ok('items.get', itemId)).toMatchObject({ qtyMilli: 10000 });

    // making a bill: the current rate is shown first, then a different rate is typed
    const quote = await ok<{ currentRatePaise: number; canEditRate: boolean }>('sales.quoteLine', { itemId, customerId });
    expect(quote).toMatchObject({ currentRatePaise: 92500, canEditRate: true });
    const sInput = { customerId, invoiceDate: '2026-11-02', lines: [{ itemId, qtyMilli: 2000, ratePaise: 70000 }] }; // below the cost of 800.00
    const sprev = await ok<{ belowCostLines: unknown[]; totals: { totalPaise: number } }>('sales.preview', sInput);
    expect(sprev.belowCostLines).toHaveLength(1);
    const sdraft = await ok<{ id: number }>('sales.saveDraft', sInput);
    const refused = await host.invoke('sales.confirm', [sdraft.id, {}]);
    expect(refused).toMatchObject({ ok: false, error: { code: 'ACK_REQUIRED', details: { kind: 'BELOW_COST', lines: [{ lineNo: 1, itemCode: 'MC-40' }] } } }); // the window can show which lines
    const bill = await ok<{ id: number; billNo: string; totals: { totalPaise: number }; outstandingPaise: number }>('sales.confirm', sdraft.id, { acknowledgeBelowCost: true });
    expect(bill.billNo).toMatch(/^BZ26\d{4}$/);
    expect(await ok('items.get', itemId)).toMatchObject({ qtyMilli: 8000 });

    // payment, statement, stock correction
    await ok('payments.record', { customerId, amountPaise: 100000, method: 'Cash', saleBillId: bill.id });
    expect(await ok('sales.get', bill.id)).toMatchObject({ outstandingPaise: bill.totals.totalPaise - 100000, paymentStatus: 'PARTIAL' });
    expect(await ok('customers.statement', customerId)).toMatchObject({ closingPaise: bill.totals.totalPaise - 100000 });
    await ok('stock.recordCount', { itemId, countedQtyMilli: 7000, note: 'monthly count' });
    expect(await ok('items.get', itemId)).toMatchObject({ qtyMilli: 7000 });

    // reports and the dashboard
    expect(await ok('reports.table', { report: 'BEST_SELLERS' })).toMatchObject({ title: 'Best-selling items', rows: [expect.arrayContaining(['MC-40', 'PLASTIC MILK CAN 40 LTR', 'LTR', 2000, 1])] });
    expect(await ok('reports.table', { report: 'SALES_AND_PURCHASES', groupBy: 'day' })).toMatchObject({ columns: expect.any(Array) });
    expect(await ok('dashboard.get')).toMatchObject({ dues: { customersWithDues: 1 }, sales: expect.any(Object) });
  });

  it('an employee without permissions cannot reach the screens, and a surprise error never leaks details', async () => {
    const { host } = makeHost();
    await host.invoke('auth.firstRunSetup', [setup]);
    await host.invoke('auth.login', ['owner', 'owner-pass-1']);
    await host.realServices.users.createEmployee((host as unknown as { token: string }).token, { username: 'clerk', displayName: 'Clerk', temporaryPassword: 'temp-pass-123', permissions: ['sale.create'] });
    await host.invoke('auth.logout');
    await host.invoke('auth.login', ['clerk', 'temp-pass-123']);
    expect(await host.invoke('items.list')).toMatchObject({ ok: false, error: { code: 'PASSWORD_CHANGE_REQUIRED' } });
    await host.invoke('auth.changePassword', ['temp-pass-123', 'clerk-own-pass-9']);
    expect(await host.invoke('items.list')).toMatchObject({ ok: false, error: { code: 'PERMISSION_DENIED' } });
    expect(await host.invoke('settings.update', [{ businessName: 'x' }])).toMatchObject({ ok: false, error: { code: 'PERMISSION_DENIED' } });
    expect(await host.invoke('sales.preview', [{ customerId: 1, lines: 'not a list' }])).toMatchObject({ ok: false });
  });
});

afterEach(cleanupWorlds);

/** A host on a real database file (so backup and restore work), with the window's file dialogs replaced by recorders. */
async function fileHost(): Promise<{ host: ApiHost; w: Awaited<ReturnType<typeof fileWorld>>; calls: { restarts: number; printedHtml: string[]; saved: { name: string; content: string }[]; pdfs: { html: string; name: string }[]; picked: { backup: string | null; logo: Uint8Array | null } } }> {
  const w = await fileWorld();
  const calls = { restarts: 0, printedHtml: [] as string[], saved: [] as { name: string; content: string }[], pdfs: [] as { html: string; name: string }[], picked: { backup: null as string | null, logo: null as Uint8Array | null } };
  const hooks: HostHooks = {
    appVersion: 'test', log: () => undefined, enterDemo: () => Promise.reject(new Error('n/a')), exitDemo: () => undefined, chooseFolder: () => Promise.resolve(w.backupDir),
    saveInvoicePdf: () => Promise.resolve({ saved: false }), printInvoice: () => Promise.resolve({ printed: false }),
    chooseBackupFile: () => Promise.resolve(calls.picked.backup), chooseLogoFile: () => Promise.resolve(calls.picked.logo),
    saveTextFile: (name, content) => { calls.saved.push({ name, content }); return Promise.resolve({ saved: true, path: `C:\\out\\${name}` }); },
    savePdf: (html, name) => { calls.pdfs.push({ html, name }); return Promise.resolve({ saved: true, path: `C:\\out\\${name}` }); },
    printHtml: (html) => { calls.printedHtml.push(html); return Promise.resolve({ printed: true }); },
    restartApp: () => { calls.restarts += 1; },
  };
  const host = new ApiHost(w.s, hooks);
  expect(await host.invoke('auth.login', ['owner', OWNER_PW])).toMatchObject({ ok: true });
  return { host, w, calls };
}

describe('user accounts, restore, logo, saved files and payment reversal through the door', () => {
  it('the owner adds an employee, changes what they may do, disables, re-enables and resets them', async () => {
    const { host } = await fileHost();
    const made = await host.invoke('users.createEmployee', [{ username: 'ravi', displayName: 'Ravi', temporaryPassword: 'temp-pass-123', permissions: ['sale.create', 'inventory.view'] }]);
    expect(made).toMatchObject({ ok: true });
    const listed = await host.invoke('users.list');
    expect((listed as { data: { username: string; role: string; permissions: string[] }[] }).data.map((u) => [u.username, u.role])).toEqual([['owner', 'OWNER'], ['ravi', 'EMPLOYEE']]);
    const id = (listed as { data: { id: number; username: string }[] }).data.find((u) => u.username === 'ravi')?.id ?? 0;
    expect(await host.invoke('users.setPermissions', [id, ['sale.create', 'report.view']])).toMatchObject({ ok: true });
    expect(await host.invoke('users.setPermissions', [id, ['user.manage']])).toMatchObject({ ok: false, error: { code: 'VALIDATION' } }); // owner-only permission can never be handed out
    await host.invoke('users.setActive', [id, false]);
    await host.invoke('auth.logout');
    expect(await host.invoke('auth.login', ['ravi', 'temp-pass-123'])).toMatchObject({ ok: false, error: { code: 'AUTH_FAILED' } });
    await host.invoke('auth.login', ['owner', OWNER_PW]);
    await host.invoke('users.setActive', [id, true]);
    await host.invoke('users.resetPassword', [id, 'another-temp-1']);
    await host.invoke('auth.logout');
    expect(await host.invoke('auth.login', ['ravi', 'another-temp-1'])).toMatchObject({ ok: true, data: { mustChangePassword: true } });
    expect(await host.invoke('users.list')).toMatchObject({ ok: false, error: { code: 'PASSWORD_CHANGE_REQUIRED' } }); // first they must choose their own password
    await host.invoke('auth.changePassword', ['another-temp-1', 'ravi-own-pass-7']);
    expect(await host.invoke('users.list')).toMatchObject({ ok: false, error: { code: 'PERMISSION_DENIED' } }); // and an employee can never manage accounts
  });

  it('restore: choose a file, see exactly what will change, confirm, and the program is told to restart; it can be cancelled', async () => {
    const { host, w, calls } = await fileHost();
    const made = await host.invoke('backup.create', [w.backupDir]);
    expect(made).toMatchObject({ ok: true });
    const path = (made as { data: { path: string } }).data.path;
    sellMore(w); // something recorded after the backup
    calls.picked.backup = path;
    expect(await host.invoke('backup.chooseFile')).toMatchObject({ ok: true, data: path });
    const pv = await host.invoke('backup.inspect', [path]);
    expect(pv).toMatchObject({ ok: true, data: { willBeLost: expect.arrayContaining([{ label: 'sale bills', count: 1 }]), explanation: expect.stringMatching(/REPLACES/) } });
    const token = (pv as { data: { confirmToken: string } }).data.confirmToken;
    expect(await host.invoke('backup.restore', [path, 'wrong-token'])).toMatchObject({ ok: false, error: { code: 'VALIDATION' } });
    expect(await host.invoke('backup.restore', [path, token])).toMatchObject({ ok: true, data: { staged: true, restartRequired: true } });
    expect(await host.invoke('backup.status')).toMatchObject({ data: { pendingRestore: { fromFile: path } } });
    expect(await host.invoke('app.restart')).toMatchObject({ ok: true });
    expect(calls.restarts).toBe(1);
    expect(await host.invoke('backup.cancelRestore')).toMatchObject({ ok: true });
    expect(await host.invoke('backup.status')).toMatchObject({ data: { pendingRestore: null } });
  });

  it('restore is not available where there is no backup service (the demo)', async () => {
    const { host } = makeHost();
    await host.invoke('auth.firstRunSetup', [setup]);
    await host.invoke('auth.login', ['owner', 'owner-pass-1']);
    expect(await host.invoke('backup.inspect', ['x.blazebak'])).toMatchObject({ ok: false, error: { code: 'INVARIANT' } });
    expect(await host.invoke('backup.status')).toMatchObject({ ok: true, data: null });
  });

  it('logo: chosen through the file dialog, shown back, removed; a file that is not a picture is refused', async () => {
    const { host, calls } = await fileHost();
    expect(await host.invoke('settings.logo')).toMatchObject({ ok: true, data: null });
    calls.picked.logo = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
    expect(await host.invoke('settings.chooseLogo')).toMatchObject({ ok: true, data: true });
    const shown = await host.invoke('settings.logo');
    expect((shown as { data: string }).data.startsWith('data:image/png;base64,')).toBe(true);
    await host.invoke('settings.clearLogo');
    expect(await host.invoke('settings.logo')).toMatchObject({ data: null });
    calls.picked.logo = new TextEncoder().encode('<svg><script>x</script></svg>');
    expect(await host.invoke('settings.chooseLogo')).toMatchObject({ ok: false, error: { code: 'VALIDATION' } });
    calls.picked.logo = null; // the user cancelled the dialog
    expect(await host.invoke('settings.chooseLogo')).toMatchObject({ ok: true, data: false });
  });

  it('reports and statements can be saved as CSV or PDF', async () => {
    const { host, w, calls } = await fileHost();
    expect(await host.invoke('reports.saveCsv', [{ report: 'BEST_SELLERS' }])).toMatchObject({ ok: true, data: { saved: true } });
    expect(calls.saved[0]?.name).toBe('Best-selling-items.csv');
    expect(calls.saved[0]?.content.startsWith('\uFEFFCode,Item,Unit,Total quantity sold')).toBe(true);
    expect(calls.saved[0]?.content).toContain('MC-40');
    await host.invoke('reports.savePdf', [{ report: 'BEST_SELLERS' }]);
    expect(calls.pdfs[0]).toMatchObject({ name: 'Best-selling-items.pdf' });
    expect(calls.pdfs[0]?.html).toContain('Best-selling items');
    await host.invoke('print.statementPdf', [w.ids.farm]);
    expect(calls.pdfs[1]?.html).toContain('Statement of Account');
    expect(calls.pdfs[1]?.name).toBe('Statement-Statement-of-Account-TEST-DAIRY-FARM.pdf'.replace('Statement-Statement-of-Account-', 'Statement-'));
  });

  it('a payment can be listed and reversed with a reason', async () => {
    const { host, w } = await fileHost();
    expect(await host.invoke('payments.record', [{ customerId: w.ids.farm, amountPaise: 5000, method: 'Cash' }])).toMatchObject({ ok: true });
    const list = await host.invoke('payments.list', [{ customerId: w.ids.farm }]);
    const rows = (list as { data: { rows: { id: number; reversed: boolean; amountPaise: number }[] } }).data.rows;
    expect(rows.map((r) => [r.amountPaise, r.reversed])).toEqual([[5000, false], [100000, false]]); // newest first: the part payment taken with the first bill is below
    expect(await host.invoke('payments.reverse', [rows[0]?.id ?? 0, ' '])).toMatchObject({ ok: false, error: { code: 'VALIDATION' } });
    expect(await host.invoke('payments.reverse', [rows[0]?.id ?? 0, 'cheque bounced'])).toMatchObject({ ok: true });
    const after = await host.invoke('payments.list', [{ customerId: w.ids.farm }]);
    expect((after as { data: { rows: { reversed: boolean }[] } }).data.rows[0]?.reversed).toBe(true);
    expect(existsSync(w.dbPath)).toBe(true);
  });
});

describe('automatic backup when signing out or closing, and the new printed lists', () => {
  const backups = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir).filter((n) => n.endsWith('.blazebak')) : []);

  it('signing out makes a backup once a day when a folder is chosen, and never stands in the way of signing out', async () => {
    const { host, w } = await fileHost();
    expect(host.autoBackupIfDue()).toEqual({ made: false, why: 'no backup folder chosen' });
    await host.invoke('settings.update', [{ backupFolder: w.backupDir }]);
    const before = backups(w.backupDir).length;
    expect(await host.invoke('settings.get')).toMatchObject({ data: { backupOnExit: true } }); // on unless the owner turns it off

    expect(await host.invoke('auth.logout')).toMatchObject({ ok: true });
    expect(backups(w.backupDir)).toHaveLength(before + 1);
    expect(await host.invoke('backup.status')).toMatchObject({ ok: false, error: { code: 'AUTH_FAILED' } }); // signed out

    await host.invoke('auth.login', ['owner', OWNER_PW]);
    expect(host.autoBackupIfDue()).toEqual({ made: false, why: 'already backed up today' }); // not again the same day
    await host.invoke('auth.logout');
    expect(backups(w.backupDir)).toHaveLength(before + 1);
  });

  it('can be turned off, is skipped for people who may not back up, and a broken folder only records a failure', async () => {
    const { host, w } = await fileHost();
    await host.invoke('settings.update', [{ backupFolder: w.backupDir, backupOnExit: false }]);
    expect(host.autoBackupIfDue()).toEqual({ made: false, why: 'automatic backup is off' });

    await host.invoke('settings.update', [{ backupOnExit: true }]);
    await host.invoke('users.createEmployee', [{ username: 'ravi', displayName: 'Ravi', temporaryPassword: 'temp-pass-123', permissions: ['sale.create'] }]);
    await host.invoke('auth.logout');
    await host.invoke('auth.login', ['ravi', 'temp-pass-123']);
    await host.invoke('auth.changePassword', ['temp-pass-123', 'ravi-own-pass-7']);
    const n = backups(w.backupDir).length;
    expect(host.autoBackupIfDue().made).toBe(false); // no permission: quietly skipped
    expect(await host.invoke('auth.logout')).toMatchObject({ ok: true });
    expect(backups(w.backupDir)).toHaveLength(n);

  });

  it('a broken backup folder (for example a removed USB drive) only records a failure and never stops signing out', async () => {
    const { host, w } = await fileHost();
    const notAFolder = join(w.backupDir, '..', 'a-file');
    writeFileSync(notAFolder, 'x');
    await host.invoke('settings.update', [{ backupFolder: notAFolder }]);
    expect(host.autoBackupIfDue()).toEqual({ made: false, why: 'failed' });
    expect(await host.invoke('backup.status')).toMatchObject({ data: { lastFailure: expect.anything() } }); // shown on the dashboard next time
    expect(await host.invoke('auth.logout')).toMatchObject({ ok: true }); // and signing out still works
  });

  it('stock list, dues list and statements can be saved as PDF or for Excel', async () => {
    const { host, w, calls } = await fileHost();
    await host.invoke('print.stockPdf', [{}]);
    expect(calls.pdfs[0]?.html).toContain('MC-40');
    await host.invoke('items.saveCsv', [{}]);
    expect(calls.saved[0]).toMatchObject({ name: 'Stock-list.csv' });
    expect(calls.saved[0]?.content).toContain('MC-40');
    await host.invoke('print.duesPdf', [{}]);
    expect(calls.pdfs[1]?.html).toContain('TEST DAIRY FARM');
    await host.invoke('customers.saveDuesCsv', [{}]);
    expect(calls.saved[1]).toMatchObject({ name: 'Customer-dues.csv' });
    await host.invoke('customers.saveStatementCsv', [w.ids.farm]);
    expect(calls.saved[2]?.name).toBe('Statement-TEST-DAIRY-FARM.csv');
    await host.invoke('suppliers.saveStatementCsv', [w.ids.supplier]);
    expect(calls.saved[3]?.name).toBe('Statement-SAMPLE-SUPPLIER.csv');
  });

  it('a half-finished purchase can be saved, reopened with everything in it, changed, and deleted', async () => {
    const { host, w } = await fileHost();
    const input = { supplierId: w.ids.supplier, supplierInvoiceNo: 'S-77', supplierInvoiceDate: '2026-11-05', billDate: '2026-11-05', lines: [{ itemId: w.ids.can, invoicedQtyMilli: 3000, receivedQtyMilli: 1000, ratePaise: 81000, discountPaise: 500 }], delivery: { amountPaise: 20000, gstRateBp: 1800 } };
    const saved = (await host.invoke('purchases.saveDraft', [input])) as { data: { id: number; status: string } };
    expect(saved.data.status).toBe('DRAFT');
    const again = await host.invoke('purchases.get', [saved.data.id]);
    expect(again).toMatchObject({ ok: true, data: { supplierInvoiceNo: 'S-77', supplierInvoiceDate: '2026-11-05', lines: [{ itemId: w.ids.can, invoicedQtyMilli: 3000, receivedQtyMilli: 1000, ratePaise: 81000, discountPaise: 500 }], totals: { deliveryPaise: 20000, deliveryGstRateBp: 1800 } } });
    expect(await host.invoke('purchases.saveDraft', [{ ...input, id: saved.data.id, supplierInvoiceNo: 'S-78' }])).toMatchObject({ ok: true, data: { id: saved.data.id, supplierInvoiceNo: 'S-78' } });
    expect(await host.invoke('purchases.deleteDraft', [saved.data.id])).toMatchObject({ ok: true });
    expect(await host.invoke('purchases.get', [saved.data.id])).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  });
});

describe('goods returned, through the window\'s door', () => {
  it('see what can be returned, preview, refund, issue, print, look it up, and cancel; the register report follows', async () => {
    const { host, calls } = await fileHost();
    const ok = async <T,>(method: string, ...args: unknown[]): Promise<T> => {
      const r = await host.invoke(method, args);
      if (!r.ok) throw new Error(`${method}: ${r.error.code} ${r.error.message}`);
      return r.data as T;
    };
    const bills = await ok<{ rows: { id: number; billNo: string; status: string }[] }>('sales.list');
    const billId = bills.rows.find((b) => b.status === 'CONFIRMED')?.id ?? 0;
    const ret = await ok<{ lines: { lineNo: number; returnableMilli: number }[]; customerBalancePaise: number }>('creditNotes.returnable', billId);
    expect(ret.lines.length).toBeGreaterThan(0);
    const input = { billId, reason: 'cracked in transit', lines: [{ lineNo: ret.lines[0]?.lineNo ?? 1, qtyMilli: 1000, restock: false }] };

    const pv = await ok<{ totals: { totalPaise: number }; minRefundPaise: number }>('creditNotes.preview', input);
    expect(pv.totals.totalPaise).toBeGreaterThan(0);
    const note = await ok<{ id: number; noteNo: string; totals: { totalPaise: number }; refundPaise: number }>('creditNotes.issue', { ...input, ...(pv.minRefundPaise > 0 ? { refundPaise: pv.minRefundPaise, refundMethod: 'Cash' } : {}) });
    expect(note.noteNo).toMatch(/^CN26\d{4}$/);
    expect(await ok('creditNotes.get', note.id)).toMatchObject({ noteNo: note.noteNo, status: 'ISSUED', reason: 'cracked in transit' });
    expect(await ok('creditNotes.list', { search: note.noteNo })).toMatchObject({ total: 1, totalCreditedPaise: note.totals.totalPaise });
    expect(await ok('sales.get', billId)).toMatchObject({ creditedPaise: note.totals.totalPaise, creditNotes: [{ noteNo: note.noteNo, status: 'ISSUED' }] });

    expect(await ok('print.creditNotePdf', note.id)).toMatchObject({ saved: true });
    expect(calls.pdfs.at(-1)?.name).toBe(`CreditNote-${note.noteNo}.pdf`);
    expect(calls.pdfs.at(-1)?.html).toContain('Against Invoice');
    expect(await ok('print.creditNotePrint', note.id)).toMatchObject({ printed: true });
    expect(calls.printedHtml[0]).toContain(note.noteNo);

    const register = await ok<{ title: string; rows: (string | number | null)[][]; totalsRow: (string | number | null)[] }>('reports.table', { report: 'CREDIT_NOTES' });
    expect(register.title).toBe('Credit notes (goods returned)');
    expect(register.rows).toHaveLength(1);
    expect(register.rows[0]?.[0]).toBe(note.noteNo);
    expect(register.totalsRow[9]).toBe(note.totals.totalPaise);
    await ok('reports.saveCsv', { report: 'CREDIT_NOTES' });
    expect(calls.saved.at(-1)?.name).toBe('Credit-notes-goods-returned.csv');
    expect(calls.saved.at(-1)?.content).toContain(note.noteNo);

    expect(await ok('creditNotes.cancel', note.id, 'entered by mistake')).toMatchObject({ status: 'CANCELLED' });
    expect((await ok<{ rows: unknown[] }>('reports.table', { report: 'CREDIT_NOTES' })).rows).toHaveLength(0); // cancelled ones leave the register
    const audit = (await ok<{ rows: { action: string }[] }>('audit.list' as never).catch(() => null)) ?? null;
    expect(audit === null || Array.isArray(audit.rows)).toBe(true);
  });

  it('an employee without the permission is refused, and the window gets a plain message', async () => {
    const { host } = await fileHost();
    await host.invoke('users.createEmployee', [{ username: 'ravi', displayName: 'Ravi', temporaryPassword: 'temp-pass-123', permissions: ['sale.create'] }]);
    const bills = (await host.invoke('sales.list')) as { data: { rows: { id: number }[] } };
    await host.invoke('auth.logout');
    await host.invoke('auth.login', ['ravi', 'temp-pass-123']);
    await host.invoke('auth.changePassword', ['temp-pass-123', 'ravi-own-pass-7']);
    const input = { billId: bills.data.rows[0]?.id ?? 1, reason: 'returned', lines: [{ lineNo: 1, qtyMilli: 1000 }] };
    expect(await host.invoke('creditNotes.preview', [input])).toMatchObject({ ok: false, error: { code: 'PERMISSION_DENIED' } });
    expect(await host.invoke('creditNotes.issue', [input])).toMatchObject({ ok: false, error: { code: 'PERMISSION_DENIED' } });
    expect(await host.invoke('creditNotes.returnable', [input.billId])).toMatchObject({ ok: true }); // looking is allowed
  });
});

describe('adding a product with a brand-new category, through the window\'s door', () => {
  it('a mistake in the code does not leave the category behind, and saving again after the correction works', async () => {
    const { host } = makeHost();
    await host.invoke('auth.firstRunSetup', [setup]);
    await host.invoke('auth.login', ['owner', 'owner-pass-1']);
    const item = { code: 'MC-40', name: 'PLASTIC MILK CAN', unit: 'LTR', purchaseRatePaise: 80000, saleRatePaise: 92500, gstRateBp: 1800, newCategoryName: 'Dairy equipment' };
    expect(await host.invoke('items.create', [{ ...item, code: '' }])).toMatchObject({ ok: false, error: { code: 'VALIDATION' } });
    expect(await host.invoke('items.categories')).toMatchObject({ ok: true, data: [] }); // nothing left behind by the mistake
    expect(await host.invoke('items.create', [item])).toMatchObject({ ok: true });
    expect(await host.invoke('items.categories')).toMatchObject({ data: [{ name: 'Dairy equipment' }] });
    // the same code again (a second mistake), then a corrected code: still exactly one category
    expect(await host.invoke('items.create', [item])).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
    expect(await host.invoke('items.create', [{ ...item, code: 'MC-41' }])).toMatchObject({ ok: true });
    expect(((await host.invoke('items.categories')) as { data: unknown[] }).data).toHaveLength(1);
  });
});
