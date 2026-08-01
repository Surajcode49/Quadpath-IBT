import { useAuth } from '../context/AuthContext';

export function TopBar({ title, right }: { title: string; right?: React.ReactNode }) {
  return (
    <div className="topbar">
      <div className="row gap-2" style={{ alignItems: 'center' }}>
        <span
          style={{
            width: 20,
            height: 20,
            borderRadius: 5,
            background: 'var(--ink)',
            color: '#fff',
            fontSize: 9,
            fontWeight: 700,
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            letterSpacing: '0.02em',
          }}
        >
          IBT
        </span>
        <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--ink)' }}>{title}</span>
      </div>
      {right}
    </div>
  );
}

export function LogoutButton({ label = 'Logout' }: { label?: string }) {
  const { logout } = useAuth();
  return (
    <button className="btn btn-outline btn-sm" onClick={logout}>
      &#8592; {label}
    </button>
  );
}
