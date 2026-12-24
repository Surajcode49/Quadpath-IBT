import { Router } from 'express';
import bcrypt from 'bcrypt';
import { pool } from '../db';
import { signToken } from '../middleware/auth';
import { asyncHandler } from '../utils/asyncHandler';
import { isLocked, recordFail, recordSuccess } from '../utils/loginThrottle';

const LOCKED = { error: 'Too many wrong attempts. Please wait one minute and try again.' };

const router = Router();

router.post(
  '/admin-login',
  asyncHandler(async (req, res) => {
    const { password } = req.body as { password?: string };
    if (!password) return res.status(400).json({ error: 'Password is required.' });

    const key = `admin|${req.ip}`;
    if (isLocked(key)) return res.status(429).json(LOCKED);

    const result = await pool.query('SELECT admin_password_hash FROM settings WHERE id = 1');
    const row = result.rows[0] as { admin_password_hash: string } | undefined;
    if (!row || !(await bcrypt.compare(password, row.admin_password_hash))) {
      recordFail(key);
      return res.status(401).json({ error: 'Incorrect admin password.' });
    }

    recordSuccess(key);
    const token = signToken({ role: 'admin' });
    res.json({ token });
  })
);

router.post(
  '/candidate-login',
  asyncHandler(async (req, res) => {
    const { candidateId, password } = req.body as { candidateId?: string; password?: string };
    if (!candidateId || !password) return res.status(400).json({ error: 'Candidate ID and password are required.' });

    const key = `${candidateId.trim().toLowerCase()}|${req.ip}`;
    if (isLocked(key)) return res.status(429).json(LOCKED);

    const result = await pool.query(
      'SELECT candidate_id, password_hash, name FROM candidates WHERE lower(candidate_id) = lower($1)',
      [candidateId.trim()]
    );
    const row = result.rows[0] as { candidate_id: string; password_hash: string; name: string } | undefined;

    if (!row || !(await bcrypt.compare(password, row.password_hash))) {
      recordFail(key);
      return res.status(401).json({ error: 'Invalid ID or password. Please check your credentials and try again.' });
    }

    recordSuccess(key);
    const token = signToken({ role: 'candidate', candidateId: row.candidate_id, name: row.name });
    await pool.query('UPDATE candidates SET last_login_at = now(), last_seen_at = now() WHERE candidate_id = $1', [
      row.candidate_id,
    ]);
    res.json({ token, candidate: { candidateId: row.candidate_id, name: row.name } });
  })
);

export default router;
