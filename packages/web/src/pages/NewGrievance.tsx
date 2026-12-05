import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, ApiError, CATEGORIES } from '../api';

interface Pkg { id: number; code: string; name: string; }

export default function NewGrievance() {
  const nav = useNavigate();
  const [packages, setPackages] = useState<Pkg[]>([]);
  const [form, setForm] = useState({
    packageId: '', category: CATEGORIES[0], subject: '', description: '', amount: '', referenceNo: '',
  });
  const [err, setErr] = useState('');
  const [duplicate, setDuplicate] = useState<{ reference: string; grievanceId: number } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<{ packages: Pkg[] }>('/api/grievances/packages')
      .then((r) => setPackages(r.packages))
      .catch((e) => setErr(e instanceof Error ? e.message : 'Could not load packages'));
  }, []);

  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));

  const submit = async (e: React.FormEvent, link?: number) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    setDuplicate(null);
    try {
      const body: Record<string, unknown> = {
        packageId: Number(form.packageId),
        category: form.category,
        subject: form.subject,
        description: form.description,
        referenceNo: form.referenceNo || null,
        amount: form.amount ? Number(form.amount) : null,
      };
      if (link) body.linkToGrievanceId = link;
      const res = await api<{ grievance: { id: number } }>('/api/grievances', { method: 'POST', body: JSON.stringify(body) });
      nav(`/grievances/${res.grievance.id}`);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        const d = (e.details as any)?.duplicate;
        if (d) setDuplicate({ reference: d.reference, grievanceId: d.grievanceId });
        else setErr(e.message);
      } else {
        setErr(e instanceof Error ? e.message : 'Failed');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <h2>Raise a grievance</h2>
      <div className="card">
        {duplicate && (
          <div className="msg err">
            A similar grievance (<strong>{duplicate.reference}</strong>) was raised within 30 days.
            <div style={{ marginTop: 8 }}>
              <button onClick={(e) => submit(e, duplicate.grievanceId)} disabled={busy}>
                Link to {duplicate.reference} instead
              </button>
            </div>
          </div>
        )}
        {err && <div className="msg err">{err}</div>}
        <form onSubmit={submit}>
          <label>Package</label>
          <select value={form.packageId} onChange={(e) => set('packageId', e.target.value)} required>
            <option value="">Select…</option>
            {packages.map((p) => <option key={p.id} value={p.id}>{p.code} — {p.name}</option>)}
          </select>

          <label>Category</label>
          <select value={form.category} onChange={(e) => set('category', e.target.value)}>
            {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>

          <label>Subject</label>
          <input value={form.subject} onChange={(e) => set('subject', e.target.value)} required />

          <label>Description</label>
          <textarea value={form.description} onChange={(e) => set('description', e.target.value)} required />

          <div className="grid grid-2">
            <div>
              <label>Amount (₹, optional)</label>
              <input type="number" value={form.amount} onChange={(e) => set('amount', e.target.value)} />
            </div>
            <div>
              <label>Reference no (bill / RFI, optional)</label>
              <input value={form.referenceNo} onChange={(e) => set('referenceNo', e.target.value)} />
            </div>
          </div>

          <button style={{ marginTop: 16 }} disabled={busy}>{busy ? 'Submitting…' : 'Submit grievance'}</button>
        </form>
      </div>
    </div>
  );
}
