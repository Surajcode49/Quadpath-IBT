import { useState } from 'react';
import { api } from '../../api/client';
import { QImage } from '../../components';
// the PDF reader is large, so it is only downloaded when the admin actually imports
import type { CutQuestion } from '../../lib/pdfImport';
import type { Question, Section } from '../../types';

interface Paper {
  fileName: string;
  sectionId: number;
  questions: CutQuestion[];
  errors: string[];
  done: boolean;
}

/** picks the section whose name appears in the file name, e.g. "PHYSICS_..." -> Physics */
function guessSection(fileName: string, sections: Section[]): number {
  const name = fileName.toLowerCase();
  const hit = sections.find((s) => name.includes(s.name.toLowerCase().slice(0, 4)));
  return (hit ?? sections[0]).id;
}

async function upload(blob: Blob): Promise<string> {
  const form = new FormData();
  form.append('image', blob, 'pdf_cut.png');
  return (await api.postForm<{ imageUrl: string }>('/questions/upload-image', form)).imageUrl;
}

export default function AutoImport({
  sections,
  questions,
  onImported,
}: {
  sections: Section[];
  questions: Question[];
  onImported: () => void;
}) {
  const [papers, setPapers] = useState<Paper[]>([]);
  const [replace, setReplace] = useState(true);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function choose(e: React.ChangeEvent<HTMLInputElement>) {
    const input = e.target;
    const files = Array.from(input.files ?? []).sort((a, b) => a.name.localeCompare(b.name));
    if (files.length === 0 || sections.length === 0) return;
    setBusy(true);
    setError('');
    setPapers([]);
    const read: Paper[] = [];
    for (const file of files) {
      const base = { fileName: file.name, sectionId: guessSection(file.name, sections), done: false };
      try {
        const { readPaper } = await import('../../lib/pdfImport');
        const result = await readPaper(file, (m) => setStatus(`${file.name}: ${m}`));
        read.push({ ...base, ...result });
      } catch (err) {
        read.push({ ...base, questions: [], errors: [`Could not open this PDF: ${(err as Error).message}`] });
      }
    }
    // keep the paper's own numbering order (1-45, 46-90, ...)
    read.sort((a, b) => (a.questions[0]?.number ?? 1e9) - (b.questions[0]?.number ?? 1e9));
    setPapers(read);
    setStatus('');
    setBusy(false);
    input.value = '';
  }

  async function importAll() {
    setBusy(true);
    setError('');
    const cleared = new Set<number>();
    try {
      for (let p = 0; p < papers.length; p++) {
        const paper = papers[p];
        if (paper.done || paper.questions.length === 0) continue;
        const payload = [];
        for (let i = 0; i < paper.questions.length; i++) {
          setStatus(`${paper.fileName}: saving question ${i + 1} of ${paper.questions.length}`);
          const q = paper.questions[i];
          const optionImages: (string | null)[] = [];
          for (const o of q.options) optionImages.push(o ? await upload(o.image) : null);
          payload.push({ text: q.text, imageUrl: await upload(q.image), options: ['', '', '', ''], optionImages, correct: q.correct });
        }
        await api.post('/questions/import/commit', {
          questions: payload,
          sectionId: paper.sectionId,
          // two files for one section: only the first one clears it
          replace: replace && !cleared.has(paper.sectionId),
        });
        cleared.add(paper.sectionId);
        setPapers((all) => all.map((x, k) => (k === p ? { ...x, done: true } : x)));
      }
      onImported();
    } catch (err) {
      setError(`${(err as Error).message} Nothing from this file was saved; press Import again.`);
    } finally {
      setStatus('');
      setBusy(false);
    }
  }

  const pending = papers.filter((p) => !p.done).reduce((n, p) => n + p.questions.length, 0);
  const saved = papers.filter((p) => p.done).reduce((n, p) => n + p.questions.length, 0);

  return (
    <div className="card" style={{ marginBottom: 20, padding: 16, border: '2px solid var(--teal)' }}>
      <p style={{ fontWeight: 600, color: 'var(--ink)' }}>Automatic import from PDF (equations, diagrams, picture options)</p>
      <p className="muted" style={{ fontSize: 12, margin: '6px 0 10px' }}>
        Choose one or more question papers. Each question and option is copied exactly as printed, and the correct
        option is read from its "Answer:" line.
      </p>
      <input type="file" accept=".pdf" multiple disabled={busy || sections.length === 0} onChange={choose} style={{ fontSize: 13 }} />
      {status && <p className="muted" style={{ fontSize: 12, marginTop: 8 }}>{status}…</p>}
      {error && <p className="err" style={{ marginTop: 8 }}>{error}</p>}

      {papers.flatMap((paper) => [
        ...paper.errors.map((e) => `${paper.fileName}: ${e}`),
        ...paper.questions.flatMap((q) => q.warnings.map((w) => `${paper.fileName}, Q${q.number ?? '?'}: ${w}`)),
      ]).map((note) => (
        <p key={note} className="err" style={{ marginTop: 6 }}>⚠ {note}</p>
      ))}

      {papers.map((paper, p) => (
        <details key={paper.fileName} style={{ marginTop: 12 }}>
          <summary style={{ cursor: 'pointer', fontSize: 13 }}>
            <b>{paper.fileName}</b>: {paper.questions.length} questions
            {paper.done ? ' (saved)' : ''}
            {paper.questions.some((q) => q.warnings.length) || paper.errors.length ? ' ⚠ check the notes inside' : ''}
          </summary>
          <div style={{ maxHeight: 420, overflow: 'auto', marginTop: 8 }}>
            {paper.questions.map((q, i) => (
              <div key={i} style={{ borderTop: '1px solid var(--line)', padding: '10px 0' }}>
                <p style={{ fontSize: 12, fontWeight: 600 }}>
                  Q{q.number ?? i + 1} · correct answer {String.fromCharCode(65 + q.correct)}
                </p>
                {q.warnings.map((w) => (
                  <p key={w} style={{ fontSize: 12, color: 'var(--amber)' }}>⚠ {w}</p>
                ))}
                <QImage src={q.imageUrl} alt={`Question ${q.number}`} />
                {q.options.map((o, k) =>
                  o ? (
                    <div key={k} className="row gap-2" style={{ marginTop: 4, background: k === q.correct ? 'var(--teal-soft)' : undefined }}>
                      <b style={{ fontSize: 12 }}>{String.fromCharCode(65 + k)}</b>
                      <QImage src={o.url} alt="" />
                    </div>
                  ) : null
                )}
              </div>
            ))}
          </div>
        </details>
      ))}

      {papers.map((paper, p) =>
        paper.done || paper.questions.length === 0 ? null : (
          <div key={paper.fileName} className="row gap-2 wrap" style={{ marginTop: 8, fontSize: 12 }}>
            <span>{paper.fileName} goes into</span>
            <select
              className="input"
              style={{ width: 160 }}
              value={paper.sectionId}
              onChange={(e) => setPapers((all) => all.map((x, k) => (k === p ? { ...x, sectionId: Number(e.target.value) } : x)))}
            >
              {sections.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({questions.filter((q) => q.sectionId === s.id).length} now)
                </option>
              ))}
            </select>
          </div>
        )
      )}

      {pending > 0 && (
        <>
          <label className="checkline" style={{ fontSize: 12, marginTop: 10 }}>
            <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} />
            <span>Replace the questions already in these sections (avoids duplicates and old sample questions)</span>
          </label>
          <button className="btn btn-teal" style={{ marginTop: 10 }} disabled={busy} onClick={importAll}>
            {busy ? 'Working…' : `Import all ${pending} questions`}
          </button>
        </>
      )}
      {saved > 0 && !busy && <p className="ok" style={{ marginTop: 8 }}>Saved {saved} questions.</p>}
    </div>
  );
}
