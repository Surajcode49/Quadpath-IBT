import { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { useAuth } from '../context/AuthContext';
import { api } from '../api/client';
import { QImage } from '../components';
import type { ExamSettings, Question, Section, ExamProgress } from '../types';

function fmtTime(total: number): string {
  const s = Math.max(0, Math.round(total));
  const m = Math.floor(s / 60);
  const sec = s % 60;
  return String(m).padStart(2, '0') + ':' + String(sec).padStart(2, '0');
}

type Status = 'answered' | 'marked' | 'answeredMarked' | 'visited' | 'new';

export default function Exam({ onSubmitted }: { onSubmitted: () => void }) {
  const { candidate } = useAuth();
  const [settings, setSettings] = useState<ExamSettings | null>(null);
  const [sections, setSections] = useState<Section[]>([]);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [marked, setMarked] = useState<Record<string, boolean>>({});
  const [visited, setVisited] = useState<Record<string, boolean>>({});
  const [violationCount, setViolationCount] = useState(0);
  const [violationBanner, setViolationBanner] = useState('');
  const [needsFullscreen, setNeedsFullscreen] = useState(false);

  const [currentSectionId, setCurrentSectionId] = useState<number | null>(null);
  const [currentIndex, setCurrentIndex] = useState(0); // index within current section's question list
  const [timeLeft, setTimeLeft] = useState(0);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitFailed, setSubmitFailed] = useState(false);
  const [loadError, setLoadError] = useState('');
  const deadlineRef = useRef(0);

  const submittedRef = useRef(false);
  const intervalRef = useRef<number | null>(null);
  const answersRef = useRef<Record<string, number>>({});
  useEffect(() => {
    answersRef.current = answers;
  }, [answers]);

  // the exam is only treated as submitted once the server confirms it
  const submit = useCallback(async () => {
    if (submittedRef.current) return;
    submittedRef.current = true;
    if (intervalRef.current) window.clearInterval(intervalRef.current);
    setSubmitting(true);
    setSubmitFailed(false);
    try {
      await api.post('/exam/submit', { answers: answersRef.current });
    } catch (err) {
      if (!(err instanceof Error && /already submitted/i.test(err.message))) {
        submittedRef.current = false;
        setSubmitting(false);
        setSubmitFailed(true);
        return;
      }
    }
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    onSubmitted();
  }, [onSubmitted]);

  // keep retrying after a failed submit (network drop)
  useEffect(() => {
    if (!submitFailed) return;
    const id = window.setTimeout(submit, 5000);
    return () => window.clearTimeout(id);
  }, [submitFailed, submit]);

  const logViolation = useCallback(
    async (type: string, message: string) => {
      if (submittedRef.current) return;
      setViolationBanner(message);
      try {
        const { violationCount: count } = await api.post<{ violationCount: number }>('/exam/violation', { type });
        setViolationCount(count);
        if (settings && count > settings.maxViolations) {
          setViolationBanner(`Too many violations (${count}). Submitting your exam automatically.`);
          submit();
        }
      } catch {
        /* best-effort logging; do not block the candidate on a network hiccup */
      }
    },
    [settings, submit]
  );

  // initial load: settings, sections, questions, and any previously saved progress
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [s, secs, qs, progress] = await Promise.all([
        api.get<ExamSettings>('/settings'),
        api.get<Section[]>('/sections'),
        // refused once the time is over: the exam then just needs submitting
        api.get<Question[]>('/exam/questions').catch((err: Error) => err),
        api.get<ExamProgress>('/exam/progress'),
      ]);
      if (qs instanceof Error) {
        if (progress.session && !progress.session.submitted && progress.secondsLeft === 0) submit();
        else setLoadError(qs.message);
        return;
      }
      if (cancelled) return;
      setSettings(s);
      setSections(secs);
      setQuestions(qs);
      setAnswers(progress.answers);
      setMarked(progress.marked);
      setVisited(progress.visited);
      setViolationCount(progress.violations);

      const firstSection = secs.find((sec) => qs.some((q) => q.sectionId === sec.id)) ?? secs[0] ?? null;
      setCurrentSectionId(firstSection ? firstSection.id : null);

      deadlineRef.current = Date.now() + progress.secondsLeft * 1000;
      setTimeLeft(progress.secondsLeft);
      answersRef.current = progress.answers;

      // the admin ended the exam while this candidate wasn't even on the page yet —
      // submit immediately with whatever was already saved, same as a normal timeout.
      if (progress.examEnded && progress.session && !progress.session.submitted) {
        setViolationBanner('The administrator has ended this exam. Submitting your answers now.');
        submit();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // countdown timer
  useEffect(() => {
    if (!settings || questions.length === 0) return;
    intervalRef.current = window.setInterval(() => {
      // measured against a fixed end time, so a throttled or sleeping tab cannot gain time
      const left = Math.max(0, Math.round((deadlineRef.current - Date.now()) / 1000));
      setTimeLeft(left);
      if (left === 0) submit();
    }, 1000);
    return () => {
      if (intervalRef.current) window.clearInterval(intervalRef.current);
    };
  }, [settings, questions.length, submit]);

  // fullscreen enforcement + tab-switch / visibility detection
  // presence heartbeat so the admin's live monitor can tell this candidate is
  // actually still active, not just that they started at some point
  useEffect(() => {
    const id = window.setInterval(() => {
      if (submittedRef.current) return;
      api
        .put<{ ok: boolean; examEnded: boolean }>('/exam/heartbeat')
        .then((res) => {
          // admin clicked "End Exam Now" while this candidate was mid-test — auto-submit
          // right away instead of waiting for the timer, same as a normal timeout.
          if (res.examEnded && !submittedRef.current) {
            setViolationBanner('The administrator has ended this exam. Submitting your answers now.');
            submit();
          }
        })
        .catch(() => {});
    }, 20000);
    return () => window.clearInterval(id);
  }, [submit]);

  useEffect(() => {
    function onFullscreenChange() {
      if (!document.fullscreenElement && !submittedRef.current) {
        setNeedsFullscreen(true);
        logViolation('fullscreen_exit', 'You exited full-screen mode. This has been recorded. Click below to resume.');
      } else {
        setNeedsFullscreen(false);
      }
    }
    function onVisibilityChange() {
      if (document.hidden && !submittedRef.current) {
        logViolation('tab_switch', 'Switching tabs or minimizing the window has been recorded as a violation.');
      }
    }
    function onContextMenu(e: MouseEvent) {
      e.preventDefault();
    }
    function onCopy(e: ClipboardEvent) {
      e.preventDefault();
    }
    function onKeyDown(e: KeyboardEvent) {
      const blocked =
        e.key === 'F12' ||
        (e.ctrlKey && e.shiftKey && ['I', 'J', 'C'].includes(e.key.toUpperCase())) ||
        (e.ctrlKey && e.key.toUpperCase() === 'U');
      if (blocked) e.preventDefault();
    }

    document.addEventListener('fullscreenchange', onFullscreenChange);
    document.addEventListener('visibilitychange', onVisibilityChange);
    document.addEventListener('contextmenu', onContextMenu);
    document.addEventListener('copy', onCopy);
    document.addEventListener('keydown', onKeyDown);

    // best-effort: only works in Chromium, only inside fullscreen, silently ignored elsewhere
    const nav = navigator as Navigator & { keyboard?: { lock: (keys: string[]) => Promise<void> } };
    nav.keyboard?.lock?.(['Escape']).catch(() => {});

    setNeedsFullscreen(!document.fullscreenElement);

    return () => {
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      document.removeEventListener('contextmenu', onContextMenu);
      document.removeEventListener('copy', onCopy);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [logViolation]);

  useEffect(() => {
    function handler(e: BeforeUnloadEvent) {
      if (!submittedRef.current) {
        e.preventDefault();
        e.returnValue = '';
      }
    }
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, []);

  const sectionQuestions = useMemo(
    () => questions.filter((q) => q.sectionId === currentSectionId),
    [questions, currentSectionId]
  );
  const activeSections = useMemo(
    () => sections.filter((sec) => questions.some((q) => q.sectionId === sec.id)),
    [sections, questions]
  );

  if (!settings || questions.length === 0 || !candidate || currentSectionId === null) {
    return (
      <div className="center-wrap">
        <p className="muted">
          {submitFailed ? 'Could not submit yet. Retrying…' : loadError || 'Loading exam…'}
        </p>
      </div>
    );
  }

 const q = sectionQuestions[currentIndex];
const urgent = timeLeft <= 60;
const submitAfterMinutes = 5;   // change only this number
const secondsUsed = settings.timerMinutes * 60 - timeLeft;
const canManuallySubmit = secondsUsed >= submitAfterMinutes * 60;
const answeredCount = questions.filter((qq) => answers[qq.id] !== undefined).length;

  function persist(questionId: string, patch: { selected?: number | null; marked?: boolean; visited?: boolean }) {
    api.put('/exam/answer', { questionId, ...patch }).catch(() => {
      /* best-effort autosave; state already updated locally so the UI never loses the answer */
    });
  }

  function switchSection(sectionId: number) {
    setCurrentSectionId(sectionId);
    setCurrentIndex(0);
    const firstQ = questions.find((qq) => qq.sectionId === sectionId);
    if (firstQ && !visited[firstQ.id]) {
      setVisited((v) => ({ ...v, [firstQ.id]: true }));
      persist(firstQ.id, { visited: true });
    }
  }
  function goTo(idx: number) {
    if (idx < 0 || idx >= sectionQuestions.length) return;
    setCurrentIndex(idx);
    const target = sectionQuestions[idx];
    if (!visited[target.id]) {
      setVisited((v) => ({ ...v, [target.id]: true }));
      persist(target.id, { visited: true });
    }
  }
  function saveNext() {
    if (currentIndex < sectionQuestions.length - 1) goTo(currentIndex + 1);
  }
  function selectOption(idx: number) {
    setAnswers((a) => ({ ...a, [q.id]: idx }));
    persist(q.id, { selected: idx, visited: true });
  }
  function toggleMark() {
    const next = !marked[q.id];
    setMarked((m) => ({ ...m, [q.id]: next }));
    persist(q.id, { marked: next, visited: true });
    saveNext();
  }
  function clearResponse() {
    setAnswers((a) => {
      const next = { ...a };
      delete next[q.id];
      return next;
    });
    persist(q.id, { selected: null });
  }
  function statusOf(qq: Question): Status {
    const isAnswered = answers[qq.id] !== undefined;
    const isMarked = !!marked[qq.id];
    if (isAnswered && isMarked) return 'answeredMarked';
    if (isMarked) return 'marked';
    if (isAnswered) return 'answered';
    if (visited[qq.id]) return 'visited';
    return 'new';
  }

  const statusStyle: Record<Status, { bg: string; color: string; border: string }> = {
    answeredMarked: { bg: 'var(--violet)', color: '#fff', border: 'var(--violet)' },
    marked: { bg: 'var(--violet)', color: '#fff', border: 'var(--violet)' },
    answered: { bg: 'var(--teal)', color: '#fff', border: 'var(--teal)' },
    visited: { bg: 'var(--red)', color: '#fff', border: 'var(--red)' },
    new: { bg: '#fff', color: 'var(--slate)', border: 'var(--line)' },
  };

  function enterFullscreen() {
    document.documentElement.requestFullscreen?.().catch(() => {});
  }

  return (
    <div
      style={{ display: 'flex', flexDirection: 'column', minHeight: '100vh', background: 'var(--paper-dim)', userSelect: 'none' }}
    >
      {submitFailed && (
        <div className="modal-bg" style={{ zIndex: 60 }}>
          <div className="modal" style={{ textAlign: 'center' }}>
            <p style={{ fontSize: 14, fontWeight: 600, marginBottom: 8 }}>Not submitted yet</p>
            <p className="muted" style={{ fontSize: 12, marginBottom: 16 }}>
              The server could not be reached. Check the connection and keep this page open. Retrying automatically.
            </p>
            <button className="btn btn-primary btn-block" onClick={submit}>
              Retry now
            </button>
          </div>
        </div>
      )}

      {needsFullscreen && (
        <div className="modal-bg">
          <div className="modal" style={{ textAlign: 'center' }}>
            <p style={{ fontSize: 14, fontWeight: 600, color: 'var(--ink)', marginBottom: 8 }}>Full-screen required</p>
            <p className="muted" style={{ fontSize: 12, marginBottom: 16 }}>
              This exam must be taken in full-screen mode. Click below to continue. Exiting full-screen is logged as a
              violation ({violationCount}/{settings.maxViolations} so far).
            </p>
            <button className="btn btn-primary btn-block" onClick={enterFullscreen}>
              Enter Full-Screen &amp; Continue
            </button>
          </div>
        </div>
      )}

      {violationBanner && !needsFullscreen && (
        <div className="banner" style={{ background: 'var(--amber-soft)', color: 'var(--amber)' }}>
          &#9888; {violationBanner}
        </div>
      )}

      <div className="row between wrap" style={{ padding: '10px 20px', background: 'var(--ink)', gap: 12 }}>
        <div>
          <p style={{ color: '#fff', fontSize: 14, fontWeight: 600 }}>{settings.examTitle}</p>
          <p className="mono" style={{ color: 'var(--paper-dim)', fontSize: 11 }}>
            {candidate.name} &middot; {candidate.candidateId}
          </p>
        </div>
        <div className="row gap-3">
          <span className="mono" style={{ color: 'var(--paper-dim)', fontSize: 11 }}>
            Marks: +{settings.marksCorrect}
            {settings.marksNegative > 0 ? ` / -${settings.marksNegative}` : ''}
          </span>
          <div className="timer mono" style={{ background: urgent ? 'var(--red)' : 'var(--ink-soft)' }}>
            &#9200; {fmtTime(timeLeft)}
          </div>
        </div>
      </div>

      {activeSections.length > 1 && (
        <div className="row gap-2" style={{ padding: '8px 20px', background: '#fff', borderBottom: '1px solid var(--line)', overflowX: 'auto' }}>
          {activeSections.map((sec) => (
            <button
              key={sec.id}
              className="btn btn-sm"
              style={{
                background: currentSectionId === sec.id ? 'var(--ink)' : 'var(--paper-dim)',
                color: currentSectionId === sec.id ? '#fff' : 'var(--slate)',
                whiteSpace: 'nowrap',
              }}
              onClick={() => switchSection(sec.id)}
            >
              {sec.name}
            </button>
          ))}
        </div>
      )}

      <div className="exam-layout">
        <div className="qpanel">
          <div className="row between" style={{ marginBottom: 16 }}>
            <span className="badge" style={{ background: 'var(--paper-dim)', color: 'var(--slate)' }}>
              Question {currentIndex + 1} of {sectionQuestions.length}
            </span>
            {marked[q.id] && (
              <span className="badge" style={{ background: 'var(--violet-soft)', color: 'var(--violet)' }}>
                &#9873; Marked for review
              </span>
            )}
          </div>
          {!q.imageUrl?.includes('/pdf_') && (
            <p style={{ fontSize: 16, fontWeight: 500, color: 'var(--ink)', marginBottom: 14, whiteSpace: 'pre-wrap' }}>{q.text}</p>
          )}
          {q.imageUrl && <QImage src={q.imageUrl} alt={q.text || `Question ${currentIndex + 1}`} style={{ marginBottom: 18 }} />}
          <div className="stack" style={{ flex: 1 }}>
            {q.options.map((opt, idx) => {
              const selected = answers[q.id] === idx;
              return (
                <button key={idx} className={`opt-btn ${selected ? 'selected' : ''}`} onClick={() => selectOption(idx)}>
                  <span className="opt-letter">{String.fromCharCode(65 + idx)}</span>
                  {q.optionImages[idx] ? <QImage src={q.optionImages[idx]!} alt={`Option ${String.fromCharCode(65 + idx)}`} /> : opt}
                </button>
              );
            })}
          </div>
          <div className="row gap-2 wrap" style={{ marginTop: 22, paddingTop: 18, borderTop: '1px solid var(--line)' }}>
            <button className="btn btn-outline btn-sm" disabled={currentIndex === 0} onClick={() => goTo(currentIndex - 1)}>
              &#8249; Previous
            </button>
            <button className="btn btn-outline btn-sm" onClick={clearResponse}>
              Clear Response
            </button>
            <button className="btn btn-sm" style={{ background: 'var(--violet-soft)', color: 'var(--violet)' }} onClick={toggleMark}>
              &#9873; Mark for Review &amp; Next
            </button>
            <button className="btn btn-primary btn-sm" style={{ marginLeft: 'auto' }} onClick={saveNext}>
              Save &amp; Next &#8250;
            </button>
          </div>
        </div>

        <div className="sidepanel">
          <p style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink)', marginBottom: 10 }}>
            {activeSections.find((s) => s.id === currentSectionId)?.name} &middot; Question Palette
          </p>
          <div className="palette-grid">
            {sectionQuestions.map((qq, idx) => {
              const s = statusStyle[statusOf(qq)];
              return (
                <button
                  key={qq.id}
                  className="palette-cell mono"
                  style={{
                    background: s.bg,
                    color: s.color,
                    borderColor: s.border,
                    outline: idx === currentIndex ? '2px solid var(--amber)' : 'none',
                  }}
                  onClick={() => goTo(idx)}
                >
                  {idx + 1}
                </button>
              );
            })}
          </div>
          <div className="legend-row">
            <span className="legend-dot" style={{ background: 'var(--teal)' }} /> Answered
          </div>
          <div className="legend-row">
            <span className="legend-dot" style={{ background: 'var(--red)' }} /> Not Answered
          </div>
          <div className="legend-row">
            <span className="legend-dot" style={{ background: '#fff', border: '1px solid var(--line)' }} /> Not Visited
          </div>
          <div className="legend-row">
            <span className="legend-dot" style={{ background: 'var(--violet)' }} /> Marked / Answered &amp; Marked
          </div>
          <div className="stat-box" style={{ fontSize: 12, margin: '12px 0' }}>
            {answeredCount} of {questions.length} answered (all sections)
            <br />
            Violations: {violationCount} / {settings.maxViolations}
          </div>
          <button className="btn btn-danger btn-block" disabled={!canManuallySubmit} onClick={() => setConfirmOpen(true)}>
            Submit Test
          </button>
          {!canManuallySubmit && (
          <p className="muted" style={{ fontSize: 11, marginTop: 6, textAlign: 'center' }}>
             You can submit {submitAfterMinutes} minutes after starting ({fmtTime(submitAfterMinutes * 60 - secondsUsed)} to go).
             The test still auto-submits when time runs out.
           </p>
           )}
        </div>
      </div>

      {confirmOpen && (
        <div className="modal-bg" onClick={(e) => e.target === e.currentTarget && setConfirmOpen(false)}>
          <div className="modal">
            <div className="row gap-3" style={{ alignItems: 'flex-start', marginBottom: 16 }}>
              <span style={{ fontSize: 18 }}>&#9888;</span>
              <div>
                <h3 style={{ fontSize: 14, fontWeight: 600, color: 'var(--ink)' }}>Submit test?</h3>
                <p className="muted" style={{ fontSize: 12, marginTop: 4 }}>
                  You have answered {answeredCount} of {questions.length} questions across all sections. Once submitted,
                  answers cannot be changed.
                </p>
              </div>
            </div>
            <div className="row gap-2" style={{ justifyContent: 'flex-end' }}>
              <button className="btn btn-outline btn-sm" onClick={() => setConfirmOpen(false)}>
                Continue exam
              </button>
              <button className="btn btn-danger btn-sm" disabled={submitting} onClick={submit}>
                {submitting ? 'Submitting…' : 'Submit now'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
