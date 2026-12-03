import { useEffect, useState } from 'react';
import { api } from '../api';

interface Notif { id: number; type: string; title: string; body: string | null; status: string; created_at: string; }

export default function Notifications() {
  const [items, setItems] = useState<Notif[]>([]);
  const load = () => api<{ notifications: Notif[] }>('/api/notifications').then((r) => setItems(r.notifications));
  useEffect(() => { load(); }, []);

  return (
    <div>
      <h2>Notifications</h2>
      <div className="card">
        {items.length === 0 ? <p className="muted">No notifications yet.</p> : items.map((n) => (
          <div key={n.id} className="item" style={{ padding: '10px 0', borderBottom: '1px solid var(--border)' }}>
            <div className="row">
              <strong>{n.title}</strong>
              <span className="badge">{n.type}</span>
              <div className="spacer" />
              <span className="muted" style={{ fontSize: 12 }}>{new Date(n.created_at).toLocaleString()}</span>
            </div>
            {n.body && <div style={{ marginTop: 4 }}>{n.body}</div>}
          </div>
        ))}
      </div>
    </div>
  );
}
