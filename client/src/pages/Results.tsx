import { useEffect, useState } from 'react';
import { api } from '../api/client';
import { QImage } from '../components';
import type { ExamSettings, ReviewData } from '../types';
import { TopBar, LogoutButton } from './TopBar';

export default function Results() {
  const [review, setReview] = useState<ReviewData | null>(null);
  const [settings, setSettings] = useState<ExamSettings | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api
      .get<ReviewData>('/exam/review')
      .then(setReview)
      .catch(() => setError('Could not load your result. Please contact your administrator.'));
    api
      .get<ExamSettings>('/settings')
      .then(setSettings)
      .catch(() => {});
  }, []);

  if (error) {
    return (
      <div className="center-wrap">
        <p className="err">{error}</p>
      </div>
    );
  }
  if (!review) {
    return (
      <div className="center-wrap">
        <p className="muted">Loading your result…</p>
      </div>
    );
  }

  const marksCorrect = settings?.marksCorrect ?? 1;
  const marksNegative = settings?.marksNegative ?? 0;

  let correctCount = 0;
  let incorrectCount = 0;
  for (const q of review.questions) {
    const selected = review.answers[q.id];
    if (selected === undefined) continue;
    if (selected === q.correct) correctCount += 1;
    else incorrectCount += 1;
  }
  const unattemptedCount = review.total - correctCount - incorrectCount;
  const negativeDeducted = incorrectCount * marksNegative;
  const maxPossible = review.total * marksCorrect;
  const pct = maxPossible > 0 ? Math.round((review.score / maxPossible) * 100) : 0;

  return (
    <>
      <TopBar title="Result & Answer Review" right={<LogoutButton label="Finish" />} />
      <div style={{ padding: '32px 20px', maxWidth: 700, margin: '0 auto', width: '100%' }}>
        <div className="card row gap-4 wrap" style={{ padding: 24, marginBottom: 16, alignItems: 'center' }}>
          <div
            className="mono"
            style={{
              width: 80,
              height: 80,
              borderRadius: 999,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: 18,
              fontWeight: 700,
              background: pct >= 50 ? 'var(--teal-soft)' : 'var(--red-soft)',
              color: pct >= 50 ? 'var(--teal)' : 'var(--red)',
            }}
          >
            {pct}%
          </div>
          <div>
            <h2 className="serif" style={{ fontSize: 18, fontWeight: 600, color: 'var(--ink)' }}>
              Result
            </h2>
            <p className="muted" style={{ fontSize: 14 }}>
              {review.candidateName} ({review.candidateId})
            </p>
            <p style={{ fontSize: 16, color: 'var(--ink)', marginTop: 4 }}>
              Total Marks: <b>{review.score}</b> / {maxPossible}
            </p>
          </div>
        </div>

        <div className="card" style={{ padding: 20, marginBottom: 24 }}>
          <p
            style={{
              fontSize: 11,
              fontWeight: 600,
              textTransform: 'uppercase',
              letterSpacing: '0.05em',
              color: 'var(--slate)',
              marginBottom: 12,
            }}
          >
            Marks Breakdown
          </p>
          <div className="row wrap" style={{ gap: 12 }}>
            <div className="stat-box" style={{ flex: '1 1 100px' }}>
              <p className="muted" style={{ fontSize: 11 }}>
                Correct
              </p>
              <p style={{ fontSize: 18, fontWeight: 600, color: 'var(--teal)' }}>{correctCount}</p>
              <p className="muted" style={{ fontSize: 11 }}>
                +{(correctCount * marksCorrect).toFixed(marksCorrect % 1 ? 1 : 0)}
              </p>
            </div>
            <div className="stat-box" style={{ flex: '1 1 100px' }}>
              <p className="muted" style={{ fontSize: 11 }}>
                Incorrect
              </p>
              <p style={{ fontSize: 18, fontWeight: 600, color: 'var(--red)' }}>{incorrectCount}</p>
              <p className="muted" style={{ fontSize: 11 }}>
                {marksNegative > 0 ? `-${negativeDeducted.toFixed(marksNegative % 1 ? 1 : 0)}` : 'no penalty'}
              </p>
            </div>
            <div className="stat-box" style={{ flex: '1 1 100px' }}>
              <p className="muted" style={{ fontSize: 11 }}>
                Unattempted
              </p>
              <p style={{ fontSize: 18, fontWeight: 600, color: 'var(--slate)' }}>{unattemptedCount}</p>
              <p className="muted" style={{ fontSize: 11 }}>
                0
              </p>
            </div>
            <div className="stat-box" style={{ flex: '1 1 100px', background: 'var(--ink)' }}>
              <p style={{ fontSize: 11, color: 'var(--paper-dim)' }}>Total Marks</p>
              <p style={{ fontSize: 18, fontWeight: 600, color: '#fff' }}>{review.score}</p>
              <p style={{ fontSize: 11, color: 'var(--paper-dim)' }}>of {maxPossible}</p>
            </div>
          </div>
          <p className="muted" style={{ fontSize: 11, marginTop: 12 }}>
            Marking scheme: +{marksCorrect} for each correct answer
            {marksNegative > 0 ? `, -${marksNegative} for each incorrect answer` : ', no negative marking'}. Total
            Marks = (Correct &times; {marksCorrect}) {marksNegative > 0 ? `- (Incorrect \u00d7 ${marksNegative})` : ''}.
          </p>
        </div>

        <p
          style={{
            fontSize: 11,
            fontWeight: 600,
            textTransform: 'uppercase',
            letterSpacing: '0.05em',
            color: 'var(--slate)',
            marginBottom: 12,
          }}
        >
          Answer Key &amp; Review
        </p>

        {review.questions.map((q, idx) => {
          const selected = review.answers[q.id];
          const isCorrect = selected === q.correct;
          const wasAnswered = selected !== undefined;
          return (
            <div key={q.id} className="card" style={{ padding: 16, marginBottom: 12 }}>
              <div className="row between" style={{ alignItems: 'flex-start', gap: 12, marginBottom: 10 }}>
                <p style={{ fontSize: 14, fontWeight: 500, color: 'var(--ink)', whiteSpace: 'pre-wrap' }}>
                  <span className="mono muted" style={{ marginRight: 8 }}>
                    {String(idx + 1).padStart(2, '0')}
                  </span>
                  {!q.imageUrl?.includes('/pdf_') && q.text}
                </p>
                {isCorrect ? (
                  <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--teal)', whiteSpace: 'nowrap' }}>
                    &#10003; Correct
                  </span>
                ) : (
                  <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--red)', whiteSpace: 'nowrap' }}>
                    &#10007; {wasAnswered ? 'Incorrect' : 'Not answered'}
                  </span>
                )}
              </div>
              {q.imageUrl && <QImage src={q.imageUrl} alt={q.text || `Question ${idx + 1}`} style={{ marginBottom: 10 }} />}
              {q.options.map((opt, oIdx) => {
                const isThisCorrect = oIdx === q.correct;
                const isThisSelected = oIdx === selected;
                let bg = 'transparent';
                let color = 'var(--graphite)';
                let border = 'var(--line)';
                let mark = '';
                if (isThisCorrect) {
                  bg = 'var(--teal-soft)';
                  color = 'var(--teal)';
                  border = 'var(--teal)';
                  mark = '\u2713';
                }
                if (isThisSelected && !isThisCorrect) {
                  bg = 'var(--red-soft)';
                  color = 'var(--red)';
                  border = 'var(--red)';
                  mark = '\u2717';
                }
                return (
                  <div
                    key={oIdx}
                    className="row gap-2"
                    style={{
                      padding: '8px 12px',
                      borderRadius: 6,
                      border: `1px solid ${border}`,
                      background: bg,
                      color,
                      fontSize: 12,
                      marginBottom: 6,
                    }}
                  >
                    <span className="mono" style={{ width: 16 }}>
                      {String.fromCharCode(65 + oIdx)}
                    </span>
                    <span style={{ flex: 1, minWidth: 0 }}>
                      {q.optionImages[oIdx] ? <QImage src={q.optionImages[oIdx]!} alt={`Option ${String.fromCharCode(65 + oIdx)}`} /> : opt}
                    </span>
                    <span>{mark}</span>
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
    </>
  );
}
