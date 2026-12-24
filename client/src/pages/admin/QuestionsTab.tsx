import { useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../../api/client';
import { QImage } from '../../components';
import AutoImport from './AutoImport';
import type { ImportParseResult, ParsedImportQuestion, Question, Section } from '../../types';

interface FormState {
  text: string;
  imageUrl: string | null;
  sectionId: number | null;
  options: [string, string, string, string];
  correct: number;
  optionImages: (string | null)[];
}
const EMPTY: FormState = { text: '', imageUrl: null, sectionId: null, options: ['', '', '', ''], correct: 0, optionImages: [null, null, null, null] };

const IMPORT_TEMPLATE = `1. Which planet is known as the Red Planet?
A) Venus
B) Mars
C) Jupiter
D) Saturn
Answer: B

2. What is the capital of Japan?
1. Seoul
2. Beijing
3. Tokyo
4. Bangkok
Answer: 3`;

export default function QuestionsTab() {
  const [questions, setQuestions] = useState<Question[]>([]);
  const [sections, setSections] = useState<Section[]>([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState<FormState>(EMPTY);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [imageBusy, setImageBusy] = useState(false);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);

  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [importSectionId, setImportSectionId] = useState<number | null>(null);
  const [importPreview, setImportPreview] = useState<ImportParseResult | null>(null);
  const [fileStatus, setFileStatus] = useState<{ text: string; ok: boolean } | null>(null);
  const [importBusy, setImportBusy] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [filterSectionId, setFilterSectionId] = useState<number | 'all'>('all');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [deleteBusy, setDeleteBusy] = useState(false);

  function load() {
    setLoading(true);
    Promise.all([api.get<Question[]>('/questions'), api.get<Section[]>('/sections')])
      .then(([qs, secs]) => {
        setQuestions(qs);
        setSections(secs);
        setSelected(new Set());
        setForm((f) => (f.sectionId === null && secs[0] ? { ...f, sectionId: secs[0].id } : f));
        setImportSectionId((s) => s ?? secs[0]?.id ?? null);
      })
      .finally(() => setLoading(false));
  }
  useEffect(load, []);

  function startEdit(q: Question) {
    setEditingId(q.id);
    setForm({
      text: q.text,
      imageUrl: q.imageUrl,
      sectionId: q.sectionId,
      options: [...q.options] as [string, string, string, string],
      correct: q.correct ?? 0,
      optionImages: [...q.optionImages],
    });
    setError('');
    formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  function cancelEdit() {
    setEditingId(null);
    setForm({ ...EMPTY, sectionId: sections[0]?.id ?? null });
    setError('');
  }

  async function uploadImageFile(file: File) {
    setImageBusy(true);
    setError('');
    try {
      const fd = new FormData();
      fd.append('image', file);
      const result = await api.postForm<{ imageUrl: string }>('/questions/upload-image', fd);
      setForm((f) => ({ ...f, imageUrl: result.imageUrl }));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not upload that image.');
    } finally {
      setImageBusy(false);
      if (imageInputRef.current) imageInputRef.current.value = '';
    }
  }

  async function uploadOptionImage(i: number, file: File) {
    setImageBusy(true);
    setError('');
    try {
      const fd = new FormData();
      fd.append('image', file);
      const result = await api.postForm<{ imageUrl: string }>('/questions/upload-image', fd);
      setForm((f) => ({ ...f, optionImages: f.optionImages.map((u, k) => (k === i ? result.imageUrl : u)) }));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not upload that image.');
    } finally {
      setImageBusy(false);
    }
  }

  async function handleImageUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    await uploadImageFile(file);
  }

  async function handleImagePaste(e: React.ClipboardEvent<HTMLDivElement>) {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.type.startsWith('image/')) {
        e.preventDefault();
        const file = item.getAsFile();
        if (file) await uploadImageFile(file);
        return;
      }
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (!form.text.trim() && !form.imageUrl) {
      setError('Provide question text, an image, or both.');
      return;
    }
    const insideImage = !!form.imageUrl && form.options.every((o, i) => !o.trim() && !form.optionImages[i]);
    if (!insideImage && form.options.some((o, i) => !o.trim() && !form.optionImages[i])) {
      setError('Each of the four options needs text or a picture.');
      return;
    }
    setBusy(true);
    try {
      const payload = {
        text: form.text.trim(),
        imageUrl: form.imageUrl,
        sectionId: form.sectionId,
        options: form.options.map((o) => o.trim()),
        correct: form.correct,
        optionImages: form.optionImages,
      };
      if (editingId) await api.put(`/questions/${editingId}`, payload);
      else await api.post('/questions', payload);
      cancelEdit();
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    if (!confirm('Delete this question?')) return;
    await api.del(`/questions/${id}`);
    if (editingId === id) cancelEdit();
    load();
  }

  async function handleDocFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileStatus(null);
    setImportPreview(null);
    const isPdf = /\.pdf$/i.test(file.name);
    const isDocx = /\.docx$/i.test(file.name);
    if (!isPdf && !isDocx) {
      setFileStatus({ text: 'Please upload a .pdf or .docx file.', ok: false });
      return;
    }
    setImportBusy(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const result = await api.postForm<{ text: string }>('/questions/import/extract', fd);
      setImportText(result.text);
      setFileStatus({ text: 'Text extracted. Review it below, then click "Preview parsed questions".', ok: true });
    } catch (err) {
      setFileStatus({
        text: err instanceof ApiError ? err.message : 'Could not read that file. Try pasting the text directly instead.',
        ok: false,
      });
    } finally {
      setImportBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  async function runParse() {
    if (!importText.trim()) return;
    try {
      const result = await api.post<ImportParseResult>('/questions/import/parse', { text: importText });
      setImportPreview(result);
    } catch (err) {
      setFileStatus({ text: err instanceof ApiError ? err.message : 'Could not parse that text.', ok: false });
    }
  }

  async function confirmImport() {
    if (!importPreview || importPreview.parsed.length === 0) return;
    await api.post<{ imported: number }>('/questions/import/commit', {
      questions: importPreview.parsed,
      sectionId: importSectionId,
    });
    setImportText('');
    setImportPreview(null);
    setImportOpen(false);
    setFileStatus(null);
    load();
  }

  function sectionName(id: number | null) {
    return sections.find((s) => s.id === id)?.name ?? 'Unassigned';
  }

  const filteredQuestions = filterSectionId === 'all' ? questions : questions.filter((q) => q.sectionId === filterSectionId);

  function toggleOne(id: string) {
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  function toggleAll() {
    setSelected((s) =>
      s.size === filteredQuestions.length ? new Set() : new Set(filteredQuestions.map((q) => q.id))
    );
  }

  async function deleteSelected() {
    if (selected.size === 0) return;
    if (!confirm(`Delete ${selected.size} selected question(s)? This cannot be undone.`)) return;
    setDeleteBusy(true);
    try {
      await api.post('/questions/bulk-delete', { ids: Array.from(selected) });
      load();
    } finally {
      setDeleteBusy(false);
    }
  }

  async function deleteSection() {
    if (filterSectionId === 'all') return;
    const name = sectionName(filterSectionId);
    const count = filteredQuestions.length;
    if (!confirm(`Delete all ${count} question(s) in ${name}? This cannot be undone.`)) return;
    setDeleteBusy(true);
    try {
      await api.post('/questions/delete-by-section', { sectionId: filterSectionId });
      load();
    } finally {
      setDeleteBusy(false);
    }
  }

  async function deleteAll() {
    if (questions.length === 0) return;
    if (!confirm(`Delete ALL ${questions.length} questions in the bank? This cannot be undone.`)) return;
    if (!confirm('Are you absolutely sure? This clears the entire question bank.')) return;
    setDeleteBusy(true);
    try {
      await api.post('/questions/delete-all', {});
      load();
    } finally {
      setDeleteBusy(false);
    }
  }

  return (
    <div>
      <h2 style={{ fontSize: 14, fontWeight: 600, color: 'var(--ink)' }}>Questions (MCQ)</h2>
      <p className="muted" style={{ fontSize: 12, margin: '4px 0 18px' }}>
        Build the question bank. Assign each question to a section, optionally attach an image, and select the
        correct option.
      </p>

      <AutoImport sections={sections} questions={questions} onImported={load} />

      <div className="card" style={{ marginBottom: 20, overflow: 'hidden' }}>
        <button
          className="btn btn-ghost btn-block"
          style={{ justifyContent: 'space-between', padding: '14px 16px', color: 'var(--ink)', fontWeight: 600 }}
          onClick={() => setImportOpen((o) => !o)}
        >
          <span>Import as plain text (Word doc or pasted text, no equations)</span>
          <span>{importOpen ? '\u25BC' : '\u203A'}</span>
        </button>
        {importOpen && (
          <div style={{ padding: '0 16px 16px', borderTop: '1px solid var(--line)' }}>
            <p className="muted" style={{ fontSize: 12, margin: '12px 0' }}>
              Upload a PDF or .docx file and the text is extracted on the server automatically. <b>For .docx files,
              embedded images are extracted and automatically attached to the correct question too</b> — no manual
              image upload needed. PDFs are text-only (images inside a PDF can't be reliably auto-extracted); a
              diagram/table question in a PDF still imports with its correct answer, just flagged with no text —
              add the description and an image manually afterward for those. Options can be lettered (A/B/C/D) or
              numbered (1/2/3/4) — both are recognized automatically, including mixed within the same document.
              Every question needs an "Answer:" line. Heavy math notation (exponents, square roots) sometimes needs
              a small manual touch-up after import since text extraction doesn't always preserve that formatting.
            </p>
            <pre
              className="mono"
              style={{
                background: 'var(--paper-dim)',
                color: 'var(--slate)',
                fontSize: 11,
                padding: 10,
                borderRadius: 8,
                overflowX: 'auto',
                marginBottom: 12,
              }}
            >
              {IMPORT_TEMPLATE}
            </pre>
            <div className="row gap-3 wrap" style={{ marginBottom: 10, alignItems: 'end' }}>
              <div>
                <label className="label">Import into section</label>
                <select
                  className="input"
                  value={importSectionId ?? ''}
                  onChange={(e) => setImportSectionId(Number(e.target.value))}
                >
                  {sections.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="label">File</label>
                <input ref={fileInputRef} type="file" accept=".pdf,.docx" onChange={handleDocFile} style={{ fontSize: 12 }} />
              </div>
            </div>
            {importBusy && (
              <p className="muted" style={{ fontSize: 12 }}>
                Reading file…
              </p>
            )}
            {fileStatus && (
              <p style={{ fontSize: 12, marginBottom: 10, color: fileStatus.ok ? 'var(--teal)' : 'var(--red)' }}>
                {fileStatus.text}
              </p>
            )}
            <textarea
              className="input mono"
              rows={8}
              value={importText}
              onChange={(e) => {
                setImportText(e.target.value);
                setImportPreview(null);
              }}
              placeholder="Extracted or pasted text will appear here — you can edit it before parsing."
              style={{ fontSize: 12, marginBottom: 10 }}
            />
            <div className="row gap-2" style={{ marginBottom: 10 }}>
              <button className="btn btn-primary btn-sm" disabled={!importText.trim()} onClick={runParse}>
                Preview parsed questions
              </button>
              {importPreview && (
                <span className="muted" style={{ fontSize: 12, color: importPreview.errors.length ? 'var(--amber)' : 'var(--teal)' }}>
                  {importPreview.parsed.length} question(s) parsed
                  {importPreview.errors.length ? `, ${importPreview.errors.length} issue(s)` : ''}
                </span>
              )}
            </div>
            {importPreview && importPreview.errors.length > 0 && (
              <ul style={{ fontSize: 11, color: 'var(--red)', margin: '0 0 10px', paddingLeft: 16 }}>
                {importPreview.errors.map((er, i) => (
                  <li key={i}>{er}</li>
                ))}
              </ul>
            )}
            {importPreview && importPreview.parsed.length > 0 && (
              <>
                <div style={{ maxHeight: 220, overflowY: 'auto', marginBottom: 10 }}>
                  {importPreview.parsed.map((q: ParsedImportQuestion, i: number) => (
                    <div
                      key={i}
                      className="row gap-2"
                      style={{
                        fontSize: 12,
                        background: 'var(--paper-dim)',
                        color: 'var(--ink)',
                        padding: '8px 10px',
                        borderRadius: 6,
                        marginBottom: 6,
                        alignItems: 'center',
                      }}
                    >
                      {q.imageUrl && (
                        <img
                          src={q.imageUrl}
                          alt=""
                          style={{ width: 32, height: 32, objectFit: 'cover', borderRadius: 4, border: '1px solid var(--line)', flexShrink: 0 }}
                        />
                      )}
                      <span style={{ whiteSpace: 'pre-wrap' }}>
                        <span className="mono muted" style={{ marginRight: 6 }}>
                          {i + 1}.
                        </span>
                        {q.text || <em className="muted">(image only)</em>}{' '}
                        <span style={{ color: 'var(--teal)' }}>({String.fromCharCode(65 + q.correct)})</span>
                      </span>
                    </div>
                  ))}
                </div>
                <button className="btn btn-teal btn-sm" onClick={confirmImport}>
                  Add {importPreview.parsed.length} question(s) to {sectionName(importSectionId)}
                </button>
              </>
            )}
          </div>
        )}
      </div>

      <form
        ref={formRef}
        className="card"
        style={{ padding: 16, marginBottom: 20, border: editingId ? '2px solid var(--amber)' : undefined }}
        onSubmit={submit}
      >
        {editingId && (
          <p style={{ fontSize: 12, fontWeight: 600, color: 'var(--amber)', marginBottom: 10 }}>
            Editing question — scroll down to see the option/answer fields, then click "Save question" below.
          </p>
        )}
        <div style={{ marginBottom: 12 }}>
          <label className="label">Question text (optional if an image is attached)</label>
          <textarea
            className="input"
            rows={form.text.includes('\n') ? 5 : 2}
            value={form.text}
            onChange={(e) => setForm((f) => ({ ...f, text: e.target.value }))}
            style={{ fontFamily: 'inherit' }}
          />
        </div>
        <div className="row gap-3 wrap" style={{ marginBottom: 12, alignItems: 'end' }}>
          <div style={{ width: 180 }}>
            <label className="label">Section</label>
            <select
              className="input"
              value={form.sectionId ?? ''}
              onChange={(e) => setForm((f) => ({ ...f, sectionId: Number(e.target.value) }))}
            >
              {sections.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div style={{ marginBottom: 14 }}>
          <label className="label">Question image (optional)</label>
          {form.imageUrl ? (
            <div className="row gap-2" style={{ alignItems: 'center' }}>
              <QImage src={form.imageUrl} alt="Question" style={{ border: '1px solid var(--line)', borderRadius: 6 }} />
              <button type="button" className="btn btn-outline btn-sm" onClick={() => setForm((f) => ({ ...f, imageUrl: null }))}>
                Remove image
              </button>
            </div>
          ) : (
            <div
              tabIndex={0}
              onPaste={handleImagePaste}
              style={{
                border: '1px dashed var(--line)',
                borderRadius: 8,
                padding: '10px 12px',
                background: 'var(--paper-dim)',
              }}
            >
              <input ref={imageInputRef} type="file" accept="image/*" onChange={handleImageUpload} style={{ fontSize: 12 }} />
              <p className="muted" style={{ fontSize: 11, margin: '6px 0 0' }}>
                Or click this box and press Ctrl+V (Cmd+V on Mac) to paste a copied image directly — no need to save
                it as a file first.
              </p>
            </div>
          )}
          {imageBusy && (
            <p className="muted" style={{ fontSize: 12 }}>
              Uploading…
            </p>
          )}
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0 16px' }}>
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="row gap-2" style={{ marginBottom: 8, alignItems: 'flex-start' }}>
              <input
                type="radio"
                name="correctOpt"
                checked={form.correct === i}
                onChange={() => setForm((f) => ({ ...f, correct: i }))}
                title="Mark as correct answer"
                style={{ marginTop: 14 }}
              />
              <div style={{ flex: 1, minWidth: 0 }}>
                <input
                  className="input"
                  value={form.options[i]}
                  onChange={(e) =>
                    setForm((f) => {
                      const options = [...f.options] as [string, string, string, string];
                      options[i] = e.target.value;
                      return { ...f, options };
                    })
                  }
                  onPaste={(e) => {
                    const file = Array.from(e.clipboardData.files).find((x) => x.type.startsWith('image/'));
                    if (file) {
                      e.preventDefault();
                      uploadOptionImage(i, file);
                    }
                  }}
                  placeholder={`Option ${String.fromCharCode(65 + i)} (type, or paste a picture)`}
                />
                {form.optionImages[i] ? (
                  <div className="row gap-2" style={{ marginTop: 4 }}>
                    <QImage src={form.optionImages[i]!} alt="" />
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() => setForm((f) => ({ ...f, optionImages: f.optionImages.map((u, k) => (k === i ? null : u)) }))}
                    >
                      Remove
                    </button>
                  </div>
                ) : (
                  <input
                    type="file"
                    accept="image/*"
                    style={{ fontSize: 11, marginTop: 4 }}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) uploadOptionImage(i, file);
                      e.target.value = '';
                    }}
                  />
                )}
              </div>
            </div>
          ))}
        </div>
        {error && (
          <p className="err" style={{ marginBottom: 4 }}>
            {error}
          </p>
        )}
        <div className="row gap-2" style={{ marginTop: 8 }}>
          <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
            {editingId ? 'Save question' : '+ Add question'}
          </button>
          {editingId && (
            <button type="button" className="btn btn-outline btn-sm" onClick={cancelEdit}>
              Cancel
            </button>
          )}
        </div>
      </form>

      {loading ? (
        <p className="muted" style={{ fontSize: 12 }}>
          Loading…
        </p>
      ) : questions.length === 0 ? (
        <div className="empty">No questions added yet.</div>
      ) : (
        <>
          <div className="row between wrap" style={{ marginBottom: 10, gap: 10 }}>
            <div className="row gap-2" style={{ alignItems: 'center' }}>
              <label className="label" style={{ margin: 0 }}>
                Section:
              </label>
              <select
                className="input"
                style={{ width: 180 }}
                value={filterSectionId}
                onChange={(e) => {
                  setFilterSectionId(e.target.value === 'all' ? 'all' : Number(e.target.value));
                  setSelected(new Set());
                }}
              >
                <option value="all">All sections ({questions.length})</option>
                {sections.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({questions.filter((q) => q.sectionId === s.id).length})
                  </option>
                ))}
              </select>
              <span className="muted" style={{ fontSize: 12 }}>
                {selected.size > 0 ? `${selected.size} selected` : `${filteredQuestions.length} shown`}
              </span>
            </div>
            <div className="row gap-2">
              {selected.size > 0 && (
                <button className="btn btn-danger btn-sm" disabled={deleteBusy} onClick={deleteSelected}>
                  Delete selected ({selected.size})
                </button>
              )}
              {filterSectionId !== 'all' && filteredQuestions.length > 0 && (
                <button className="btn btn-outline btn-sm" style={{ color: 'var(--red)' }} disabled={deleteBusy} onClick={deleteSection}>
                  Delete all in {sectionName(filterSectionId)}
                </button>
              )}
              <button className="btn btn-outline btn-sm" style={{ color: 'var(--red)' }} disabled={deleteBusy} onClick={deleteAll}>
                Delete all
              </button>
            </div>
          </div>
          <label className="checkline" style={{ marginBottom: 10, fontSize: 12 }}>
            <input
              type="checkbox"
              checked={filteredQuestions.length > 0 && selected.size === filteredQuestions.length}
              onChange={toggleAll}
            />
            <span className="muted">Select all shown</span>
          </label>
          <div>
            {filteredQuestions.map((q, idx) => (
              <div key={q.id} className="card row between" style={{ padding: 14, marginBottom: 8, alignItems: 'flex-start', gap: 12 }}>
                <input
                  type="checkbox"
                  checked={selected.has(q.id)}
                  onChange={() => toggleOne(q.id)}
                  style={{ marginTop: 4, flexShrink: 0 }}
                />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <p style={{ fontSize: 14, fontWeight: 500, color: 'var(--ink)', marginBottom: 6, whiteSpace: 'pre-wrap' }}>
                    <span className="mono muted" style={{ marginRight: 6 }}>
                      {idx + 1}.
                    </span>
                    {!q.imageUrl?.includes('/pdf_') && (q.text || <span className="muted">(image only)</span>)}
                  </p>
                  {q.imageUrl && <QImage src={q.imageUrl} alt={q.text} style={{ marginBottom: 8 }} />}
                  <span className="badge" style={{ background: 'var(--paper-dim)', color: 'var(--slate)', marginBottom: 6 }}>
                    {sectionName(q.sectionId)}
                  </span>
                  <div className="row gap-2 wrap" style={{ marginTop: 6 }}>
                    {q.options.map((o, i) => (
                      <span
                        key={i}
                        className="badge"
                        style={{
                          borderRadius: 6,
                          maxWidth: '100%',
                          background: i === q.correct ? 'var(--teal-soft)' : 'var(--paper-dim)',
                          color: i === q.correct ? 'var(--teal)' : 'var(--slate)',
                        }}
                      >
                        {String.fromCharCode(65 + i)}. {q.optionImages[i] ? <QImage src={q.optionImages[i]!} alt="" /> : o}
                      </span>
                    ))}
                  </div>
                </div>
                <div>
                  <button className="icon-btn" onClick={() => startEdit(q)}>
                    &#9998;
                  </button>
                  <button className="icon-btn" style={{ color: 'var(--red)' }} onClick={() => remove(q.id)}>
                    &#128465;
                  </button>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
