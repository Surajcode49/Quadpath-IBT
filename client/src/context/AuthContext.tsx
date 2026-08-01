import React, { createContext, useContext, useState, useCallback } from 'react';
import { api, setToken, getToken } from '../api/client';
import type { CandidateSummary } from '../types';

type Role = 'admin' | 'candidate' | null;

interface AuthState {
  role: Role;
  candidate: CandidateSummary | null;
}

interface AuthContextValue extends AuthState {
  loginAdmin: (password: string) => Promise<void>;
  loginCandidate: (candidateId: string, password: string) => Promise<void>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const STORAGE_ROLE = 'ibt_role';
const STORAGE_CANDIDATE = 'ibt_candidate';

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<AuthState>(() => {
    const token = getToken();
    if (!token) return { role: null, candidate: null };
    const role = (localStorage.getItem(STORAGE_ROLE) as Role) || null;
    const candRaw = localStorage.getItem(STORAGE_CANDIDATE);
    return { role, candidate: candRaw ? (JSON.parse(candRaw) as CandidateSummary) : null };
  });

  const loginAdmin = useCallback(async (password: string) => {
    const { token } = await api.post<{ token: string }>('/auth/admin-login', { password });
    setToken(token);
    localStorage.setItem(STORAGE_ROLE, 'admin');
    localStorage.removeItem(STORAGE_CANDIDATE);
    setState({ role: 'admin', candidate: null });
  }, []);

  const loginCandidate = useCallback(async (candidateId: string, password: string) => {
    const { token, candidate } = await api.post<{ token: string; candidate: CandidateSummary }>(
      '/auth/candidate-login',
      { candidateId, password }
    );
    setToken(token);
    localStorage.setItem(STORAGE_ROLE, 'candidate');
    localStorage.setItem(STORAGE_CANDIDATE, JSON.stringify(candidate));
    setState({ role: 'candidate', candidate });
  }, []);

  const logout = useCallback(() => {
    setToken(null);
    localStorage.removeItem(STORAGE_ROLE);
    localStorage.removeItem(STORAGE_CANDIDATE);
    setState({ role: null, candidate: null });
  }, []);

  return (
    <AuthContext.Provider value={{ ...state, loginAdmin, loginCandidate, logout }}>{children}</AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
