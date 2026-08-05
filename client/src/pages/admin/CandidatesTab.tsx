import { useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../../api/client';
import type { CandidateSummary, CandidateListParseResult } from '../../types';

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

  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [importPassword, setImportPassword] = useState('');
  const [importPreview, setImportPreview] = useState<CandidateListParseResult | null>(null);
  const [importBusy, setImportBusy] = useState(false);
  const [importError, setImportError] = useState('');
  const [importDone, setImportDone] = useState(0);
  const importFileRef = useRef<HTMLInputElement>(null);

  const [resetOpen, setResetOpen] = useState(false);
  const [resetScope, setResetScope] = useState<'selected' | 'all'>('selected');
  const [resetPassword, setResetPassword] = useState('');
  const [resetBusy, setResetBusy] = useState(false);
  const [resetError, setResetError] = useState('');
  const [resetDone, setResetDone] = useState(0);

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

  async function handleImportFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setImportText(text);
    setImportPreview(null);
    if (importFileRef.current) importFileRef.current.value = '';
  }

  async function runImportParse() {
    if (!importText.trim()) return;
    setImportError('');
    try {
      const result = await api.post<CandidateListParseResult>('/candidates/import-list/parse', { text: importText });
      setImportPreview(result);
    } catch (err) {
      setImportError(err instanceof ApiError ? err.message : 'Could not parse that list.');
    }
  }

  async function confirmImportList() {
    if (!importPreview || importPreview.parsed.length === 0) return;
    if (importPassword.trim() && !/^\d+$/.test(importPassword.trim())) {
      setImportError('Password must be numeric only (digits 0-9), or leave blank to auto-generate one.');
      return;
    }
    setImportBusy(true);
    setImportError('');
    try {
      await api.downloadPost('/candidates/import-list/commit', {
        rows: importPreview.parsed,
        password: importPassword.trim() || undefined,
      });
      setImportDone(importPreview.parsed.length);
      setTimeout(() => setImportDone(0), 4000);
      setImportText('');
      setImportPreview(null);
      load();
    } catch (err) {
      setImportError(err instanceof ApiError ? err.message : 'Could not import candidates.');
    } finally {
      setImportBusy(false);
    }
  }

  async function runResetRound() {
    setResetError('');
    if (resetPassword.trim() && !/^\d+$/.test(resetPassword.trim())) {
      setResetError('Password must be numeric only (digits 0-9), or leave blank to auto-generate one.');
      return;
    }
    const targetIds = resetScope === 'selected' ? Array.from(selected) : undefined;
    if (resetScope === 'selected' && (!targetIds || targetIds.length === 0)) {
      setResetError('Select at least one candidate below, or choose "All candidates".');
      return;
    }
    const count = resetScope === 'selected' ? (targetIds?.length ?? 0) : candidates.length;
    if (!confirm(`Reset ${resetScope === 'all' ? 'ALL ' + count : count} candidate(s) for a new paper? Their current in-progress exam state will be cleared and they'll get a new password. Make sure you've downloaded the results report for the current paper first if you need to keep those scores.`)) {
      return;
    }
    setResetBusy(true);
    try {
      await api.downloadPost('/candidates/reset-round', {
        candidateIds: targetIds,
        password: resetPassword.trim() || undefined,
      });
      setResetDone(count);
      setTimeout(() => setResetDone(0), 4000);
      load();
    } catch (err) {
      setResetError(err instanceof ApiError ? err.message : 'Could not reset candidates.');
    } finally {
      setResetBusy(false);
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

      <div className="card" style={{ marginBottom: 20, overflow: 'hidden' }}>
        <button
          className="btn btn-ghost btn-block"
          style={{ justifyContent: 'space-between', padding: '14px 16px', color: 'var(--ink)', fontWeight: 600 }}
          onClick={() => setImportOpen((o) => !o)}
        >
          <span>Import candidates from a list (client-supplied IDs)</span>
          <span>{importOpen ? '\u25BC' : '\u203A'}</span>
        </button>
        {importOpen && (
          <div style={{ padding: '0 16px 16px', borderTop: '1px solid var(--line)', paddingTop: 14 }}>
            <p className="muted" style={{ fontSize: 12, marginBottom: 10 }}>
              If your client already gives you a unique ID (or date of birth used as an ID) per student, upload or
              paste that list here instead of auto-generating IDs — the exact IDs and names you provide are used,
              and every candidate in this batch shares one password. One row per candidate: <span className="mono">ID,Name</span>{' '}
              (a header row is detected and skipped automatically; pasting straight from Excel also works).
            </p>
            <input ref={importFileRef} type="file" accept=".csv,.txt" onChange={handleImportFile} style={{ fontSize: 12, marginBottom: 8 }} />
            <textarea
              className="input mono"
              rows={6}
              value={importText}
              onChange={(e) => {
                setImportText(e.target.value);
                setImportPreview(null);
              }}
              placeholder={'ID,Name\nSTU2024001,Aisha Verma\nSTU2024002,Rohit Sharma'}
              style={{ fontSize: 12, marginBottom: 10 }}
            />
            <div className="row gap-3 wrap" style={{ marginBottom: 10, alignItems: 'end' }}>
              <button type="button" className="btn btn-primary btn-sm" disabled={!importText.trim()} onClick={runImportParse}>
                Preview list
              </button>
              <div style={{ width: 160 }}>
                <label className="label">Shared password (optional)</label>
                <input
                  className="input mono"
                  value={importPassword}
                  onChange={(e) => setImportPassword(e.target.value)}
                  placeholder="auto (4-digit)"
                  inputMode="numeric"
                />
              </div>
              {importPreview && (
                <span className="muted" style={{ fontSize: 12, color: importPreview.errors.length ? 'var(--amber)' : 'var(--teal)' }}>
                  {importPreview.parsed.length} candidate(s) parsed
                  {importPreview.errors.length ? `, ${importPreview.errors.length} issue(s)` : ''}
                </span>
              )}
            </div>
            {importPreview && importPreview.errors.length > 0 && (
              <ul style={{ fontSize: 11, color: 'var(--amber)', margin: '0 0 10px', paddingLeft: 16 }}>
                {importPreview.errors.map((er, i) => (
                  <li key={i}>{er}</li>
                ))}
              </ul>
            )}
            {importPreview && importPreview.parsed.length > 0 && (
              <>
                <div style={{ maxHeight: 160, overflowY: 'auto', marginBottom: 10 }}>
                  {importPreview.parsed.slice(0, 50).map((r, i) => (
                    <div
                      key={i}
                      style={{ fontSize: 12, background: 'var(--paper-dim)', color: 'var(--ink)', padding: '6px 10px', borderRadius: 6, marginBottom: 4 }}
                    >
                      <span className="mono">{r.candidateId}</span> — {r.name}
                    </div>
                  ))}
                  {importPreview.parsed.length > 50 && (
                    <p className="muted" style={{ fontSize: 11 }}>
                      …and {importPreview.parsed.length - 50} more
                    </p>
                  )}
                </div>
                <button className="btn btn-teal btn-sm" disabled={importBusy} onClick={confirmImportList}>
                  {importBusy ? 'Importing…' : `Import ${importPreview.parsed.length} candidate(s) & Download CSV`}
                </button>
              </>
            )}
            {importDone > 0 && (
              <p className="ok" style={{ marginTop: 8 }}>
                Imported {importDone} candidates — check your downloads.
              </p>
            )}
            {importError && (
              <p className="err" style={{ marginTop: 8 }}>
                {importError}
              </p>
            )}
          </div>
        )}
      </div>

      <div className="card" style={{ marginBottom: 20, overflow: 'hidden' }}>
        <button
          className="btn btn-ghost btn-block"
          style={{ justifyContent: 'space-between', padding: '14px 16px', color: 'var(--ink)', fontWeight: 600 }}
          onClick={() => setResetOpen((o) => !o)}
        >
          <span>Reset candidates for a new paper (same IDs, new password)</span>
          <span>{resetOpen ? '\u25BC' : '\u203A'}</span>
        </button>
        {resetOpen && (
          <div style={{ padding: '0 16px 16px', borderTop: '1px solid var(--line)', paddingTop: 14 }}>
            <p className="muted" style={{ fontSize: 12, marginBottom: 10 }}>
              For a second paper with the same candidates: this keeps every Candidate ID exactly as-is, clears their
              in-progress exam state so they can start fresh, and issues a new shared password. Swap in the new
              paper's questions separately (Questions tab).
            </p>
            <div
              style={{
                padding: '10px 12px',
                borderRadius: 8,
                background: 'var(--amber-soft)',
                color: 'var(--amber)',
                fontSize: 12,
                marginBottom: 12,
              }}
            >
              Each candidate's current score stays visible in Results until they submit the new paper — at that
              point it's replaced by the new score. If you need to keep the current paper's results, download the
              report (Results tab) before resetting.
            </div>
            <div className="row gap-3 wrap" style={{ marginBottom: 10, alignItems: 'end' }}>
              <div>
                <label className="label">Apply to</label>
                <select className="input" value={resetScope} onChange={(e) => setResetScope(e.target.value as 'selected' | 'all')}>
                  <option value="selected">Only selected below ({selected.size})</option>
                  <option value="all">All candidates ({candidates.length})</option>
                </select>
              </div>
              <div style={{ width: 160 }}>
                <label className="label">New shared password (optional)</label>
                <input
                  className="input mono"
                  value={resetPassword}
                  onChange={(e) => setResetPassword(e.target.value)}
                  placeholder="auto (4-digit)"
                  inputMode="numeric"
                />
              </div>
              <button type="button" className="btn btn-danger btn-sm" disabled={resetBusy} onClick={runResetRound}>
                {resetBusy ? 'Resetting…' : 'Reset & Download New Passwords'}
              </button>
            </div>
            {resetDone > 0 && (
              <p className="ok" style={{ marginTop: 4 }}>
                Reset {resetDone} candidates — check your downloads for the new passwords.
              </p>
            )}
            {resetError && (
              <p className="err" style={{ marginTop: 4 }}>
                {resetError}
              </p>
            )}
          </div>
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
