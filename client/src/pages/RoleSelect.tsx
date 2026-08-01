import { useEffect, useState } from 'react';
import { api } from '../api/client';
import type { PublicBranding } from '../types';

export default function RoleSelect({
  onAdmin,
  onCandidate,
  showAdminOption,
}: {
  onAdmin: () => void;
  onCandidate: () => void;
  showAdminOption: boolean;
}) {
  const [branding, setBranding] = useState<PublicBranding | null>(null);

  useEffect(() => {
    api.get<PublicBranding>('/settings/public').then(setBranding).catch(() => {});
  }, []);

  const title = branding?.coachingName?.trim() || 'IBT Examination Portal';
  const subtitle = branding?.coachingName?.trim() ? branding.examTitle : 'Internet Based Testing System';

  return (
    <div className="center-wrap">
      <div className="maxw-sm stack">
        <div style={{ textAlign: 'center', marginBottom: 8 }}>
          {branding?.logoUrl ? (
            <img
              src={branding.logoUrl}
              alt={title}
              style={{ maxHeight: 64, maxWidth: 200, marginBottom: 14, objectFit: 'contain' }}
            />
          ) : (
            <div
              style={{
                width: 56,
                height: 56,
                borderRadius: 999,
                background: 'var(--ink)',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                marginBottom: 14,
                margin: '0 auto 14px',
              }}
            >
              <span style={{ color: '#fff', fontSize: 15, fontWeight: 700, letterSpacing: '0.03em' }}>IBT</span>
            </div>
          )}
          <h1 className="serif" style={{ fontSize: 24, fontWeight: 600, color: 'var(--ink)' }}>
            {title}
          </h1>
          <p className="muted" style={{ fontSize: 13, marginTop: 4 }}>
            {subtitle}
          </p>
        </div>
        <button className="btn btn-primary btn-block" style={{ justifyContent: 'space-between', padding: '16px 20px' }} onClick={onCandidate}>
          <span>Candidate Login</span>
          <span>&#8250;</span>
        </button>
        {showAdminOption && (
          <button className="btn btn-outline btn-block" style={{ justifyContent: 'space-between', padding: '16px 20px' }} onClick={onAdmin}>
            <span>Admin Login</span>
            <span>&#8250;</span>
          </button>
        )}
        <p className="muted" style={{ fontSize: 11, textAlign: 'center', marginTop: 18 }}>
          Candidates: use the ID and password provided by your examination administrator.
        </p>
      </div>
    </div>
  );
}
