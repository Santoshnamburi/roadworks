import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import type { Grievance } from '../types';

export default function ContractorGrievances() {
  const [items, setItems] = useState<Grievance[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api<{ grievances: Grievance[] }>('/api/grievances').then((r) => {
      setItems(r.grievances);
      setLoading(false);
    });
  }, []);

  return (
    <div>
      <div className="row">
        <h2 style={{ margin: 0 }}>My grievances</h2>
        <div className="spacer" />
        <Link className="btn" to="/grievances/new">Raise grievance</Link>
      </div>
      <div className="card" style={{ marginTop: 16 }}>
        {loading ? (
          <p className="muted">Loading…</p>
        ) : items.length === 0 ? (
          <p className="muted">No grievances yet.</p>
        ) : (
          <table>
            <thead>
              <tr><th>Ref</th><th>Subject</th><th>Category</th><th>Status</th><th>SLA deadline</th></tr>
            </thead>
            <tbody>
              {items.map((g) => (
                <tr key={g.id}>
                  <td><Link to={`/grievances/${g.id}`}>{g.reference}</Link></td>
                  <td>{g.subject}</td>
                  <td>{g.category}</td>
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
