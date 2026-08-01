import { useEffect, useState } from 'react';
import { api, ApiError } from '../../api/client';
import type { ResultSummary } from '../../types';

export default function ResultsTab() {
  const [rows, setRows] = useState<ResultSummary[] | null>(null);
  const [exportBusy, setExportBusy] = useState(false);
  const [exportError, setExportError] = useState('');

  useEffect(() => {
    api.get<ResultSummary[]>('/results').then(setRows);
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

  return (
    <div>
      <div className="row between" style={{ marginBottom: 4 }}>
        <h2 style={{ fontSize: 14, fontWeight: 600, color: 'var(--ink)' }}>Results</h2>
        {rows && rows.length > 0 && (
          <button className="btn btn-primary btn-sm" disabled={exportBusy} onClick={downloadReport}>
            {exportBusy ? 'Preparing…' : 'Download full report (CSV)'}
          </button>
        )}
      </div>
      <p className="muted" style={{ fontSize: 12, margin: '4px 0 18px' }}>
        Submissions from all candidates who have completed the test. The full report includes a per-section
        correct/attempted/total breakdown for every candidate — ready to send to a coaching institute. Each
        candidate can also see their own question-by-question review from their own login.
      </p>
      {exportError && (
        <p className="err" style={{ marginBottom: 12 }}>
          {exportError}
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
                <th>Score</th>
                <th>%</th>
                <th>Submitted</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.candidateId}>
                  <td>{r.candidateName}</td>
                  <td className="mono">{r.candidateId}</td>
                  <td>
                    {r.score} / {r.total}
                  </td>
                  <td>{Math.round((r.score / r.total) * 100)}%</td>
                  <td>{new Date(r.submittedAt).toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
