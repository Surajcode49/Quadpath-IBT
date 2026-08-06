import { useEffect, useRef, useState } from 'react';
import { api } from '../../api/client';
import type { CandidateStatus, LiveStatusResponse } from '../../types';

const REFRESH_INTERVAL_MS = 8000;

const STATUS_META: Record<CandidateStatus, { label: string; dot: string; text: string; bg: string }> = {
  smooth: { label: 'In progress', dot: 'var(--teal)', text: 'var(--teal)', bg: 'var(--teal-soft)' },
  stalled: { label: 'Stalled / offline', dot: 'var(--red)', text: 'var(--red)', bg: 'var(--red-soft)' },
  waiting: { label: 'Logged in, waiting', dot: 'var(--amber)', text: 'var(--amber)', bg: 'var(--amber-soft)' },
  submitted: { label: 'Submitted', dot: 'var(--violet)', text: 'var(--violet)', bg: 'var(--violet-soft)' },
  not_logged_in: { label: 'Not logged in', dot: 'var(--line)', text: 'var(--slate)', bg: 'var(--paper-dim)' },
};

function timeAgo(iso: string | null): string {
  if (!iso) return '—';
  const secs = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (secs < 5) return 'just now';
  if (secs < 60) return `${secs}s ago`;
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  return `${hrs}h ago`;
}

export default function LiveMonitorTab() {
  const [data, setData] = useState<LiveStatusResponse | null>(null);
  const [filter, setFilter] = useState<'all' | CandidateStatus>('all');
  const [autoRefresh, setAutoRefresh] = useState(true);
  const intervalRef = useRef<number | null>(null);

  function load() {
    api.get<LiveStatusResponse>('/candidates/live-status').then(setData);
  }

  useEffect(load, []);

  useEffect(() => {
    if (!autoRefresh) {
      if (intervalRef.current) window.clearInterval(intervalRef.current);
      return;
    }
    intervalRef.current = window.setInterval(load, REFRESH_INTERVAL_MS);
    return () => {
      if (intervalRef.current) window.clearInterval(intervalRef.current);
    };
  }, [autoRefresh]);

  if (!data) {
    return (
      <p className="muted" style={{ fontSize: 12 }}>
        Loading…
      </p>
    );
  }

  const counts = {
    all: data.candidates.length,
    smooth: data.candidates.filter((c) => c.status === 'smooth').length,
    stalled: data.candidates.filter((c) => c.status === 'stalled').length,
    waiting: data.candidates.filter((c) => c.status === 'waiting').length,
    submitted: data.candidates.filter((c) => c.status === 'submitted').length,
    not_logged_in: data.candidates.filter((c) => c.status === 'not_logged_in').length,
  };

  const filtered = filter === 'all' ? data.candidates : data.candidates.filter((c) => c.status === filter);

  return (
    <div>
      <div className="row between wrap" style={{ marginBottom: 4, gap: 10 }}>
        <h2 style={{ fontSize: 14, fontWeight: 600, color: 'var(--ink)' }}>Live Monitor</h2>
        <label className="row gap-2" style={{ fontSize: 12, color: 'var(--slate)', alignItems: 'center' }}>
          <input type="checkbox" checked={autoRefresh} onChange={(e) => setAutoRefresh(e.target.checked)} />
          Auto-refresh every 8s
          <button className="btn btn-outline btn-sm" onClick={load}>
            Refresh now
          </button>
        </label>
      </div>
      <p className="muted" style={{ fontSize: 12, margin: '4px 0 16px' }}>
        Who's logged in, who's started, and whether their exam is progressing smoothly. "Stalled / offline" means
        the browser hasn't checked in for over 45 seconds — likely a closed tab, crashed browser, or lost
        connection.
      </p>

      <div className="row gap-2 wrap" style={{ marginBottom: 16 }}>
        {(
          [
            ['all', 'All', counts.all, 'var(--ink)'],
            ['smooth', STATUS_META.smooth.label, counts.smooth, STATUS_META.smooth.dot],
            ['stalled', STATUS_META.stalled.label, counts.stalled, STATUS_META.stalled.dot],
            ['waiting', STATUS_META.waiting.label, counts.waiting, STATUS_META.waiting.dot],
            ['submitted', STATUS_META.submitted.label, counts.submitted, STATUS_META.submitted.dot],
            ['not_logged_in', STATUS_META.not_logged_in.label, counts.not_logged_in, STATUS_META.not_logged_in.dot],
          ] as [typeof filter, string, number, string][]
        ).map(([key, label, count, dot]) => (
          <button
            key={key}
            onClick={() => setFilter(key)}
            className="row gap-2"
            style={{
              alignItems: 'center',
              padding: '8px 12px',
              borderRadius: 8,
              border: `1px solid ${filter === key ? 'var(--ink)' : 'var(--line)'}`,
              background: filter === key ? 'var(--paper-dim)' : '#fff',
              cursor: 'pointer',
              fontSize: 12,
            }}
          >
            <span style={{ width: 8, height: 8, borderRadius: 999, background: dot, flexShrink: 0 }} />
            {label} <b>{count}</b>
          </button>
        ))}
      </div>

      {filtered.length === 0 ? (
        <div className="empty">No candidates in this category.</div>
      ) : (
        <div className="card" style={{ overflow: 'hidden' }}>
          <table className="table">
            <thead>
              <tr>
                <th>Status</th>
                <th>Candidate</th>
                <th>ID</th>
                <th>Last seen</th>
                <th>Started</th>
                <th>Progress</th>
                <th>Violations</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((c) => {
                const meta = STATUS_META[c.status];
                return (
                  <tr key={c.candidateId}>
                    <td>
                      <span
                        className="row gap-2"
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          padding: '3px 8px',
                          borderRadius: 999,
                          background: meta.bg,
                          color: meta.text,
                          fontSize: 11,
                          fontWeight: 600,
                        }}
                      >
                        <span style={{ width: 7, height: 7, borderRadius: 999, background: meta.dot }} />
                        {meta.label}
                      </span>
                    </td>
                    <td>{c.name}</td>
                    <td className="mono">{c.candidateId}</td>
                    <td className="muted" style={{ fontSize: 12 }}>
                      {c.loggedIn ? timeAgo(c.lastSeenAt) : '—'}
                    </td>
                    <td className="muted" style={{ fontSize: 12 }}>
                      {c.started ? timeAgo(c.startedAt) : '—'}
                    </td>
                    <td className="muted" style={{ fontSize: 12 }}>
                      {c.started ? `${c.answered} / ${c.totalQuestions}` : '—'}
                    </td>
                    <td style={{ fontSize: 12, color: c.violations >= data.maxViolations ? 'var(--red)' : 'var(--slate)' }}>
                      {c.violations} / {data.maxViolations}
                    </td>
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
