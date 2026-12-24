import { useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../api/client';
import type { ExamSettings } from '../types';
import { TopBar } from './TopBar';

const POLL_INTERVAL_MS = 5000;

export default function Instructions({ onBack, onStart }: { onBack: () => void; onStart: () => void }) {
  const [settings, setSettings] = useState<ExamSettings | null>(null);
  const [questionCount, setQuestionCount] = useState<number | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [error, setError] = useState('');
  const [starting, setStarting] = useState(false);
  const pollRef = useRef<number | null>(null);

  useEffect(() => {
    api.get<ExamSettings>('/settings').then(setSettings).catch(() => {});
    api.get<{ questionCount: number }>('/exam/summary').then((r) => setQuestionCount(r.questionCount)).catch(() => {});
  }, []);

  // Poll publish status while waiting, so "Start Test" activates on its own the
  // moment the admin publishes — no manual refresh needed. Stops polling once
  // published (nothing left to wait for).
  useEffect(() => {
    if (settings?.published) {
      if (pollRef.current) window.clearInterval(pollRef.current);
      return;
    }
    pollRef.current = window.setInterval(() => {
      api.get<ExamSettings>('/settings').then(setSettings).catch(() => {});
    }, POLL_INTERVAL_MS);
    return () => {
      if (pollRef.current) window.clearInterval(pollRef.current);
    };
  }, [settings?.published]);

  // presence heartbeat so the admin's live monitor knows this candidate is here,
  // independent of the publish-status poll above (keeps going even after publish)
  useEffect(() => {
    api.put('/exam/heartbeat').catch(() => {});
    const id = window.setInterval(() => {
      api.put('/exam/heartbeat').catch(() => {});
    }, 20000);
    return () => window.clearInterval(id);
  }, []);

  const rules = settings
    ? [
        'This is a timed examination. The countdown timer is displayed at all times during the test.',
        'The test will auto-submit automatically when the time expires — save your answers well before time runs out.',
        `Marking scheme: +${settings.marksCorrect} for each correct answer${
          settings.marksNegative > 0 ? `, -${settings.marksNegative} for each incorrect answer` : ', no negative marking'
        }.`,
        'The exam will run in full-screen mode. Exiting full-screen, switching tabs, or minimizing the window is recorded as a violation.',
        `Repeated violations (more than ${settings.maxViolations}) will auto-submit your test immediately.`,
        'Do not refresh, close, or navigate away from this browser tab during the exam.',
        'Each question has exactly one correct option. Select an option to answer it.',
        'Use "Save & Next" to record your answer and move on, or "Mark for Review" to flag a question and revisit it later.',
        'You can navigate freely between sections and questions using the panel on the right.',
        'Your answers are saved automatically as you go — if your connection drops, reopen this page and your progress will still be there.',
        'You can only submit once 1 minute of exam time remains — until then, use the remaining time; it will still auto-submit if time runs out.',
        'Once submitted, answers cannot be changed.',
      ]
    : [];

  async function handleStart() {
    setError('');
    setStarting(true);
    // must be requested inside the click's own call stack, or browsers silently refuse it
    const el = document.documentElement as HTMLElement & { requestFullscreen?: () => Promise<void> };
    if (el.requestFullscreen) el.requestFullscreen().catch(() => {});
    try {
      await api.post('/exam/start');
      onStart();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not start the exam. Please try again.');
    } finally {
      setStarting(false);
    }
  }

  const canStart = agreed && !!settings?.published;

  return (
    <>
      <TopBar title="Instructions" />
      <div className="center-wrap" style={{ alignItems: 'flex-start', paddingTop: 40 }}>
        <div className="maxw-xl">
          <button className="btn btn-ghost btn-sm" style={{ paddingLeft: 0, marginBottom: 16 }} onClick={onBack}>
            &#8249; Back to dashboard
          </button>
          <div className="card" style={{ padding: 28 }}>
            <h2 className="serif" style={{ fontSize: 20, fontWeight: 600, color: 'var(--ink)' }}>
              {settings?.examTitle ?? 'Loading…'}
            </h2>
            <p className="muted" style={{ fontSize: 12, margin: '4px 0 20px' }}>
              {questionCount ?? '—'} questions &middot; {settings?.timerMinutes ?? '—'} minutes &middot; Multiple choice
            </p>

            {settings?.instructionsImageUrl && (
              <img
                src={settings.instructionsImageUrl}
                alt="Exam instructions"
                style={{ maxWidth: '100%', maxHeight: 320, borderRadius: 8, border: '1px solid var(--line)', marginBottom: 20 }}
              />
            )}

            <ul style={{ listStyle: 'none', padding: 0, margin: '0 0 20px' }}>
              {rules.map((r, i) => (
                <li key={i} className="row gap-3" style={{ alignItems: 'flex-start', marginBottom: 10, fontSize: 14 }}>
                  <span className="instr-num">{String(i + 1).padStart(2, '0')}</span>
                  <span>{r}</span>
                </li>
              ))}
              {settings?.instructions?.trim() && (
                <li
                  className="row gap-3"
                  style={{ alignItems: 'flex-start', paddingTop: 10, borderTop: '1px solid var(--line)', fontSize: 14 }}
                >
                  <span className="instr-num">&bull;</span>
                  <span style={{ whiteSpace: 'pre-wrap' }}>{settings.instructions}</span>
                </li>
              )}
            </ul>

            <label className="checkline" style={{ marginBottom: 12 }}>
              <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} style={{ marginTop: 2 }} />
              <span>I have read and understood the instructions above, and I am ready to begin the test.</span>
            </label>

            {settings && !settings.published && (
              <div
                className="row gap-2"
                style={{
                  padding: '10px 12px',
                  borderRadius: 8,
                  background: 'var(--amber-soft)',
                  color: 'var(--amber)',
                  fontSize: 12,
                  marginBottom: 12,
                  alignItems: 'center',
                }}
              >
                <span
                  className="mono"
                  style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 999, background: 'var(--amber)' }}
                />
                Waiting for the administrator to publish the exam — this page checks automatically, no need to
                refresh. "Start Test" will activate the moment it's published.
              </div>
            )}

            {error && (
              <p className="err" style={{ marginBottom: 8 }}>
                {error}
              </p>
            )}
            <button className="btn btn-danger btn-block" disabled={!canStart || starting} onClick={handleStart}>
              {starting ? 'Starting…' : settings && !settings.published ? 'Waiting for exam to be published…' : 'Start Test'}
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
