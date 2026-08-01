import { Router } from 'express';
import bcrypt from 'bcrypt';
import { pool } from '../db';
import { requireAdmin } from '../middleware/auth';
import { asyncHandler } from '../utils/asyncHandler';

const router = Router();
router.use(requireAdmin);

router.get(
  '/',
  asyncHandler(async (_req, res) => {
    const result = await pool.query('SELECT candidate_id as "candidateId", name FROM candidates ORDER BY created_at DESC');
    res.json(result.rows);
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

export default router;
