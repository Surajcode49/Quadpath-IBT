import { useEffect, useState } from 'react';
import { useAuth } from './context/AuthContext';
import { api } from './api/client';
import type { ExamProgress } from './types';
import RoleSelect from './pages/RoleSelect';
import AdminLogin from './pages/AdminLogin';
import CandidateLogin from './pages/CandidateLogin';
import Dashboard from './pages/Dashboard';
import Instructions from './pages/Instructions';
import Exam from './pages/Exam';
import Results from './pages/Results';
import AdminLayout from './pages/admin/AdminLayout';

export type CandidateView = 'dashboard' | 'instructions' | 'exam' | 'results';
export type PublicView = 'select' | 'adminLogin' | 'candidateLogin';

export default function App() {
  const { role } = useAuth();
  const [publicView, setPublicView] = useState<PublicView>('select');
  const [candidateView, setCandidateView] = useState<CandidateView>('dashboard');
  const [checkingResume, setCheckingResume] = useState(true);

  // Regular candidates land on the plain URL and should only ever see "Candidate
  // Login" — admins reach their login by visiting /admin specifically, which is
  // the only thing that reveals the "Admin Login" option on the landing page.
  const [isAdminEntry] = useState(() => /^\/admin\/?$/.test(window.location.pathname));

  // On login (or on a page refresh mid-exam), check for an existing session so the
  // candidate lands back exactly where they left off instead of restarting at the dashboard.
  useEffect(() => {
    if (role !== 'candidate') {
      setCheckingResume(false);
      return;
    }
    let cancelled = false;
    setCheckingResume(true);
    api
      .get<ExamProgress>('/exam/progress')
      .then((progress) => {
        if (cancelled) return;
        if (progress.session?.submitted) setCandidateView('results');
        else if (progress.session) setCandidateView('exam');
        else setCandidateView('dashboard');
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setCheckingResume(false);
      });
    return () => {
      cancelled = true;
    };
  }, [role]);

  if (role === 'admin') {
    return <AdminLayout />;
  }

  if (role === 'candidate') {
    if (checkingResume) {
      return (
        <div className="center-wrap">
          <p className="muted">Loading…</p>
        </div>
      );
    }
    if (candidateView === 'dashboard') return <Dashboard onProceed={() => setCandidateView('instructions')} />;
    if (candidateView === 'instructions')
      return <Instructions onBack={() => setCandidateView('dashboard')} onStart={() => setCandidateView('exam')} />;
    if (candidateView === 'exam') return <Exam onSubmitted={() => setCandidateView('results')} />;
    if (candidateView === 'results') return <Results />;
  }

  if (publicView === 'adminLogin') return <AdminLogin onBack={() => setPublicView('select')} />;
  if (publicView === 'candidateLogin')
    return <CandidateLogin onBack={() => setPublicView('select')} onSuccess={() => setCandidateView('dashboard')} />;

  return (
    <RoleSelect
      onAdmin={() => setPublicView('adminLogin')}
      onCandidate={() => setPublicView('candidateLogin')}
      showAdminOption={isAdminEntry}
    />
  );
}
