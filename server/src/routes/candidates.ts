import { Router } from 'express';
import bcrypt from 'bcrypt';
import { pool } from '../db';
import { requireAdmin } from '../middleware/auth';
import { asyncHandler } from '../utils/asyncHandler';
import { parseCandidateList } from '../utils/parseCandidateList';

const router = Router();
router.use(requireAdmin);

router.get(
  '/',
  asyncHandler(async (_req, res) => {
    const result = await pool.query('SELECT candidate_id as "candidateId", name FROM candidates ORDER BY created_at DESC');
    res.json(result.rows);
  })
);

const ONLINE_THRESHOLD_SECONDS = 45;

// Live exam monitor: for every candidate, whether they've logged in, started,
// how far they've progressed, and a computed status (online & progressing fine,
// stalled/offline mid-exam, waiting to start, or finished).
router.get(
  '/live-status',
  asyncHandler(async (_req, res) => {
    const settingsResult = await pool.query('SELECT max_violations FROM settings WHERE id = 1');
    const maxViolations = settingsResult.rows[0].max_violations;

    const questionCountResult = await pool.query(
      `SELECT COUNT(*)::int as c FROM questions q LEFT JOIN sections s ON s.id = q.section_id WHERE s.enabled = TRUE OR q.section_id IS NULL`
    );
    const totalQuestions = questionCountResult.rows[0].c;

    const result = await pool.query(`
      SELECT
        c.candidate_id, c.name, c.last_login_at, c.last_seen_at,
        es.started_at, es.submitted_at,
        COALESCE(pc.answered, 0)::int as answered,
        COALESCE(vc.violations, 0)::int as violations
      FROM candidates c
      LEFT JOIN exam_sessions es ON es.candidate_id = c.candidate_id
      LEFT JOIN (
        SELECT candidate_id, COUNT(*) as answered FROM exam_progress WHERE selected IS NOT NULL GROUP BY candidate_id
      ) pc ON pc.candidate_id = c.candidate_id
      LEFT JOIN (
        SELECT candidate_id, COUNT(*) as violations FROM exam_violations GROUP BY candidate_id
      ) vc ON vc.candidate_id = c.candidate_id
      ORDER BY
        CASE WHEN es.started_at IS NOT NULL AND es.submitted_at IS NULL THEN 0
             WHEN c.last_login_at IS NOT NULL AND es.started_at IS NULL THEN 1
             WHEN es.submitted_at IS NOT NULL THEN 2
             ELSE 3 END,
        c.name ASC
    `);

    const now = Date.now();
    const rows = result.rows.map((r: any) => {
      const online = r.last_seen_at ? now - new Date(r.last_seen_at).getTime() <= ONLINE_THRESHOLD_SECONDS * 1000 : false;
      let status: 'not_logged_in' | 'waiting' | 'smooth' | 'stalled' | 'submitted';
      if (r.submitted_at) status = 'submitted';
      else if (r.started_at) status = online && r.violations < maxViolations ? 'smooth' : 'stalled';
      else if (r.last_login_at) status = 'waiting';
      else status = 'not_logged_in';

      return {
        candidateId: r.candidate_id,
        name: r.name,
        loggedIn: !!r.last_login_at,
        lastLoginAt: r.last_login_at,
        lastSeenAt: r.last_seen_at,
        online,
        started: !!r.started_at,
        startedAt: r.started_at,
        submitted: !!r.submitted_at,
        submittedAt: r.submitted_at,
        answered: r.answered,
        totalQuestions,
        violations: r.violations,
        status,
      };
    });

    res.json({ maxViolations, totalQuestions, candidates: rows });
  })
);

router.post(
  '/',
  asyncHandler(async (req, res) => {
    const { candidateId, password, name } = req.body as { candidateId?: string; password?: string; name?: string };
    if (!candidateId?.trim() || !password?.trim() || !name?.trim()) {
      return res.status(400).json({ error: 'Candidate ID, password and name are all required.' });
    }
    const existing = await pool.query('SELECT candidate_id FROM candidates WHERE lower(candidate_id) = lower($1)', [
      candidateId.trim(),
    ]);
    if ((existing.rowCount ?? 0) > 0) return res.status(409).json({ error: 'That Candidate ID is already in use.' });

    const hash = await bcrypt.hash(password, 10);
    await pool.query('INSERT INTO candidates (candidate_id, password_hash, name) VALUES ($1, $2, $3)', [
      candidateId.trim(),
      hash,
      name.trim(),
    ]);
    res.status(201).json({ candidateId: candidateId.trim(), name: name.trim() });
  })
);

function randomNumericPassword(length = 4): string {
  let out = '';
  for (let i = 0; i < length; i++) out += Math.floor(Math.random() * 10);
  return out;
}
function csvEscape(value: string): string {
  if (/[",\n]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

router.post(
  '/bulk-generate',
  asyncHandler(async (req, res) => {
    const { count, prefix, namePrefix, password, passwordLength } = req.body as {
      count?: number;
      prefix?: string;
      namePrefix?: string;
      password?: string;
      passwordLength?: number;
    };
    const n = Number(count);
    if (!n || n < 1 || n > 5000) {
      return res.status(400).json({ error: 'Enter a candidate count between 1 and 5000.' });
    }
    const idPrefix = (prefix?.trim() || 'CAND').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const displayNamePrefix = namePrefix?.trim() || 'Candidate';

    // One shared password for the entire batch. If the admin didn't specify one,
    // auto-generate a numeric one (default 4 digits). Every candidate in this
    // batch gets the same password; only the ID and name differ per row.
    let sharedPassword = password?.trim();
    if (sharedPassword) {
      if (!/^\d+$/.test(sharedPassword)) {
        return res.status(400).json({ error: 'Password must be numeric only (digits 0-9).' });
      }
    } else {
      const len = Number(passwordLength) > 0 ? Number(passwordLength) : 4;
      sharedPassword = randomNumericPassword(len);
    }
    const sharedHash = await bcrypt.hash(sharedPassword, 10);

    const existingIds = await pool.query('SELECT candidate_id FROM candidates WHERE candidate_id LIKE $1', [`${idPrefix}%`]);
    let maxN = 0;
    for (const row of existingIds.rows as { candidate_id: string }[]) {
      const m = row.candidate_id.match(new RegExp(`^${idPrefix}(\\d+)$`));
      if (m) maxN = Math.max(maxN, parseInt(m[1], 10));
    }

    const generated: { candidateId: string; name: string }[] = [];
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      for (let i = 1; i <= n; i++) {
        const seq = maxN + i;
        const candidateId = `${idPrefix}${String(seq).padStart(4, '0')}`;
        const name = `${displayNamePrefix} ${seq}`;
        await client.query('INSERT INTO candidates (candidate_id, password_hash, name) VALUES ($1, $2, $3)', [
          candidateId,
          sharedHash,
          name,
        ]);
        generated.push({ candidateId, name });
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    const csvRows = [
      'Candidate ID,Password,Name',
      ...generated.map((g) => `${g.candidateId},${sharedPassword},${csvEscape(g.name)}`),
    ];
    const csv = csvRows.join('\n');

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="candidate-credentials-${Date.now()}.csv"`);
    res.send(csv);
  })
);

router.put(
  '/:candidateId',
  asyncHandler(async (req, res) => {
    const { candidateId } = req.params;
    const { password, name } = req.body as { password?: string; name?: string };
    const existing = await pool.query('SELECT candidate_id FROM candidates WHERE candidate_id = $1', [candidateId]);
    if (existing.rowCount === 0) return res.status(404).json({ error: 'Candidate not found.' });

    if (name?.trim()) await pool.query('UPDATE candidates SET name = $1 WHERE candidate_id = $2', [name.trim(), candidateId]);
    if (password?.trim()) {
      const hash = await bcrypt.hash(password, 10);
      await pool.query('UPDATE candidates SET password_hash = $1 WHERE candidate_id = $2', [hash, candidateId]);
    }
    res.json({ ok: true });
  })
);

router.delete(
  '/:candidateId',
  asyncHandler(async (req, res) => {
    await pool.query('DELETE FROM candidates WHERE candidate_id = $1', [req.params.candidateId]);
    res.json({ ok: true });
  })
);

// bulk delete a specific set of candidates: DELETE /api/candidates/bulk { candidateIds: [...] }
router.post(
  '/bulk-delete',
  asyncHandler(async (req, res) => {
    const { candidateIds } = req.body as { candidateIds?: string[] };
    if (!Array.isArray(candidateIds) || candidateIds.length === 0) {
      return res.status(400).json({ error: 'No candidates selected.' });
    }
    const result = await pool.query('DELETE FROM candidates WHERE candidate_id = ANY($1::text[])', [candidateIds]);
    res.json({ deleted: result.rowCount ?? 0 });
  })
);

// delete every candidate whose ID starts with the given prefix (e.g. clear a whole generated batch)
router.post(
  '/bulk-delete-by-prefix',
  asyncHandler(async (req, res) => {
    const { prefix } = req.body as { prefix?: string };
    if (!prefix?.trim()) return res.status(400).json({ error: 'Prefix is required.' });
    const result = await pool.query('DELETE FROM candidates WHERE candidate_id LIKE $1', [`${prefix.trim().toUpperCase()}%`]);
    res.json({ deleted: result.rowCount ?? 0 });
  })
);

// delete every candidate (danger zone - confirmed in the UI before calling)
router.post(
  '/delete-all',
  asyncHandler(async (_req, res) => {
    const result = await pool.query('DELETE FROM candidates');
    res.json({ deleted: result.rowCount ?? 0 });
  })
);

function resolveSharedPassword(password: string | undefined, passwordLength: number | undefined): string | { error: string } {
  const trimmed = password?.trim();
  if (trimmed) {
    if (!/^\d+$/.test(trimmed)) return { error: 'Password must be numeric only (digits 0-9).' };
    return trimmed;
  }
  const len = Number(passwordLength) > 0 ? Number(passwordLength) : 4;
  return randomNumericPassword(len);
}

// --- Import candidates from a client-supplied ID/name list (e.g. their own roll numbers, DOB-as-ID, etc.) ---
// preview parse only, no DB write
router.post(
  '/import-list/parse',
  asyncHandler(async (req, res) => {
    const { text } = req.body as { text?: string };
    if (!text?.trim()) return res.status(400).json({ error: 'No text provided.' });
    const result = parseCandidateList(text);
    res.json(result);
  })
);

// commit a previously-previewed list with one shared password for all of them
router.post(
  '/import-list/commit',
  asyncHandler(async (req, res) => {
    const { rows, password, passwordLength } = req.body as {
      rows?: { candidateId: string; name: string }[];
      password?: string;
      passwordLength?: number;
    };
    if (!Array.isArray(rows) || rows.length === 0) {
      return res.status(400).json({ error: 'No candidates to import.' });
    }
    const sharedPassword = resolveSharedPassword(password, passwordLength);
    if (typeof sharedPassword === 'object') return res.status(400).json(sharedPassword);
    const sharedHash = await bcrypt.hash(sharedPassword, 10);

    const created: { candidateId: string; name: string }[] = [];
    const skipped: string[] = [];
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      for (const row of rows) {
        const id = row.candidateId.trim();
        if (!id) continue;
        const existing = await client.query('SELECT candidate_id FROM candidates WHERE lower(candidate_id) = lower($1)', [id]);
        if ((existing.rowCount ?? 0) > 0) {
          skipped.push(id);
          continue;
        }
        await client.query('INSERT INTO candidates (candidate_id, password_hash, name) VALUES ($1, $2, $3)', [
          id,
          sharedHash,
          row.name?.trim() || id,
        ]);
        created.push({ candidateId: id, name: row.name?.trim() || id });
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    const csvRows = [
      'Candidate ID,Password,Name',
      ...created.map((g) => `${g.candidateId},${sharedPassword},${csvEscape(g.name)}`),
    ];
    if (skipped.length > 0) {
      csvRows.push('');
      csvRows.push(`Skipped (already existed): ${skipped.join('; ')}`);
    }
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="imported-candidate-credentials-${Date.now()}.csv"`);
    res.send(csvRows.join('\n'));
  })
);

// --- Reset candidates for a second paper: same IDs, new shared password, clears in-progress exam state ---
// Note: this does NOT touch the results table — the previous paper's score for each
// candidate stays until they submit the new paper, at which point it is overwritten
// (results are keyed one-per-candidate). The admin UI warns about exporting the report first.
router.post(
  '/reset-round',
  asyncHandler(async (req, res) => {
    const { candidateIds, password, passwordLength } = req.body as {
      candidateIds?: string[];
      password?: string;
      passwordLength?: number;
    };
    const sharedPassword = resolveSharedPassword(password, passwordLength);
    if (typeof sharedPassword === 'object') return res.status(400).json(sharedPassword);
    const sharedHash = await bcrypt.hash(sharedPassword, 10);

    const targetAll = !Array.isArray(candidateIds) || candidateIds.length === 0;

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      let affected: { candidate_id: string; name: string }[];
      if (targetAll) {
        const all = await client.query('SELECT candidate_id, name FROM candidates');
        affected = all.rows;
        await client.query('DELETE FROM exam_progress');
        await client.query('DELETE FROM exam_sessions');
        await client.query('UPDATE candidates SET password_hash = $1', [sharedHash]);
      } else {
        const rows = await client.query('SELECT candidate_id, name FROM candidates WHERE candidate_id = ANY($1::text[])', [
          candidateIds,
        ]);
        affected = rows.rows;
        await client.query('DELETE FROM exam_progress WHERE candidate_id = ANY($1::text[])', [candidateIds]);
        await client.query('DELETE FROM exam_sessions WHERE candidate_id = ANY($1::text[])', [candidateIds]);
        await client.query('UPDATE candidates SET password_hash = $1 WHERE candidate_id = ANY($2::text[])', [
          sharedHash,
          candidateIds,
        ]);
      }
      await client.query('COMMIT');

      const csvRows = [
        'Candidate ID,Password,Name',
        ...affected.map((g) => `${g.candidate_id},${sharedPassword},${csvEscape(g.name)}`),
      ];
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', `attachment; filename="round-2-credentials-${Date.now()}.csv"`);
      res.send(csvRows.join('\n'));
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  })
);

export default router;
