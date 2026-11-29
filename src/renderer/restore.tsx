import { useState, type ReactNode } from 'react';
import { call } from './api';
import { Err, useAction, useLoad, when } from './ui';

interface Preview {
  file: { path: string; bytes: number };
  backup: { createdAt: string; kind: string; businessName: string | null; createdBy: string | null; mode: string };
  rows: { label: string; inBackup: number; now: number }[];
  willBeLost: { label: string; count: number }[];
  warnings: string[];
  explanation: string;
  confirmToken: string;
}
interface Pending { fromFile: string; backupCreatedAt: string }

export function Restore(): ReactNode {
  const status = useLoad<{ pendingRestore: Pending | null } | null>('backup.status');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [sure, setSure] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const [st, run] = useAction();
  const pending = status.data?.pendingRestore ?? null;
  if (restarting) return <div className="card" style={{ maxWidth: 640, marginTop: 20 }}><h2>Restarting…</h2><p>The program is restarting to finish the restore. Please wait a few seconds.</p></div>;
  return (
    <div className="card" style={{ maxWidth: 860, marginTop: 20 }}>
      <h2>Restore from a backup</h2>
      {pending && (
        <div className="warn"><span>A restore is ready and waiting for the program to restart ({when(pending.backupCreatedAt)} backup). Nothing has changed yet.</span>
          <span style={{ display: 'flex', gap: 8 }}>
            <button className="primary" onClick={() => { setRestarting(true); void call('app.restart'); }}>Restart now to finish</button>
            <button onClick={() => void run(async () => { await call('backup.cancelRestore'); status.reload(); })}>Cancel the restore</button>
          </span></div>
      )}
      {!preview && (<>
        <p className="muted">Use this only if data was lost or damaged. Restoring puts back everything as it was when the backup was made; anything recorded since is lost. You will see exactly what will change before anything happens, and your current data is saved first so a restore can be undone.</p>
        <button disabled={st.busy} onClick={() => void run(async () => { const p = await call<string | null>('backup.chooseFile'); if (p) { setPreview(await call<Preview>('backup.inspect', p)); setSure(false); } })}>Choose a backup file…</button>
      </>)}
      {preview && (<>
        <p><b>{preview.file.path}</b><br /><span className="muted">Made {when(preview.backup.createdAt)}{preview.backup.createdBy ? ` by ${preview.backup.createdBy}` : ''}{preview.backup.businessName ? ` · ${preview.backup.businessName}` : ''}{preview.backup.kind !== 'MANUAL' ? ' · automatic safety copy' : ''}</span></p>
        <table className="tight" style={{ maxWidth: 520 }}><thead><tr><th /><th className="r">In the backup</th><th className="r">Right now</th></tr></thead><tbody>
          {preview.rows.map((r) => (<tr key={r.label}><td>{r.label}</td><td className="r">{r.inBackup}</td><td className="r">{r.now}</td></tr>))}
        </tbody></table>
        {preview.warnings.map((w) => (<div key={w} className="warn" style={{ marginTop: 10 }}>{w}</div>))}
        <p style={{ marginTop: 12 }}>{preview.explanation}</p>
        <label style={{ fontWeight: 400 }}><input type="checkbox" style={{ width: 'auto', marginRight: 8 }} checked={sure} onChange={(e) => setSure(e.target.checked)} />I understand: everything recorded since this backup will be replaced.</label>
        <Err text={st.error} />
        <div className="actions">
          <button className="primary" disabled={!sure || st.busy} onClick={() => void run(async () => { await call('backup.restore', preview.file.path, preview.confirmToken); setRestarting(true); await call('app.restart'); })}>Restore and restart</button>
          <button onClick={() => setPreview(null)}>Choose a different file</button>
        </div>
      </>)}
      <Err text={st.error && !preview ? st.error : null} />
    </div>
  );
}
