import { useEffect, useState } from 'react';
import { api, ApiError } from '../../api/client';
import type { Section } from '../../types';

export default function SectionsTab() {
  const [sections, setSections] = useState<Section[]>([]);
  const [loading, setLoading] = useState(true);
  const [newName, setNewName] = useState('');
  const [error, setError] = useState('');
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editingName, setEditingName] = useState('');

  function load() {
    setLoading(true);
    api
      .get<Section[]>('/sections')
      .then(setSections)
      .finally(() => setLoading(false));
  }
  useEffect(load, []);

  async function toggle(section: Section) {
    await api.put(`/sections/${section.id}`, { enabled: !section.enabled });
    load();
  }

  function startRename(section: Section) {
    setEditingId(section.id);
    setEditingName(section.name);
  }
  async function saveRename() {
    if (editingId === null || !editingName.trim()) return;
    await api.put(`/sections/${editingId}`, { name: editingName.trim() });
    setEditingId(null);
    load();
  }

  async function addSection(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (!newName.trim()) return;
    try {
      await api.post('/sections', { name: newName.trim() });
      setNewName('');
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not add section.');
    }
  }

  async function remove(section: Section) {
    if (!confirm(`Remove section "${section.name}"?`)) return;
    try {
      await api.del(`/sections/${section.id}`);
      load();
    } catch (err) {
      alert(err instanceof ApiError ? err.message : 'Could not remove section.');
    }
  }

  return (
    <div className="maxw-md">
      <h2 style={{ fontSize: 14, fontWeight: 600, color: 'var(--ink)' }}>Sections</h2>
      <p className="muted" style={{ fontSize: 12, margin: '4px 0 18px' }}>
        Section 1, 2, 3, 4 map to Mathematics, Physics, Chemistry and Biology by default — rename or disable any of
        them. Disabled sections (and their questions) are hidden from candidates entirely. Only sections that
        actually have at least one question show as tabs during the exam.
      </p>

      {loading ? (
        <p className="muted" style={{ fontSize: 12 }}>
          Loading…
        </p>
      ) : (
        <div className="card" style={{ overflow: 'hidden', marginBottom: 20 }}>
          {sections.map((sec, i) => (
            <div
              key={sec.id}
              className="row between"
              style={{ padding: '12px 16px', borderTop: i > 0 ? '1px solid var(--line)' : 'none' }}
            >
              {editingId === sec.id ? (
                <input
                  className="input"
                  value={editingName}
                  onChange={(e) => setEditingName(e.target.value)}
                  onBlur={saveRename}
                  onKeyDown={(e) => e.key === 'Enter' && saveRename()}
                  autoFocus
                  style={{ maxWidth: 220 }}
                />
              ) : (
                <span
                  style={{ fontSize: 14, fontWeight: 500, color: sec.enabled ? 'var(--ink)' : 'var(--slate)', cursor: 'pointer' }}
                  onClick={() => startRename(sec)}
                  title="Click to rename"
                >
                  Section {i + 1} &mdash; {sec.name}
                </span>
              )}
              <div className="row gap-2" style={{ alignItems: 'center' }}>
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    fontSize: 12,
                    fontWeight: 600,
                    color: sec.enabled ? 'var(--teal)' : 'var(--red)',
                  }}
                >
                  <span
                    style={{
                      width: 8,
                      height: 8,
                      borderRadius: 999,
                      background: sec.enabled ? 'var(--teal)' : 'var(--red)',
                      display: 'inline-block',
                    }}
                  />
                  {sec.enabled ? 'Visible to candidates' : 'Hidden from candidates'}
                </span>
                <button
                  className="btn btn-sm btn-outline"
                  onClick={() => toggle(sec)}
                >
                  {sec.enabled ? 'Hide this section' : 'Show this section'}
                </button>
                <button className="icon-btn" style={{ color: 'var(--red)' }} onClick={() => remove(sec)}>
                  &#128465;
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <form className="card row gap-2" style={{ padding: 16 }} onSubmit={addSection}>
        <input className="input" placeholder="New section name" value={newName} onChange={(e) => setNewName(e.target.value)} />
        <button type="submit" className="btn btn-primary btn-sm">
          + Add
        </button>
      </form>
      {error && (
        <p className="err" style={{ marginTop: 8 }}>
          {error}
        </p>
      )}
    </div>
  );
}
