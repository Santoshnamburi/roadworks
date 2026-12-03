import { useEffect, useState } from 'react';
import { api } from '../api';

interface Dashboard {
  openByLevel: Record<number, number>;
  openByCategory: Record<string, number>;
  ageingBuckets: Record<string, number>;
  officers: { userId: number; name: string; role: string; openGrievances: number; breachedGrievances: number; breachRate: number; avgResolutionWorkingDays: number | null }[];
  avgResolutionWorkingDays: number | null;
  totalGrievances: number;
  generatedAt: string;
}

export default function Dashboard() {
  const [d, setD] = useState<Dashboard | null>(null);
  useEffect(() => { api<Dashboard>('/api/dashboard').then(setD); }, []);
  if (!d) return <div className="muted">Loading…</div>;

  return (
    <div>
      <h2>Dashboard</h2>
      <div className="grid grid-4">
        <div className="stat"><div className="n">{d.openByLevel[1] ?? 0}</div><div className="l">Open · Level 1</div></div>
        <div className="stat"><div className="n">{d.openByLevel[2] ?? 0}</div><div className="l">Open · Level 2</div></div>
        <div className="stat"><div className="n">{d.openByLevel[3] ?? 0}</div><div className="l">Open · Level 3</div></div>
        <div className="stat"><div className="n">{d.totalGrievances}</div><div className="l">Total grievances</div></div>
      </div>

      <div className="grid grid-2" style={{ marginTop: 16 }}>
        <div className="card">
          <h2>Ageing buckets (working days)</h2>
          <table>
            <thead><tr><th>Bucket</th><th>Open</th></tr></thead>
            <tbody>
              {Object.entries(d.ageingBuckets).map(([k, v]) => (
                <tr key={k}><td>{k}</td><td>{v}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="card">
          <h2>Open by category</h2>
          <table>
            <thead><tr><th>Category</th><th>Open</th></tr></thead>
            <tbody>
              {Object.entries(d.openByCategory).map(([k, v]) => (
                <tr key={k}><td>{k}</td><td>{v}</td></tr>
              ))}
              {Object.keys(d.openByCategory).length === 0 && <tr><td colSpan={2} className="muted">None</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <h2>Per-officer performance</h2>
        <table>
          <thead><tr><th>Officer</th><th>Open</th><th>Breached</th><th>Breach rate</th><th>Avg resolution (wd)</th></tr></thead>
          <tbody>
            {d.officers.map((o) => (
              <tr key={o.userId}>
                <td>{o.name} <span className="muted">({o.role})</span></td>
                <td>{o.openGrievances}</td>
                <td>{o.breachedGrievances}</td>
                <td>{o.breachRate}%</td>
                <td>{o.avgResolutionWorkingDays ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted" style={{ marginTop: 10 }}>
          Overall average resolution time: {d.avgResolutionWorkingDays ?? '—'} working days. Generated {new Date(d.generatedAt).toLocaleString()}.
        </p>
      </div>
    </div>
  );
}
