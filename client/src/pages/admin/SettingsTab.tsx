import { useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../../api/client';
import type { ExamSettings } from '../../types';

export default function SettingsTab() {
  const [settings, setSettings] = useState<ExamSettings | null>(null);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const [publishBusy, setPublishBusy] = useState(false);
  const [endExamBusy, setEndExamBusy] = useState(false);

  const [logoBusy, setLogoBusy] = useState(false);
  const [logoError, setLogoError] = useState('');
  const logoInputRef = useRef<HTMLInputElement>(null);

  const [instrImgBusy, setInstrImgBusy] = useState(false);
  const [instrImgError, setInstrImgError] = useState('');
  const instrImgInputRef = useRef<HTMLInputElement>(null);

  const [newPassword, setNewPassword] = useState('');
  const [pwSaved, setPwSaved] = useState(false);
  const [pwError, setPwError] = useState('');

  function load() {
    api.get<ExamSettings>('/settings').then(setSettings);
  }
  useEffect(load, []);

  async function saveSettings(e: React.FormEvent) {
    e.preventDefault();
    if (!settings) return;
    setError('');
    try {
      await api.put('/settings', settings);
      setSaved(true);
      setTimeout(() => setSaved(false), 1800);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save settings.');
    }
  }

  async function togglePublish() {
    if (!settings) return;
    setPublishBusy(true);
    try {
      await api.put('/settings/publish', { published: !settings.published });
      load();
    } finally {
      setPublishBusy(false);
    }
  }

  async function endExamNow() {
    if (!settings) return;
    if (!confirm('End the exam for every candidate right now? Anyone still in progress will be auto-submitted with their current answers within ~20 seconds.')) return;
    setEndExamBusy(true);
    try {
      await api.put('/settings/end-exam');
      load();
    } finally {
      setEndExamBusy(false);
    }
  }

  async function resumeExam() {
    if (!settings) return;
    setEndExamBusy(true);
    try {
      await api.put('/settings/resume-exam');
      load();
    } finally {
      setEndExamBusy(false);
    }
  }

  async function uploadLogo(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !settings) return;
    setLogoBusy(true);
    setLogoError('');
    try {
      const fd = new FormData();
      fd.append('logo', file);
      const result = await api.postForm<{ logoUrl: string }>('/settings/logo', fd);
      setSettings({ ...settings, logoUrl: result.logoUrl });
    } catch (err) {
      setLogoError(err instanceof ApiError ? err.message : 'Could not upload that logo.');
    } finally {
      setLogoBusy(false);
      if (logoInputRef.current) logoInputRef.current.value = '';
    }
  }

  async function removeLogo() {
    if (!settings) return;
    await api.del('/settings/logo');
    setSettings({ ...settings, logoUrl: null });
  }

  async function uploadInstructionsImage(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !settings) return;
    setInstrImgBusy(true);
    setInstrImgError('');
    try {
      const fd = new FormData();
      fd.append('image', file);
      const result = await api.postForm<{ instructionsImageUrl: string }>('/settings/instructions-image', fd);
      setSettings({ ...settings, instructionsImageUrl: result.instructionsImageUrl });
    } catch (err) {
      setInstrImgError(err instanceof ApiError ? err.message : 'Could not upload that image.');
    } finally {
      setInstrImgBusy(false);
      if (instrImgInputRef.current) instrImgInputRef.current.value = '';
    }
  }

  async function removeInstructionsImage() {
    if (!settings) return;
    await api.del('/settings/instructions-image');
    setSettings({ ...settings, instructionsImageUrl: null });
  }

  async function savePassword(e: React.FormEvent) {
    e.preventDefault();
    setPwError('');
    if (!newPassword.trim()) return;
    try {
      await api.put('/settings/admin-password', { password: newPassword.trim() });
      setNewPassword('');
      setPwSaved(true);
      setTimeout(() => setPwSaved(false), 1800);
    } catch (err) {
      setPwError(err instanceof ApiError ? err.message : 'Could not update password.');
    }
  }

  if (!settings) {
    return (
      <p className="muted" style={{ fontSize: 12 }}>
        Loading…
      </p>
    );
  }

  return (
    <div className="maxw-md">
      <h2 style={{ fontSize: 14, fontWeight: 600, color: 'var(--ink)' }}>Publish Status</h2>
      <p className="muted" style={{ fontSize: 12, margin: '4px 0 18px' }}>
        Candidates cannot see any questions or start the exam until you publish it — useful while you're still
        building the question bank. Unpublishing again (e.g. mid-exam) blocks any new session starts but does not
        interrupt candidates already sitting the test.
      </p>
      <div
        className="card row between"
        style={{ padding: 16, marginBottom: 24, alignItems: 'center', borderColor: settings.published ? 'var(--teal)' : 'var(--amber)' }}
      >
        <div>
          <p style={{ fontSize: 14, fontWeight: 600, color: settings.published ? 'var(--teal)' : 'var(--amber)' }}>
            {settings.published ? 'Published — candidates can take the exam' : 'Draft — hidden from candidates'}
          </p>
        </div>
        <button
          className="btn btn-sm"
          style={{ background: settings.published ? 'var(--red)' : 'var(--teal)', color: '#fff' }}
          disabled={publishBusy}
          onClick={togglePublish}
        >
          {settings.published ? 'Unpublish' : 'Publish Exam'}
        </button>
      </div>

      <h2 style={{ fontSize: 14, fontWeight: 600, color: 'var(--ink)' }}>End Exam Early</h2>
      <p className="muted" style={{ fontSize: 12, margin: '4px 0 18px' }}>
        Force-finish the exam for every candidate right now, even if their timer hasn't run out. Anyone currently
        in progress is auto-submitted with whatever answers they've saved so far, within about 20 seconds — same
        as a normal timeout. Candidates who haven't started yet won't be able to start. This does not affect
        anyone who has already submitted.
      </p>
      <div
        className="card row between"
        style={{
          padding: 16,
          marginBottom: 24,
          alignItems: 'center',
          borderColor: settings.examEnded ? 'var(--red)' : 'var(--line)',
        }}
      >
        <div>
          <p style={{ fontSize: 14, fontWeight: 600, color: settings.examEnded ? 'var(--red)' : 'var(--ink)' }}>
            {settings.examEnded
              ? `Exam ended by admin${settings.examEndedAt ? ' at ' + new Date(settings.examEndedAt).toLocaleString() : ''}`
              : 'Exam is running normally'}
          </p>
        </div>
        {settings.examEnded ? (
          <button className="btn btn-outline btn-sm" disabled={endExamBusy} onClick={resumeExam}>
            {endExamBusy ? 'Please wait…' : 'Resume (undo)'}
          </button>
        ) : (
          <button className="btn btn-sm" style={{ background: 'var(--red)', color: '#fff' }} disabled={endExamBusy} onClick={endExamNow}>
            {endExamBusy ? 'Ending…' : 'End Exam Now'}
          </button>
        )}
      </div>

      <h2 style={{ fontSize: 14, fontWeight: 600, color: 'var(--ink)' }}>Branding</h2>
      <p className="muted" style={{ fontSize: 12, margin: '4px 0 18px' }}>
        Your coaching institute's name and logo replace the default "IBT Examination Portal" branding on the
        candidate login screen. Leave the name blank to use the default branding.
      </p>
      <div className="card stack" style={{ padding: 16, marginBottom: 24 }}>
        <div>
          <label className="label">Coaching / institute name</label>
          <input
            className="input"
            value={settings.coachingName}
            onChange={(e) => setSettings({ ...settings, coachingName: e.target.value })}
            placeholder="e.g. Sharma Coaching Institute"
          />
        </div>
        <div>
          <label className="label">Logo</label>
          {settings.logoUrl ? (
            <div className="row gap-2" style={{ alignItems: 'center' }}>
              <img
                src={settings.logoUrl}
                alt="Coaching logo"
                style={{ maxHeight: 48, maxWidth: 160, borderRadius: 6, border: '1px solid var(--line)', objectFit: 'contain', padding: 4 }}
              />
              <button type="button" className="btn btn-outline btn-sm" onClick={removeLogo}>
                Remove logo
              </button>
            </div>
          ) : (
            <input ref={logoInputRef} type="file" accept="image/*" onChange={uploadLogo} style={{ fontSize: 12 }} />
          )}
          {logoBusy && (
            <p className="muted" style={{ fontSize: 12, marginTop: 6 }}>
              Uploading…
            </p>
          )}
          {logoError && (
            <p className="err" style={{ marginTop: 6 }}>
              {logoError}
            </p>
          )}
        </div>
        <div>
          <button type="button" className="btn btn-primary btn-sm" onClick={saveSettings}>
            Save branding
          </button>{' '}
          {saved && <span className="ok">Saved.</span>}
        </div>
      </div>

      <h2 style={{ fontSize: 14, fontWeight: 600, color: 'var(--ink)' }}>Exam Settings</h2>
      <p className="muted" style={{ fontSize: 12, margin: '4px 0 18px' }}>
        Controls what every candidate sees on their dashboard, the marking scheme, and proctoring sensitivity.
      </p>
      <form className="card stack" style={{ padding: 16, marginBottom: 20 }} onSubmit={saveSettings}>
        <div>
          <label className="label">Exam title</label>
          <input
            className="input"
            value={settings.examTitle}
            onChange={(e) => setSettings({ ...settings, examTitle: e.target.value })}
          />
        </div>
        <div>
          <label className="label">Timer (minutes)</label>
          <input
            className="input"
            type="number"
            min={1}
            value={settings.timerMinutes}
            onChange={(e) => setSettings({ ...settings, timerMinutes: Number(e.target.value) })}
          />
        </div>
        <div className="row gap-3">
          <div style={{ flex: 1 }}>
            <label className="label">Marks for correct answer</label>
            <input
              className="input"
              type="number"
              step="0.5"
              min={0}
              value={settings.marksCorrect}
              onChange={(e) => setSettings({ ...settings, marksCorrect: Number(e.target.value) })}
            />
          </div>
          <div style={{ flex: 1 }}>
            <label className="label">Negative marks (0 = none)</label>
            <input
              className="input"
              type="number"
              step="0.5"
              min={0}
              value={settings.marksNegative}
              onChange={(e) => setSettings({ ...settings, marksNegative: Number(e.target.value) })}
            />
          </div>
        </div>
        <div>
          <label className="label">Violations allowed before auto-submit (tab switches, exiting full-screen, etc.)</label>
          <input
            className="input"
            type="number"
            min={1}
            value={settings.maxViolations}
            onChange={(e) => setSettings({ ...settings, maxViolations: Number(e.target.value) })}
          />
        </div>
        <div>
          <label className="label">Additional instructions (optional)</label>
          <textarea
            className="input"
            rows={3}
            value={settings.instructions}
            onChange={(e) => setSettings({ ...settings, instructions: e.target.value })}
          />
        </div>
        <div>
          <label className="label">Instructions image (optional)</label>
          <p className="muted" style={{ fontSize: 11, marginBottom: 6 }}>
            Shown to candidates on the instructions page, alongside the text above — useful for a diagram, seating
            rules, or anything easier to show than describe.
          </p>
          {settings.instructionsImageUrl ? (
            <div className="row gap-2" style={{ alignItems: 'center' }}>
              <img
                src={settings.instructionsImageUrl}
                alt="Instructions"
                style={{ maxHeight: 80, maxWidth: 200, borderRadius: 6, border: '1px solid var(--line)', objectFit: 'contain', padding: 4 }}
              />
              <button type="button" className="btn btn-outline btn-sm" onClick={removeInstructionsImage}>
                Remove image
              </button>
            </div>
          ) : (
            <input ref={instrImgInputRef} type="file" accept="image/*" onChange={uploadInstructionsImage} style={{ fontSize: 12 }} />
          )}
          {instrImgBusy && (
            <p className="muted" style={{ fontSize: 12, marginTop: 6 }}>
              Uploading…
            </p>
          )}
          {instrImgError && (
            <p className="err" style={{ marginTop: 6 }}>
              {instrImgError}
            </p>
          )}
        </div>
        <div>
          <button type="submit" className="btn btn-primary btn-sm">
            Save settings
          </button>{' '}
          {saved && <span className="ok">Saved.</span>}
          {error && <span className="err">{error}</span>}
        </div>
      </form>

      <h2 style={{ fontSize: 14, fontWeight: 600, color: 'var(--ink)' }}>Admin Password</h2>
      <p className="muted" style={{ fontSize: 12, margin: '4px 0 18px' }}>
        Change the password used to access this admin panel.
      </p>
      <form className="card stack" style={{ padding: 16 }} onSubmit={savePassword}>
        <div>
          <label className="label">New admin password</label>
          <input className="input" type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
        </div>
        <div>
          <button type="submit" className="btn btn-outline btn-sm">
            Update password
          </button>{' '}
          {pwSaved && <span className="ok">Updated.</span>}
          {pwError && <span className="err">{pwError}</span>}
        </div>
      </form>
    </div>
  );
}
