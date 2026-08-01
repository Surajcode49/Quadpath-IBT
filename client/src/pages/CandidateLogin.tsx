import { useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { ApiError } from '../api/client';

export default function CandidateLogin({ onBack, onSuccess }: { onBack: () => void; onSuccess: () => void }) {
  const { loginCandidate } = useAuth();
  const [candidateId, setCandidateId] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      await loginCandidate(candidateId, password);
      onSuccess();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="center-wrap">
      <form className="maxw-sm" onSubmit={submit}>
        <button type="button" className="btn btn-ghost btn-sm" style={{ paddingLeft: 0, marginBottom: 18 }} onClick={onBack}>
          &#8249; Back
        </button>
        <h2 className="serif" style={{ fontSize: 20, fontWeight: 600, color: 'var(--ink)' }}>
          Candidate Login
        </h2>
        <p className="muted" style={{ fontSize: 12, margin: '4px 0 20px' }}>
          Enter the credentials issued to you for this examination.
        </p>
        <label className="label">Candidate ID</label>
        <input
          className="input"
          value={candidateId}
          onChange={(e) => setCandidateId(e.target.value)}
          placeholder="e.g. DEMO001"
          autoFocus
          style={{ marginBottom: 14 }}
        />
        <label className="label">Password</label>
        <input
          className="input"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          style={{ marginBottom: 6 }}
        />
        <p className="err">{error}</p>
        <button type="submit" className="btn btn-primary btn-block" disabled={busy || !candidateId || !password}>
          {busy ? 'Signing in…' : <>&#8594; Login to Exam</>}
        </button>
        <p className="muted" style={{ fontSize: 11, textAlign: 'center', marginTop: 14 }}>
          Demo login: <span className="mono">DEMO001</span> / <span className="mono">test1234</span>
        </p>
      </form>
    </div>
  );
}
