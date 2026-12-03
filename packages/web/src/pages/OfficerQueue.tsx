import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import type { Grievance } from '../types';

export default function OfficerQueue() {
  const [items, setItems] = useState<Grievance[]>([]);
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(true);

  const load = () => {
    setLoading(true);
    const q = status ? `?status=${encodeURIComponent(status)}` : '';
    api<{ grievances: Grievance[] }>(`/api/grievances${q}`).then((r) => {
      setItems(r.grievances);
      setLoading(false);
    });
  };
  useEffect(load, [status]);

  return (
    <div>
      <h2>Work queue</h2>
      <div className="card">
        <div className="row">
          <label style={{ margin: 0 }}>Status</label>
          <select style={{ width: 200 }} value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All</option>
            <option>Submitted</option>
            <option>Acknowledged</option>
            <option>Under review</option>
            <option>Awaiting contractor</option>
            <option>Reopened</option>
          </select>
        </div>
      </div>
      <div className="card">
        {loading ? <p className="muted">Loading…</p> : items.length === 0 ? (
          <p className="muted">No grievances assigned to you.</p>
        ) : (
          <table>
            <thead>
              <tr><th>Ref</th><th>Subject</th><th>Company</th><th>Level</th><th>Status</th><th>SLA deadline</th></tr>
            </thead>
            <tbody>
              {items.map((g) => (
                <tr key={g.id}>
                  <td><Link to={`/grievances/${g.id}`}>{g.reference}</Link></td>
                  <td>{g.subject}</td>
                  <td>Company #{g.companyId}</td>
                  <td>L{g.level}</td>
                  <td><span className={`badge ${g.status}`}>{g.status}</span></td>
                  <td>{new Date(g.slaDeadlineAt).toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
