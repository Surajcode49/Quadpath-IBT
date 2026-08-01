import { useEffect, useState } from 'react';
import { api, ApiError } from '../../api/client';
import type { CandidateSummary } from '../../types';

interface FormState {
  candidateId: string;
  password: string;
  name: string;
}

const EMPTY: FormState = { candidateId: '', password: '', name: '' };

export default function CandidatesTab() {
  const [candidates, setCandidates] = useState<CandidateSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState<FormState>(EMPTY);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkCount, setBulkCount] = useState('50');
  const [bulkPrefix, setBulkPrefix] = useState('CAND');
  const [bulkNamePrefix, setBulkNamePrefix] = useState('Candidate');
  const [bulkPassword, setBulkPassword] = useState('');
  const [bulkPasswordError, setBulkPasswordError] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkError, setBulkError] = useState('');
  const [bulkDone, setBulkDone] = useState(0);

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [deleteBusy, setDeleteBusy] = useState(false);

  function load() {
    setLoading(true);
    api
      .get<CandidateSummary[]>('/candidates')
      .then((rows) => {
        setCandidates(rows);
        setSelected(new Set());
      })
      .finally(() => setLoading(false));
  }

  useEffect(load, []);

  function startEdit(c: CandidateSummary) {
    setEditingId(c.candidateId);
    setForm({ candidateId: c.candidateId, password: '', name: c.name });
    setError('');
  }
  function cancelEdit() {
    setEditingId(null);
    setForm(EMPTY);
    setError('');
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (!form.candidateId.trim() || !form.name.trim() || (!editingId && !form.password.trim())) {
      setError(editingId ? 'Candidate ID and name are required.' : 'All fields are required.');
      return;
    }
    setBusy(true);
    try {
      if (editingId) {
        await api.put(`/candidates/${encodeURIComponent(editingId)}`, {
          name: form.name.trim(),
          password: form.password.trim() || undefined,
        });
      } else {
        await api.post('/candidates', { candidateId: form.candidateId.trim(), password: form.password, name: form.name.trim() });
      }
      cancelEdit();
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  }

  async function remove(candidateId: string) {
    if (!confirm(`Remove candidate ${candidateId}? This cannot be undone.`)) return;
    await api.del(`/candidates/${encodeURIComponent(candidateId)}`);
    if (editingId === candidateId) cancelEdit();
    load();
  }

  async function bulkGenerate(e: React.FormEvent) {
    e.preventDefault();
    setBulkError('');
    setBulkPasswordError('');
    const n = Number(bulkCount);
    if (!n || n < 1 || n > 5000) {
      setBulkError('Enter a count between 1 and 5000.');
      return;
    }
    if (bulkPassword.trim() && !/^\d+$/.test(bulkPassword.trim())) {
      setBulkPasswordError('Password must be numeric only (digits 0-9), or leave blank to auto-generate one.');
      return;
    }
    setBulkBusy(true);
    try {
      await api.downloadPost('/candidates/bulk-generate', {
        count: n,
        prefix: bulkPrefix.trim() || 'CAND',
        namePrefix: bulkNamePrefix.trim() || 'Candidate',
        password: bulkPassword.trim() || undefined,
      });
      setBulkDone(n);
      setTimeout(() => setBulkDone(0), 4000);
      load();
    } catch (err) {
      setBulkError(err instanceof ApiError ? err.message : 'Could not generate candidates.');
    } finally {
      setBulkBusy(false);
    }
  }

  function toggleOne(id: string) {
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  function toggleAll() {
    setSelected((s) => (s.size === candidates.length ? new Set() : new Set(candidates.map((c) => c.candidateId))));
  }

  async function deleteSelected() {
    if (selected.size === 0) return;
    if (!confirm(`Delete ${selected.size} selected candidate(s)? This cannot be undone.`)) return;
    setDeleteBusy(true);
    try {
      await api.post('/candidates/bulk-delete', { candidateIds: Array.from(selected) });
      load();
    } finally {
      setDeleteBusy(false);
    }
  }

  async function deleteAll() {
    if (candidates.length === 0) return;
    if (!confirm(`Delete ALL ${candidates.length} candidates? This cannot be undone.`)) return;
    if (!confirm('Are you absolutely sure? This removes every candidate login permanently.')) return;
    setDeleteBusy(true);
    try {
      await api.post('/candidates/delete-all', {});
      load();
    } finally {
      setDeleteBusy(false);
    }
  }

  const allSelected = candidates.length > 0 && selected.size === candidates.length;

  return (
    <div>
      <h2 style={{ fontSize: 14, fontWeight: 600, color: 'var(--ink)' }}>Candidates</h2>
      <p className="muted" style={{ fontSize: 12, margin: '4px 0 18px' }}>
        Add, edit or remove candidate login credentials. Each Candidate ID must be unique. Editing a candidate only
        changes the fields you fill in — leave password blank to keep it unchanged.
      </p>

      <div className="card" style={{ marginBottom: 20, overflow: 'hidden' }}>
        <button
          className="btn btn-ghost btn-block"
          style={{ justifyContent: 'space-between', padding: '14px 16px', color: 'var(--ink)', fontWeight: 600 }}
          onClick={() => setBulkOpen((o) => !o)}
        >
          <span>Bulk-generate candidates (for large batches)</span>
          <span>{bulkOpen ? '\u25BC' : '\u203A'}</span>
        </button>
        {bulkOpen && (
          <form
            className="row gap-3 wrap"
            style={{ padding: '0 16px 16px', borderTop: '1px solid var(--line)', alignItems: 'end', paddingTop: 14 }}
            onSubmit={bulkGenerate}
          >
            <div style={{ width: 120 }}>
              <label className="label">How many?</label>
              <input className="input" type="number" min={1} max={5000} value={bulkCount} onChange={(e) => setBulkCount(e.target.value)} />
            </div>
            <div style={{ width: 140 }}>
              <label className="label">ID prefix</label>
              <input className="input" value={bulkPrefix} onChange={(e) => setBulkPrefix(e.target.value)} placeholder="CAND" />
            </div>
            <div style={{ width: 160 }}>
              <label className="label">Name prefix</label>
              <input className="input" value={bulkNamePrefix} onChange={(e) => setBulkNamePrefix(e.target.value)} placeholder="Candidate" />
            </div>
            <div style={{ width: 160 }}>
              <label className="label">Shared password (optional)</label>
              <input
                className="input mono"
                value={bulkPassword}
                onChange={(e) => setBulkPassword(e.target.value)}
                placeholder="auto (4-digit)"
                inputMode="numeric"
              />
            </div>
            <button type="submit" className="btn btn-teal btn-sm" disabled={bulkBusy}>
              {bulkBusy ? 'Generating…' : 'Generate & Download CSV'}
            </button>
            <p className="muted" style={{ fontSize: 11, width: '100%', margin: 0 }}>
              Creates unique IDs like <span className="mono">{(bulkPrefix.trim() || 'CAND').toUpperCase()}0001</span> and unique
              names, but every candidate in this batch shares the <b>same numeric password</b> — leave the password field blank
              to auto-generate a random 4-digit one, or type your own (digits only). Downloads a CSV (Candidate ID, Password,
              Name) immediately — this is the only time the password is shown in plain text, so save that file somewhere safe
              before sharing it with candidates.
            </p>
            {bulkPasswordError && <p className="err">{bulkPasswordError}</p>}
            {bulkDone > 0 && <p className="ok">Generated {bulkDone} candidates — check your downloads.</p>}
            {bulkError && <p className="err">{bulkError}</p>}
          </form>
        )}
      </div>

      <form
        className="card"
        style={{ padding: 16, marginBottom: 20, display: 'grid', gridTemplateColumns: '1fr 1fr 1fr auto', gap: 12, alignItems: 'end' }}
        onSubmit={submit}
      >
        <div>
          <label className="label">Candidate ID</label>
          <input
            className="input"
            value={form.candidateId}
            disabled={!!editingId}
            onChange={(e) => setForm((f) => ({ ...f, candidateId: e.target.value }))}
          />
        </div>
        <div>
          <label className="label">{editingId ? 'New password (optional)' : 'Password'}</label>
          <input className="input" value={form.password} onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))} />
        </div>
        <div>
          <label className="label">Full Name</label>
          <input className="input" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} />
        </div>
        <div className="row gap-2">
          <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
            {editingId ? 'Save' : '+ Add'}
          </button>
          {editingId && (
            <button type="button" className="btn btn-outline btn-sm" onClick={cancelEdit}>
              Cancel
            </button>
          )}
        </div>
        {error && (
          <p className="err" style={{ gridColumn: '1 / -1' }}>
            {error}
          </p>
        )}
      </form>

      {loading ? (
        <p className="muted" style={{ fontSize: 12 }}>
          Loading…
        </p>
      ) : candidates.length === 0 ? (
        <div className="empty">No candidates added yet.</div>
      ) : (
        <>
          <div className="row between" style={{ marginBottom: 10 }}>
            <span className="muted" style={{ fontSize: 12 }}>
              {selected.size > 0 ? `${selected.size} selected` : `${candidates.length} candidates`}
            </span>
            <div className="row gap-2">
              {selected.size > 0 && (
                <button className="btn btn-danger btn-sm" disabled={deleteBusy} onClick={deleteSelected}>
                  Delete selected ({selected.size})
                </button>
              )}
              <button className="btn btn-outline btn-sm" style={{ color: 'var(--red)' }} disabled={deleteBusy} onClick={deleteAll}>
                Delete all
              </button>
            </div>
          </div>
          <div className="card" style={{ overflow: 'hidden' }}>
            <table className="table">
              <thead>
                <tr>
                  <th style={{ width: 32 }}>
                    <input type="checkbox" checked={allSelected} onChange={toggleAll} />
                  </th>
                  <th>Candidate ID</th>
                  <th>Name</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {candidates.map((c) => (
                  <tr key={c.candidateId}>
                    <td>
                      <input type="checkbox" checked={selected.has(c.candidateId)} onChange={() => toggleOne(c.candidateId)} />
                    </td>
                    <td className="mono">{c.candidateId}</td>
                    <td>{c.name}</td>
                    <td style={{ textAlign: 'right' }}>
                      <button className="icon-btn" onClick={() => startEdit(c)}>
                        &#9998;
                      </button>
                      <button className="icon-btn" style={{ color: 'var(--red)' }} onClick={() => remove(c.candidateId)}>
                        &#128465;
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
