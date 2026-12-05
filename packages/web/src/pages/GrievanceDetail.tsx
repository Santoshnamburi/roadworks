import { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { api, ApiError } from '../api';
import { useAuth } from '../auth';
import type { GrievanceDetailData } from '../types';

export default function GrievanceDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const { me } = useAuth();
  const [data, setData] = useState<GrievanceDetailData | null>(null);
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const [reply, setReply] = useState('');
  const [resolveReply, setResolveReply] = useState('');
  const [busy, setBusy] = useState(false);

  const load = () => api<GrievanceDetailData>(`/api/grievances/${id}`).then((d) => setData(d)).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, [id]);

  const act = async (path: string, body?: unknown) => {
    setBusy(true); setErr('');
    try {
      await api(`/api/grievances/${id}/${path}`, { method: 'POST', body: body ? JSON.stringify(body) : undefined });
      await load();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Action failed');
    } finally { setBusy(false); }
  };

  if (err && !data) return <div className="msg err">{err}</div>;
  if (!data) return <div className="muted">Loading…</div>;
  const g = data.grievance;
  const isOfficer = me?.role === 'level1' || me?.role === 'level2' || me?.role === 'level3' || me?.role === 'admin';
  const isContractor = me?.role === 'contractor';

  return (
    <div>
      <div className="row">
        <h2 style={{ margin: 0 }}>{g.reference}</h2>
        <span className={`badge ${g.status}`}>{g.status}</span>
        <div className="spacer" />
        <button className="secondary" onClick={() => nav(-1)}>Back</button>
      </div>

      {err && <div className="msg err">{err}</div>}

      <div className="card">
        <h2>{g.subject}</h2>
        <div className="dl">
          <span className="k">Category</span><span>{g.category}</span>
          <span className="k">Package</span><span>PKG #{g.packageId}</span>
          <span className="k">Amount</span><span>{g.amount ? `₹ ${g.amount.toLocaleString('en-IN')}` : '—'}</span>
          <span className="k">Reference no</span><span>{g.referenceNo || '—'}</span>
          <span className="k">Current level</span><span>Level {g.level} — {g.officerName}</span>
          <span className="k">Routing (snapshot)</span>
          <span>L1 {g.officerLevel1Name} · L2 {g.officerLevel2Name} · L3 {g.officerLevel3Name}</span>
          <span className="k">Raised</span><span>{new Date(g.createdAt).toLocaleString()}</span>
        </div>
        <p style={{ marginTop: 12 }}>{g.description}</p>
      </div>

      <div className="card">
        <h2>SLA</h2>
        <div className="dl">
          <span className="k">Original deadline</span><span>{new Date(g.slaDeadlineOriginalAt).toLocaleString()}</span>
          <span className="k">Current deadline</span><span>{new Date(g.slaDeadlineAt).toLocaleString()}</span>
          <span className="k">Paused (working days)</span><span>{g.pausedWorkingDays}</span>
          {g.resolvedAt && <><span className="k">Resolved</span><span>{new Date(g.resolvedAt).toLocaleString()}</span></>}
          {g.breachedAt && <><span className="k">Breached</span><span>{new Date(g.breachedAt).toLocaleString()}</span></>}
        </div>
        {g.pausedWorkingDays > 0 && <p className="muted" style={{ marginTop: 8 }}>The SLA clock was paused while awaiting the contractor; the deadline was shifted by {g.pausedWorkingDays} working days.</p>}
      </div>

      <div className="card">
        <h2>Conversation</h2>
        <div className="timeline">
          {data.messages.map((m) => (
            <div key={m.id} className="item">
              <div className="muted" style={{ fontSize: 12 }}>{m.author_role} · {new Date(m.created_at).toLocaleString()}</div>
              <div style={{ whiteSpace: 'pre-wrap' }}>{m.body}</div>
            </div>
          ))}
        </div>

        {isContractor && (g.status === 'Awaiting contractor' || g.status === 'Under review' || g.status === 'Acknowledged') && (
          <div style={{ marginTop: 12 }}>
            <label>Reply</label>
            <textarea value={reply} onChange={(e) => setReply(e.target.value)} />
            <button style={{ marginTop: 8 }} disabled={busy || !reply} onClick={() => act('reply', { body: reply })}>Send reply</button>
          </div>
        )}

        {isOfficer && g.status === 'Submitted' && (
          <button disabled={busy} onClick={() => act('acknowledge')}>Acknowledge</button>
        )}
        {isOfficer && (g.status === 'Acknowledged') && (
          <button disabled={busy} onClick={() => act('review')}>Start review</button>
        )}
        {isOfficer && (g.status === 'Acknowledged' || g.status === 'Under review') && (
          <div style={{ marginTop: 12 }}>
            <label>Request information from contractor (pauses SLA)</label>
            <textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ask for the missing document…" />
            <button className="secondary" style={{ marginTop: 8 }} disabled={busy || !note} onClick={() => act('request-info', { body: note })}>Request info</button>
          </div>
        )}
        {isOfficer && (g.status === 'Under review' || g.status === 'Acknowledged' || g.status === 'Awaiting contractor' || g.status === 'Reopened') && (
          <div style={{ marginTop: 12 }}>
            <label>Resolve (written reply)</label>
            <textarea value={resolveReply} onChange={(e) => setResolveReply(e.target.value)} />
            <button style={{ marginTop: 8 }} disabled={busy || !resolveReply} onClick={() => act('resolve', { reply: resolveReply })}>Resolve</button>
          </div>
        )}

        {isContractor && g.status === 'Resolved' && (
          <div style={{ marginTop: 12 }} className="row">
            <button disabled={busy} onClick={() => act('close')}>Accept & close</button>
            <button className="secondary" disabled={busy} onClick={() => act('reopen', { reason: 'The resolution is not acceptable.' })}>Dispute (reopen)</button>
          </div>
        )}
      </div>

      {isOfficer && (
        <div className="card">
          <h2>Internal notes <span className="muted" style={{ fontSize: 12 }}>(private — never shown to contractors)</span></h2>
          <div className="timeline">
            {data.notes.map((n) => (
              <div key={n.id} className="item note">
                <div className="muted" style={{ fontSize: 12 }}>{new Date(n.created_at).toLocaleString()}</div>
                <div style={{ whiteSpace: 'pre-wrap' }}>{n.body}</div>
              </div>
            ))}
            {data.notes.length === 0 && <p className="muted">No internal notes yet.</p>}
          </div>
          <label>Add internal note</label>
          <textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="Internal-only note…" />
          <button style={{ marginTop: 8 }} disabled={busy || !note} onClick={() => { act('notes', { body: note }).then(() => setNote('')); }}>Add note</button>
        </div>
      )}

      <div className="card">
        <h2>Attachments</h2>
        <table>
          <thead><tr><th>File</th><th>Type</th><th>Visibility</th></tr></thead>
          <tbody>
            {data.attachments.map((a) => (
              <tr key={a.id}>
                <td><a href={`/api/grievances/${g.id}/attachments/${a.id}`} target="_blank" rel="noreferrer">{a.filename}</a></td>
                <td>{a.mime_type}</td>
                <td>{a.visibility === 'internal' ? <span className="badge">internal</span> : <span className="badge Resolved">public</span>}</td>
              </tr>
            ))}
            {data.attachments.length === 0 && <tr><td colSpan={3} className="muted">No attachments.</td></tr>}
          </tbody>
        </table>
        {(isOfficer || isContractor) && (
          <div style={{ marginTop: 12 }}>
            <label>{isContractor ? 'Upload supporting evidence (visible to officers)' : 'Upload internal attachment'}</label>
            <input type="file" onChange={async (e) => {
              const f = e.target.files?.[0]; if (!f) return;
              const fd = new FormData();
              fd.append('file', f);
              fd.append('visibility', isContractor ? 'public' : 'internal');
              setBusy(true);
              try { await api(`/api/grievances/${g.id}/attachments`, { method: 'POST', body: fd }); await load(); }
              catch (e) { setErr(e instanceof Error ? e.message : 'Upload failed'); }
              finally { setBusy(false); }
            }} />
          </div>
        )}
      </div>
    </div>
  );
}
