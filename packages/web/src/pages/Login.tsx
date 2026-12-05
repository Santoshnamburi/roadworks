import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../auth';
import { ApiError } from '../api';

const DEMO = [
  ['admin', 'Admin'],
  ['l1.engineer', 'Level 1 Officer'],
  ['l2.director', 'Level 2 Officer'],
  ['l3.chief', 'Level 3 Officer'],
  ['contractor.roadworks', 'Contractor'],
];

export default function Login() {
  const { login } = useAuth();
  const nav = useNavigate();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      const me = await login(username, password);
      nav(me.role === 'contractor' ? '/grievances' : me.role === 'admin' ? '/dashboard' : '/queue');
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Login failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="main" style={{ maxWidth: 420, margin: '8vh auto' }}>
      <div className="card">
        <h2>Sign in — Rodic Grievance Redressal</h2>
        <form onSubmit={submit}>
          <label>Username</label>
          <input value={username} onChange={(e) => setUsername(e.target.value)} autoFocus />
          <label>Password</label>
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
          {err && <div className="msg err">{err}</div>}
          <button style={{ marginTop: 14, width: '100%' }} disabled={busy}>
            {busy ? 'Signing in…' : 'Sign in'}
          </button>
        </form>
        <p className="muted" style={{ marginTop: 16, fontSize: 12 }}>
          Demo accounts (password <code>Password@123</code>):
        </p>
        <div className="row" style={{ gap: 6 }}>
          {DEMO.map(([u, label]) => (
            <button
              key={u}
              className="secondary"
              style={{ fontSize: 12, padding: '4px 8px' }}
              onClick={() => { setUsername(u); setPassword('Password@123'); }}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
