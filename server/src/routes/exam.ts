import { Router } from 'express';
import { pool } from '../db';
import { requireCandidate } from '../middleware/auth';
import { asyncHandler } from '../utils/asyncHandler';
import { QUESTION_COLUMNS, QUESTION_ORDER, rowToQuestion } from '../utils/questionRow';

const router = Router();
router.use(requireCandidate);

// a question counts as "active" (visible to candidates, scored) if its section is
// enabled, OR it has no section at all — a question is never silently hidden just
// because of a missing/misconfigured section assignment.
const ACTIVE_QUESTIONS_SQL = `
  FROM questions q
  LEFT JOIN sections s ON s.id = q.section_id
  WHERE s.enabled = TRUE OR q.section_id IS NULL
`;

async function getSettings() {
  const result = await pool.query('SELECT * FROM settings WHERE id = 1');
  return result.rows[0];
}

// extra time after the deadline for slow networks
const GRACE_MS = 60 * 1000;

/** milliseconds of exam time left for a started session (negative once over) */
function msLeft(startedAt: Date | string, settings: any): number {
  let end = new Date(startedAt).getTime() + settings.timer_minutes * 60 * 1000;
  if (settings.exam_ended_at) end = Math.min(end, new Date(settings.exam_ended_at).getTime());
  return end - Date.now();
}

async function getSession(candidateId: string) {
  const result = await pool.query('SELECT * FROM exam_sessions WHERE candidate_id = $1', [candidateId]);
  return result.rows[0];
}

/** true while answers may still be saved */
function isOpen(session: any, settings: any): boolean {
  return !!session && !session.submitted_at && msLeft(session.started_at, settings) > -GRACE_MS;
}

router.post(
  '/start',
  asyncHandler(async (req, res) => {
    const settings = await getSettings();
    if (!settings.published) return res.status(403).json({ error: 'The exam has not been published by the administrator yet.' });
    if (settings.exam_ended_at) return res.status(403).json({ error: 'The administrator has ended this exam. No new attempts can be started.' });

    const candidateId = req.auth!.candidateId!;
    const existing = await pool.query('SELECT * FROM exam_sessions WHERE candidate_id = $1', [candidateId]);
    if ((existing.rowCount ?? 0) > 0) {
      const row = existing.rows[0];
      if (row.submitted_at) return res.status(409).json({ error: 'You have already submitted this exam.' });
      return res.json({ startedAt: row.started_at, timerMinutes: settings.timer_minutes });
    }
    const startedAt = new Date().toISOString();
    await pool.query('INSERT INTO exam_sessions (candidate_id, started_at) VALUES ($1, $2)', [candidateId, startedAt]);
    res.status(201).json({ startedAt, timerMinutes: settings.timer_minutes });
  })
);

router.get(
  '/summary',
  asyncHandler(async (_req, res) => {
    const result = await pool.query(`SELECT COUNT(*)::int as c ${ACTIVE_QUESTIONS_SQL}`);
    res.json({ questionCount: result.rows[0].c });
  })
);

// the paper itself is only sent to a candidate whose exam is actually running
router.get(
  '/questions',
  asyncHandler(async (req, res) => {
    const session = await getSession(req.auth!.candidateId!);
    if (!isOpen(session, await getSettings())) {
      return res.status(403).json({ error: 'Start the exam to see the questions.' });
    }
    const result = await pool.query(`SELECT ${QUESTION_COLUMNS} ${ACTIVE_QUESTIONS_SQL} ${QUESTION_ORDER}`);
    res.json(result.rows.map((r) => rowToQuestion(r, false)));
  })
);

router.get(
  '/progress',
  asyncHandler(async (req, res) => {
    const candidateId = req.auth!.candidateId!;
    const sessionResult = await pool.query('SELECT * FROM exam_sessions WHERE candidate_id = $1', [candidateId]);
    const session = sessionResult.rows[0];
    const progressResult = await pool.query(
      'SELECT question_id, selected, marked, visited FROM exam_progress WHERE candidate_id = $1',
      [candidateId]
    );
    const violationsResult = await pool.query('SELECT COUNT(*)::int as c FROM exam_violations WHERE candidate_id = $1', [
      candidateId,
    ]);

    const answers: Record<string, number> = {};
    const marked: Record<string, boolean> = {};
    const visited: Record<string, boolean> = {};
    for (const r of progressResult.rows) {
      if (r.selected !== null && r.selected !== undefined) answers[r.question_id] = r.selected;
      if (r.marked) marked[r.question_id] = true;
      if (r.visited) visited[r.question_id] = true;
    }

    const settings = await getSettings();

    res.json({
      session: session ? { startedAt: session.started_at, submitted: !!session.submitted_at } : null,
      // computed on the server so a wrong clock on the candidate's PC cannot change the time left
      secondsLeft: session ? Math.max(0, Math.round(msLeft(session.started_at, settings) / 1000)) : settings.timer_minutes * 60,
      answers,
      marked,
      visited,
      violations: violationsResult.rows[0].c,
      examEnded: !!settings.exam_ended_at,
    });
  })
);

router.put(
  '/answer',
  asyncHandler(async (req, res) => {
    const candidateId = req.auth!.candidateId!;
    const { questionId, selected, marked, visited } = req.body as {
      questionId?: string;
      selected?: number | null;
      marked?: boolean;
      visited?: boolean;
    };
    if (!questionId) return res.status(400).json({ error: 'questionId is required.' });
    if (selected !== undefined && selected !== null && ![0, 1, 2, 3].includes(selected)) {
      return res.status(400).json({ error: 'Invalid option.' });
    }
    if (!isOpen(await getSession(candidateId), await getSettings())) {
      return res.status(403).json({ error: 'The exam time is over.' });
    }

    const existingResult = await pool.query('SELECT * FROM exam_progress WHERE candidate_id = $1 AND question_id = $2', [
      candidateId,
      questionId,
    ]);
    const existing = existingResult.rows[0];

    const nextSelected = selected !== undefined ? selected : existing?.selected ?? null;
    const nextMarked = marked !== undefined ? marked : existing?.marked ?? false;
    const nextVisited = visited !== undefined ? visited : existing?.visited ?? true;

    await pool.query(
      `INSERT INTO exam_progress (candidate_id, question_id, selected, marked, visited, updated_at)
       VALUES ($1, $2, $3, $4, $5, now())
       ON CONFLICT (candidate_id, question_id) DO UPDATE SET
         selected = excluded.selected, marked = excluded.marked, visited = excluded.visited, updated_at = excluded.updated_at`,
      [candidateId, questionId, nextSelected, nextMarked, nextVisited]
    );
    await pool.query('UPDATE candidates SET last_seen_at = now() WHERE candidate_id = $1', [candidateId]);

    res.json({ ok: true });
  })
);

// lightweight presence ping — the client calls this every ~20s while on the
// instructions or exam page, so the admin's live monitor can tell who's
// actually still there versus who closed the tab or lost connection.
// Also doubles as the channel candidates pick up an admin's "End Exam Now" on —
// examEnded in the response tells the client to auto-submit right away.
router.put(
  '/heartbeat',
  asyncHandler(async (req, res) => {
    const candidateId = req.auth!.candidateId!;
    await pool.query('UPDATE candidates SET last_seen_at = now() WHERE candidate_id = $1', [candidateId]);
    const settings = await getSettings();
    res.json({ ok: true, examEnded: !!settings.exam_ended_at });
  })
);

router.post(
  '/violation',
  asyncHandler(async (req, res) => {
    const candidateId = req.auth!.candidateId!;
    const { type } = req.body as { type?: string };
    await pool.query('INSERT INTO exam_violations (candidate_id, type) VALUES ($1, $2)', [candidateId, type || 'unknown']);
    const result = await pool.query('SELECT COUNT(*)::int as c FROM exam_violations WHERE candidate_id = $1', [candidateId]);
    res.json({ violationCount: result.rows[0].c });
  })
);

router.post(
  '/submit',
  asyncHandler(async (req, res) => {
    const candidateId = req.auth!.candidateId!;
    const candidateName = req.auth!.name!;
    const { answers: finalAnswers } = req.body as { answers?: Record<string, number> };
    const settings = await getSettings();

    const sessionResult = await pool.query('SELECT * FROM exam_sessions WHERE candidate_id = $1', [candidateId]);
    const session = sessionResult.rows[0];
    if (!session) return res.status(403).json({ error: 'You have not started this exam.' });
    if (session.submitted_at) {
      return res.status(409).json({ error: 'You have already submitted this exam.' });
    }

    const progressResult = await pool.query('SELECT question_id, selected FROM exam_progress WHERE candidate_id = $1', [
      candidateId,
    ]);
    const answers: Record<string, number> = {};
    for (const r of progressResult.rows) if (r.selected !== null && r.selected !== undefined) answers[r.question_id] = r.selected;
    if (finalAnswers && isOpen(session, settings)) {
      for (const [id, value] of Object.entries(finalAnswers)) if ([0, 1, 2, 3].includes(value)) answers[id] = value;
    }

    const questionsResult = await pool.query(`SELECT q.id, q.correct ${ACTIVE_QUESTIONS_SQL}`);
    const questions = questionsResult.rows as { id: string; correct: number }[];

    let score = 0;
    for (const q of questions) {
      if (answers[q.id] === undefined) continue;
      if (answers[q.id] === q.correct) score += Number(settings.marks_correct);
      else score -= Number(settings.marks_negative);
    }

    const submittedAt = new Date().toISOString();
    await pool.query(
      `INSERT INTO results (candidate_id, candidate_name, answers, score, total, submitted_at)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (candidate_id) DO UPDATE SET
         candidate_name = excluded.candidate_name, answers = excluded.answers, score = excluded.score,
         total = excluded.total, submitted_at = excluded.submitted_at`,
      [candidateId, candidateName, answers, score, questions.length, submittedAt]
    );

    await pool.query(
      `INSERT INTO exam_sessions (candidate_id, started_at, submitted_at) VALUES ($1, $2, $3)
       ON CONFLICT (candidate_id) DO UPDATE SET submitted_at = excluded.submitted_at`,
      [candidateId, session.started_at, submittedAt]
    );

    res.json({ score, total: questions.length, submittedAt });
  })
);

router.get(
  '/review',
  asyncHandler(async (req, res) => {
    const candidateId = req.auth!.candidateId!;
    // no answer key until this candidate has submitted the current paper
    if (!(await getSession(candidateId))?.submitted_at) {
      return res.status(403).json({ error: 'Submit the exam first.' });
    }
    const resultResult = await pool.query('SELECT * FROM results WHERE candidate_id = $1', [candidateId]);
    const result = resultResult.rows[0];
    if (!result) return res.status(404).json({ error: 'No submitted result found for this candidate yet.' });

    const questionsResult = await pool.query(`SELECT ${QUESTION_COLUMNS} ${ACTIVE_QUESTIONS_SQL} ${QUESTION_ORDER}`);

    res.json({
      candidateId: result.candidate_id,
      candidateName: result.candidate_name,
      score: Number(result.score),
      total: result.total,
      submittedAt: result.submitted_at,
      answers: result.answers,
      questions: questionsResult.rows.map((r) => rowToQuestion(r, true)),
    });
  })
);

export default router;
