import { useEffect, useState } from 'react';
import { api, ApiError } from '../../api/client';
import type { ExamSettings, ResultSummary } from '../../types';

export default function ResultsTab() {
  const [rows, setRows] = useState<ResultSummary[] | null>(null);
  const [settings, setSettings] = useState<ExamSettings | null>(null);
  const [exportBusy, setExportBusy] = useState(false);
  const [exportError, setExportError] = useState('');
  const [zipBusy, setZipBusy] = useState(false);
  const [zipError, setZipError] = useState('');

  useEffect(() => {
    api.get<ResultSummary[]>('/results').then(setRows);
    api.get<ExamSettings>('/settings').then(setSettings);
  }, []);

  async function downloadReport() {
    setExportBusy(true);
    setExportError('');
    try {
      await api.downloadGet('/results/export');
    } catch (err) {
      setExportError(err instanceof ApiError ? err.message : 'Could not generate the report.');
    } finally {
      setExportBusy(false);
    }
  }

  async function downloadZip() {
    setZipBusy(true);
    setZipError('');
    try {
      await api.downloadGet('/results/export-zip');
    } catch (err) {
      setZipError(err instanceof ApiError ? err.message : 'Could not generate the ZIP of PDFs.');
    } finally {
      setZipBusy(false);
    }
  }

  const marksCorrect = settings?.marksCorrect ?? 1;

  return (
    <div>
      <div className="row between" style={{ marginBottom: 4 }}>
        <h2 style={{ fontSize: 14, fontWeight: 600, color: 'var(--ink)' }}>Results</h2>
        {rows && rows.length > 0 && (
          <div className="row gap-2 wrap">
            <button className="btn btn-outline btn-sm" disabled={zipBusy} onClick={downloadZip}>
              {zipBusy ? 'Preparing…' : 'Download every result (ZIP of PDFs)'}
            </button>
            <button className="btn btn-primary btn-sm" disabled={exportBusy} onClick={downloadReport}>
              {exportBusy ? 'Preparing…' : 'Download full report (CSV)'}
            </button>
          </div>
        )}
      </div>
      <p className="muted" style={{ fontSize: 12, margin: '4px 0 18px' }}>
        Submissions from all candidates who have completed the test. The full report includes Attempted, Correct,
        Incorrect, Negative Marks Deducted, and Total Marks for every candidate, plus a per-section breakdown —
        ready to send to a coaching institute. The ZIP download gives you one PDF per candidate with their score
        and a full question-by-question answer review (which they attempted, which were correct/wrong) — the same
        thing each candidate sees on their own Results page. Each candidate can also see this from their own login.
      </p>
      {exportError && (
        <p className="err" style={{ marginBottom: 12 }}>
          {exportError}
        </p>
      )}
      {zipError && (
        <p className="err" style={{ marginBottom: 12 }}>
          {zipError}
        </p>
      )}
      {rows === null ? (
        <p className="muted" style={{ fontSize: 12 }}>
          Loading…
        </p>
      ) : rows.length === 0 ? (
        <div className="empty">No submissions yet.</div>
      ) : (
        <div className="card" style={{ overflow: 'hidden' }}>
          <table className="table">
            <thead>
              <tr>
                <th>Candidate</th>
                <th>ID</th>
                <th>Marks</th>
                <th>%</th>
                <th>Submitted</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const maxPossible = r.total * marksCorrect;
                const pct = maxPossible > 0 ? Math.round((r.score / maxPossible) * 100) : 0;
                return (
                  <tr key={r.candidateId}>
                    <td>{r.candidateName}</td>
                    <td className="mono">{r.candidateId}</td>
                    <td>
                      {r.score} / {maxPossible}
                    </td>
                    <td>{pct}%</td>
                    <td>{new Date(r.submittedAt).toLocaleString()}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
