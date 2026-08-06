import { useState } from 'react';
import { TopBar } from '../TopBar';
import { useAuth } from '../../context/AuthContext';
import CandidatesTab from './CandidatesTab';
import QuestionsTab from './QuestionsTab';
import SectionsTab from './SectionsTab';
import SettingsTab from './SettingsTab';
import ResultsTab from './ResultsTab';
import LiveMonitorTab from './LiveMonitorTab';

type Tab = 'live' | 'candidates' | 'questions' | 'sections' | 'settings' | 'results';

const TABS: { key: Tab; label: string }[] = [
  { key: 'live', label: 'Live Monitor' },
  { key: 'candidates', label: 'Candidates' },
  { key: 'questions', label: 'Questions' },
  { key: 'sections', label: 'Sections' },
  { key: 'settings', label: 'Exam Settings' },
  { key: 'results', label: 'Results' },
];

export default function AdminLayout() {
  const { logout } = useAuth();
  const [tab, setTab] = useState<Tab>('live');

  return (
    <>
      <TopBar
        title="Admin Panel"
        right={
          <button className="btn btn-outline btn-sm" onClick={logout}>
            &#8592; Exit
          </button>
        }
      />
      <div className="admin-body">
        <div className="tabs">
          {TABS.map((t) => (
            <button key={t.key} className={`tab-btn ${tab === t.key ? 'active' : ''}`} onClick={() => setTab(t.key)}>
              {t.label}
            </button>
          ))}
        </div>
        <div className="admin-panel">
          {tab === 'live' && <LiveMonitorTab />}
          {tab === 'candidates' && <CandidatesTab />}
          {tab === 'questions' && <QuestionsTab />}
          {tab === 'sections' && <SectionsTab />}
          {tab === 'settings' && <SettingsTab />}
          {tab === 'results' && <ResultsTab />}
        </div>
      </div>
    </>
  );
}
