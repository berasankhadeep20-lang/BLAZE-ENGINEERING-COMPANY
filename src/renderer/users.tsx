import { useState, type ReactNode } from 'react';
import { DEFAULT_EMPLOYEE_PERMISSIONS, PERMISSIONS, isGrantable, type Permission } from '../domain/permissions';
import { call } from './api';
import { askText, Err, Field, Modal, useAction, useFields, useLoad } from './ui';

interface UserRow { id: number; username: string; displayName: string; role: 'OWNER' | 'EMPLOYEE'; isActive: boolean; mustChangePassword: boolean; permissions: string[] }
const GRANTABLE = (Object.keys(PERMISSIONS) as Permission[]).filter(isGrantable);

function Checklist({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }): ReactNode {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '2px 16px', maxHeight: 300, overflow: 'auto', padding: '6px 2px' }}>
      {GRANTABLE.map((p) => (
        <label key={p} style={{ fontWeight: 400, margin: '3px 0' }}>
          <input type="checkbox" style={{ width: 'auto', marginRight: 8 }} checked={value.includes(p)} onChange={(e) => onChange(e.target.checked ? [...value, p] : value.filter((x) => x !== p))} />{PERMISSIONS[p]}
        </label>
      ))}
    </div>
  );
}

function AddEmployee({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }): ReactNode {
  const [f, set] = useFields({ displayName: '', username: '', password: '' });
  const [perms, setPerms] = useState<string[]>([...DEFAULT_EMPLOYEE_PERMISSIONS]);
  const [st, run] = useAction();
  return (
    <Modal wide title="Add an employee" onClose={onClose}>
      <div className="form" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
        <Field label="Name"><input value={f.displayName} onChange={set('displayName')} autoFocus /></Field>
        <Field label="Username"><input value={f.username} onChange={set('username')} /></Field>
        <Field label="Temporary password" hint="They must choose their own when they first sign in"><input value={f.password} onChange={set('password')} /></Field>
      </div>
      <h2 style={{ marginTop: 14 }}>What this person may do</h2>
      <p className="muted">Ticked items are allowed. Everything else is hidden from them or refused. You can change this at any time.</p>
      <Checklist value={perms} onChange={setPerms} />
      <Err text={st.error} />
      <div className="actions"><button className="primary" disabled={st.busy} onClick={() => void run(async () => { await call('users.createEmployee', { username: f.username, displayName: f.displayName, temporaryPassword: f.password, permissions: perms }); onSaved(); })}>Add employee</button><button onClick={onClose}>Cancel</button></div>
    </Modal>
  );
}

function EditPermissions({ user, onClose, onSaved }: { user: UserRow; onClose: () => void; onSaved: () => void }): ReactNode {
  const [perms, setPerms] = useState<string[]>(user.permissions);
  const [st, run] = useAction();
  return (
    <Modal wide title={`What ${user.displayName} may do`} onClose={onClose}>
      <p className="muted">The change applies the next time they click anything.</p>
      <Checklist value={perms} onChange={setPerms} />
      <Err text={st.error} />
      <div className="actions"><button className="primary" disabled={st.busy} onClick={() => void run(async () => { await call('users.setPermissions', user.id, perms); onSaved(); })}>Save</button><button onClick={onClose}>Cancel</button></div>
    </Modal>
  );
}

export function Users(): ReactNode {
  const { data, error, reload } = useLoad<UserRow[]>('users.list');
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<UserRow | null>(null);
  const [st, run] = useAction();
  return (
    <>
      <h1>Users and permissions</h1>
      <p className="muted">Each person signs in with their own account, and everything they do is recorded under their name. Only you (the owner) can add people or change what they may do.</p>
      <div className="bar"><button className="primary" onClick={() => setAdding(true)}>Add employee</button></div>
      <Err text={error ?? st.error} />
      <table><thead><tr><th>Name</th><th>Username</th><th>Role</th><th>Status</th><th /></tr></thead><tbody>
        {data?.map((u) => (
          <tr key={u.id}><td>{u.displayName}</td><td>{u.username}</td><td>{u.role === 'OWNER' ? 'Owner' : 'Employee'}</td>
            <td>{!u.isActive ? <span className="chip bad">disabled</span> : u.mustChangePassword ? <span className="chip low">has not chosen a password yet</span> : <span className="chip good">active</span>}</td>
            <td style={{ whiteSpace: 'nowrap' }}>{u.role === 'EMPLOYEE' && (<>
              <button onClick={() => setEditing(u)}>What they may do</button>{' '}
              <button onClick={() => void askText(`Type a temporary password for ${u.displayName} (at least 8 characters). They will have to choose their own at their next sign-in.`, { title: 'Reset password', confirmLabel: 'Set temporary password' }).then((pw) => { if (pw) void run(async () => { await call('users.resetPassword', u.id, pw); reload(); }); })}>Reset password</button>{' '}
              <button onClick={() => void run(async () => { await call('users.setActive', u.id, !u.isActive); reload(); })}>{u.isActive ? 'Disable' : 'Enable'}</button>
            </>)}</td></tr>
        ))}
      </tbody></table>
      {adding && <AddEmployee onClose={() => setAdding(false)} onSaved={() => { setAdding(false); reload(); }} />}
      {editing && <EditPermissions user={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />}
    </>
  );
}
