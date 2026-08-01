import { useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { ApiError } from '../api/client';

export default function AdminLogin({ onBack }: { onBack: () => void }) {
  const { loginAdmin } = useAuth();
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      await loginAdmin(password);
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
          Admin Login
        </h2>
        <p className="muted" style={{ fontSize: 12, margin: '4px 0 20px' }}>
          Manage candidates, questions and exam settings.
        </p>
        <label className="label">Admin password</label>
        <input
          className="input"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoFocus
          style={{ marginBottom: 6 }}
        />
        <p className="err">{error}</p>
        <button type="submit" className="btn btn-primary btn-block" disabled={busy || !password}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
    </div>
  );
}
