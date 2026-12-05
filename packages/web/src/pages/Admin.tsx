import { useEffect, useState } from 'react';
import { api } from '../api';

type Tab = 'variants' | 'clock' | 'users' | 'packages' | 'routing' | 'holidays' | 'leave' | 'audit';

export default function Admin() {
  const [tab, setTab] = useState<Tab>('variants');
  const tabs: [Tab, string][] = [
    ['variants', 'Variants'], ['clock', 'Test clock'], ['users', 'Users'], ['packages', 'Packages'],
    ['routing', 'Routing'], ['holidays', 'Holidays'], ['leave', 'Leave'], ['audit', 'Audit log'],
  ];
  return (
    <div>
      <h2>Administration</h2>
      <div className="row" style={{ marginBottom: 16 }}>
        {tabs.map(([t, label]) => (
          <button key={t} className={tab === t ? '' : 'secondary'} onClick={() => setTab(t)}>{label}</button>
        ))}
      </div>
      {tab === 'variants' && <VariantsTab />}
      {tab === 'clock' && <ClockTab />}
      {tab === 'users' && <UsersTab />}
      {tab === 'packages' && <PackagesTab />}
      {tab === 'routing' && <RoutingTab />}
      {tab === 'holidays' && <HolidaysTab />}
      {tab === 'leave' && <LeaveTab />}
      {tab === 'audit' && <AuditTab />}
    </div>
  );
}

function VariantsTab() {
  const [variants, setVariants] = useState<{ key: string; label: string; description: string; enabled: boolean }[]>([]);
  const load = () => api<{ variants: typeof variants }>('/api/admin/variants').then((r) => setVariants(r.variants));
  useEffect(() => { load(); }, []);
  const toggle = async (key: string, enabled: boolean) => {
    await api('/api/admin/variants', { method: 'PUT', body: JSON.stringify({ [key]: enabled }) });
    load();
  };
  return (
    <div className="card">
      <h2>Switchable Variants (enforced server-side)</h2>
      {variants.map((v) => (
        <div key={v.key} className="item" style={{ padding: '10px 0', borderBottom: '1px solid var(--border)' }}>
          <div className="row">
            <strong>{v.label}</strong>
            <button className={v.enabled ? 'danger' : ''} onClick={() => toggle(v.key, !v.enabled)}>
              {v.enabled ? 'Disable' : 'Enable'}
            </button>
          </div>
          <p className="muted" style={{ margin: '4px 0 0' }}>{v.description}</p>
        </div>
      ))}
    </div>
  );
}

function ClockTab() {
  const [now, setNow] = useState('');
  const [info, setInfo] = useState<{ enabled: boolean; now: string } | null>(null);
  const load = () => api<{ enabled: boolean; now: string }>('/api/admin/test-clock').then(setInfo);
  useEffect(() => { load(); }, []);
  const save = async () => { await api('/api/admin/test-clock', { method: 'PUT', body: JSON.stringify({ now }) }); load(); };
  const reset = async () => { await api('/api/admin/test-clock/reset', { method: 'POST' }); load(); };
  return (
    <div className="card">
      <h2>Test clock (dev)</h2>
      {info && <p className="muted">Enabled: {String(info.enabled)} · current server time: {new Date(info.now).toLocaleString()}</p>}
      <label>Set server time (ISO)</label>
      <input value={now} onChange={(e) => setNow(e.target.value)} placeholder="2026-01-13T19:00:00+05:30" />
      <div className="row" style={{ marginTop: 10 }}>
        <button disabled={!now} onClick={save}>Set</button>
        <button className="secondary" onClick={reset}>Reset to real time</button>
      </div>
    </div>
  );
}

function UsersTab() {
  const [users, setUsers] = useState<{ id: number; username: string; display_name: string; role: string; company_id: number | null; active: boolean }[]>([]);
  const [form, setForm] = useState({ username: '', displayName: '', email: '', role: 'contractor', password: '', companyId: '' });
  const [err, setErr] = useState('');
  const load = () => api<{ users: typeof users }>('/api/admin/users').then((r) => setUsers(r.users));
  useEffect(() => { load(); }, []);
  const create = async () => {
    try {
      setErr('');
      await api('/api/admin/users', { method: 'POST', body: JSON.stringify({ ...form, companyId: form.companyId ? Number(form.companyId) : null }) });
      setForm({ username: '', displayName: '', email: '', role: 'contractor', password: '', companyId: '' });
      load();
    } catch (e) { setErr(e instanceof Error ? e.message : 'Could not add user'); }
  };
  const remove = async (user: typeof users[number]) => {
    if (!window.confirm(`Delete ${user.display_name}? This cannot be undone.`)) return;
    try { setErr(''); await api(`/api/admin/users/${user.id}`, { method: 'DELETE' }); load(); }
    catch (e) { setErr(e instanceof Error ? e.message : 'Could not delete user'); }
  };
  return (
    <div className="card">
      <h2>Users</h2>
      <table>
        <thead><tr><th>ID</th><th>Username</th><th>Name</th><th>Role</th><th>Company</th><th>Active</th><th>Actions</th></tr></thead>
        <tbody>{users.map((u) => (
          <tr key={u.id}><td>{u.id}</td><td>{u.username}</td><td>{u.display_name}</td><td>{u.role}</td><td>{u.company_id ?? '—'}</td><td>{String(u.active)}</td><td><button className="danger" onClick={() => remove(u)}>Delete</button></td></tr>
        ))}</tbody>
      </table>
      {err && <div className="msg err">{err}</div>}
      <h3>Add user</h3>
      <div className="grid grid-2">
        <div><label>Username</label><input value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} /></div>
        <div><label>Display name</label><input value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} /></div>
        <div><label>Email</label><input value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></div>
        <div><label>Role</label>
          <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
            {['contractor', 'level1', 'level2', 'level3', 'admin'].map((r) => <option key={r}>{r}</option>)}
          </select>
        </div>
        <div><label>Password</label><input value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></div>
        <div><label>Company ID (contractors)</label><input value={form.companyId} onChange={(e) => setForm({ ...form, companyId: e.target.value })} /></div>
      </div>
      <button style={{ marginTop: 12 }} onClick={create}>Add user</button>
    </div>
  );
}

function PackagesTab() {
  const [pkgs, setPkgs] = useState<{ id: number; code: string; name: string }[]>([]);
  const [form, setForm] = useState({ code: '', name: '' });
  const load = () => api<{ packages: typeof pkgs }>('/api/admin/packages').then((r) => setPkgs(r.packages));
  useEffect(() => { load(); }, []);
  const create = async () => { await api('/api/admin/packages', { method: 'POST', body: JSON.stringify(form) }); setForm({ code: '', name: '' }); load(); };
  return (
    <div className="card">
      <h2>Packages</h2>
      <table><thead><tr><th>Code</th><th>Name</th></tr></thead>
        <tbody>{pkgs.map((p) => <tr key={p.id}><td>{p.code}</td><td>{p.name}</td></tr>)}</tbody>
      </table>
      <h3>Add package</h3>
      <div className="grid grid-2">
        <div><label>Code</label><input value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} /></div>
        <div><label>Name</label><input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
      </div>
      <button style={{ marginTop: 12 }} onClick={create}>Add package</button>
    </div>
  );
}

function RoutingTab() {
  const [rules, setRules] = useState<any[]>([]);
  const [pkgs, setPkgs] = useState<any[]>([]);
  const [users, setUsers] = useState<any[]>([]);
  const [form, setForm] = useState({ category: 'Payment delay', packageId: '', level1UserId: '2', level2UserId: '3', level3UserId: '4' });
  const load = () => Promise.all([
    api<{ routingRules: any[] }>('/api/admin/routing-rules').then((r) => setRules(r.routingRules)),
    api<{ packages: any[] }>('/api/admin/packages').then((r) => setPkgs(r.packages)),
    api<{ users: any[] }>('/api/admin/users').then((r) => setUsers(r.users.filter((u) => u.role !== 'contractor'))),
  ]);
  useEffect(() => { load(); }, []);
  const create = async () => {
    await api('/api/admin/routing-rules', { method: 'POST', body: JSON.stringify({ ...form, packageId: Number(form.packageId) }) });
    load();
  };
  return (
    <div className="card">
      <h2>Routing table (category + package → officer)</h2>
      <p className="muted">Changes apply only to new grievances — existing ones keep their snapshotted officers.</p>
      <table><thead><tr><th>Category</th><th>Package</th><th>L1</th><th>L2</th><th>L3</th></tr></thead>
        <tbody>{rules.map((r) => (
          <tr key={r.id}><td>{r.category ?? '(package fallback)'}</td><td>PKG {r.package_id}</td><td>{r.level1_user_id}</td><td>{r.level2_user_id}</td><td>{r.level3_user_id}</td></tr>
        ))}</tbody>
      </table>
      <h3>Add rule</h3>
      <div className="grid grid-2">
        <div><label>Category</label>
          <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
            {['Payment delay', 'RFI or inspection delay', 'Drawing approval delay', 'Land or site hindrance', 'Utility shifting', 'Extension of time', 'Other'].map((c) => <option key={c}>{c}</option>)}
          </select>
        </div>
        <div><label>Package</label>
          <select value={form.packageId} onChange={(e) => setForm({ ...form, packageId: e.target.value })}>
            <option value="">Select…</option>
            {pkgs.map((p) => <option key={p.id} value={p.id}>{p.code}</option>)}
          </select>
        </div>
        <div><label>L1 officer</label>
          <select value={form.level1UserId} onChange={(e) => setForm({ ...form, level1UserId: e.target.value })}>
            {users.map((u) => <option key={u.id} value={u.id}>{u.display_name}</option>)}
          </select>
        </div>
        <div><label>L2 officer</label>
          <select value={form.level2UserId} onChange={(e) => setForm({ ...form, level2UserId: e.target.value })}>
            {users.map((u) => <option key={u.id} value={u.id}>{u.display_name}</option>)}
          </select>
        </div>
        <div><label>L3 officer</label>
          <select value={form.level3UserId} onChange={(e) => setForm({ ...form, level3UserId: e.target.value })}>
            {users.map((u) => <option key={u.id} value={u.id}>{u.display_name}</option>)}
          </select>
        </div>
      </div>
      <button style={{ marginTop: 12 }} onClick={create}>Add rule</button>
    </div>
  );
}

function HolidaysTab() {
  const [holidays, setHolidays] = useState<{ id: number; date: string; name: string }[]>([]);
  const [form, setForm] = useState({ date: '', name: '' });
  const load = () => api<{ holidays: typeof holidays }>('/api/admin/holidays').then((r) => setHolidays(r.holidays));
  useEffect(() => { load(); }, []);
  const create = async () => { await api('/api/admin/holidays', { method: 'POST', body: JSON.stringify(form) }); setForm({ date: '', name: '' }); load(); };
  return (
    <div className="card">
      <h2>Holiday calendar (IST dates)</h2>
      <table><thead><tr><th>Date</th><th>Name</th></tr></thead>
        <tbody>{holidays.map((h) => <tr key={h.id}><td>{h.date}</td><td>{h.name}</td></tr>)}</tbody>
      </table>
      <h3>Add holiday</h3>
      <div className="grid grid-2">
        <div><label>Date (YYYY-MM-DD)</label><input value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} /></div>
        <div><label>Name</label><input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
      </div>
      <button style={{ marginTop: 12 }} onClick={create}>Add holiday</button>
    </div>
  );
}

function LeaveTab() {
  const [leaves, setLeaves] = useState<any[]>([]);
  const [users, setUsers] = useState<any[]>([]);
  const [form, setForm] = useState({ userId: '2', fromDate: '', toDate: '', alternateUserId: '3', reason: '' });
  const load = () => Promise.all([
    api<{ leaveRecords: any[] }>('/api/admin/leave-records').then((r) => setLeaves(r.leaveRecords)),
    api<{ users: any[] }>('/api/admin/users').then((r) => setUsers(r.users.filter((u) => u.role !== 'contractor'))),
  ]);
  useEffect(() => { load(); }, []);
  const create = async () => { await api('/api/admin/leave-records', { method: 'POST', body: JSON.stringify({ ...form, userId: Number(form.userId), alternateUserId: Number(form.alternateUserId) }) }); load(); };
  return (
    <div className="card">
      <h2>Leave records (Variant D)</h2>
      <table><thead><tr><th>User</th><th>From</th><th>To</th><th>Alternate</th></tr></thead>
        <tbody>{leaves.map((l) => <tr key={l.id}><td>{l.user_id}</td><td>{l.from_date}</td><td>{l.to_date}</td><td>{l.alternate_user_id}</td></tr>)}</tbody>
      </table>
      <h3>Add leave</h3>
      <div className="grid grid-2">
        <div><label>User</label><select value={form.userId} onChange={(e) => setForm({ ...form, userId: e.target.value })}>{users.map((u) => <option key={u.id} value={u.id}>{u.display_name}</option>)}</select></div>
        <div><label>From</label><input value={form.fromDate} onChange={(e) => setForm({ ...form, fromDate: e.target.value })} /></div>
        <div><label>To</label><input value={form.toDate} onChange={(e) => setForm({ ...form, toDate: e.target.value })} /></div>
        <div><label>Alternate</label><select value={form.alternateUserId} onChange={(e) => setForm({ ...form, alternateUserId: e.target.value })}>{users.map((u) => <option key={u.id} value={u.id}>{u.display_name}</option>)}</select></div>
      </div>
      <button style={{ marginTop: 12 }} onClick={create}>Add leave</button>
    </div>
  );
}

function AuditTab() {
  const [entries, setEntries] = useState<any[]>([]);
  const load = () => api<{ auditLog: any[] }>('/api/admin/audit-log?limit=200').then((r) => setEntries(r.auditLog));
  useEffect(() => { load(); }, []);
  return (
    <div className="card">
      <h2>Audit log (immutable)</h2>
      <p className="muted">Append-only — no update or delete is possible, including by admins.</p>
      <table><thead><tr><th>When</th><th>Actor</th><th>Action</th><th>Entity</th><th>New value</th></tr></thead>
        <tbody>{entries.map((e) => (
          <tr key={e.id}>
            <td>{new Date(e.at).toLocaleString()}</td>
            <td>{e.actor_role}</td>
            <td>{e.action}</td>
            <td>{e.entity_type} #{e.entity_id}</td>
            <td style={{ maxWidth: 320, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{e.new_value}</td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}
