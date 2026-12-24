import { useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { api } from '../api/client';
import type { ExamSettings } from '../types';
import { TopBar, LogoutButton } from './TopBar';

export default function Dashboard({ onProceed }: { onProceed: () => void }) {
  const { candidate } = useAuth();
  const [settings, setSettings] = useState<ExamSettings | null>(null);
  const [questionCount, setQuestionCount] = useState<number | null>(null);

  useEffect(() => {
    api.get<ExamSettings>('/settings').then(setSettings).catch(() => {});
    api.get<{ questionCount: number }>('/exam/summary').then((r) => setQuestionCount(r.questionCount)).catch(() => {});
  }, []);

  return (
    <>
      <TopBar title="Candidate Dashboard" right={<LogoutButton />} />
      <div className="center-wrap">
        <div className="maxw-md card" style={{ overflow: 'hidden' }}>
          <div className="header-ink">
            <p style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.05em', opacity: 0.75 }}>Welcome</p>
            <h2 className="serif" style={{ fontSize: 20, fontWeight: 600 }}>
              {candidate?.name}
            </h2>
            <p className="mono" style={{ fontSize: 12, opacity: 0.75, marginTop: 2 }}>
              ID: {candidate?.candidateId}
            </p>
          </div>
          <div style={{ padding: 24 }}>
            <p style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--slate)', marginBottom: 4 }}>
              Scheduled Examination
            </p>
            <h3 style={{ fontSize: 18, fontWeight: 600, color: 'var(--ink)', marginBottom: 16 }}>
              {settings?.examTitle ?? 'Loading…'}
            </h3>
            <div className="row gap-3" style={{ marginBottom: 22 }}>
              <div className="stat-box" style={{ flex: 1 }}>
                <p className="muted" style={{ fontSize: 11 }}>
                  Questions
                </p>
                <p style={{ fontSize: 18, fontWeight: 600, color: 'var(--ink)' }}>{questionCount ?? '—'}</p>
              </div>
              <div className="stat-box" style={{ flex: 1 }}>
                <p className="muted" style={{ fontSize: 11 }}>
                  Duration
                </p>
                <p style={{ fontSize: 18, fontWeight: 600, color: 'var(--ink)' }}>{settings?.timerMinutes ?? '—'} min</p>
              </div>
            </div>
            {settings && !settings.published && (
              <div
                style={{
                  padding: '10px 12px',
                  borderRadius: 8,
                  background: 'var(--amber-soft)',
                  color: 'var(--amber)',
                  fontSize: 12,
                  textAlign: 'center',
                  marginBottom: 12,
                }}
              >
                This exam hasn't been published yet — you can read the instructions while you wait.
              </div>
            )}
            <button className="btn btn-primary btn-block" onClick={onProceed} disabled={!settings}>
              Proceed to Instructions &#8594;
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
