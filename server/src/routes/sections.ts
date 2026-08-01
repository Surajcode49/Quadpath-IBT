import { Router } from 'express';
import { pool } from '../db';
import { requireAdmin, requireAuth } from '../middleware/auth';
import { asyncHandler } from '../utils/asyncHandler';

const router = Router();

router.get(
  '/',
  requireAuth,
  asyncHandler(async (req, res) => {
    const onlyEnabled = req.auth?.role === 'candidate';
    const result = onlyEnabled
      ? await pool.query('SELECT id, name, enabled FROM sections WHERE enabled = TRUE ORDER BY order_index ASC')
      : await pool.query('SELECT id, name, enabled FROM sections ORDER BY order_index ASC');
    res.json(result.rows);
  })
);

router.put(
  '/:id',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const { name, enabled } = req.body as { name?: string; enabled?: boolean };
    const existing = await pool.query('SELECT id FROM sections WHERE id = $1', [req.params.id]);
    if (existing.rowCount === 0) return res.status(404).json({ error: 'Section not found.' });
    if (name?.trim()) await pool.query('UPDATE sections SET name = $1 WHERE id = $2', [name.trim(), req.params.id]);
    if (typeof enabled === 'boolean') {
      await pool.query('UPDATE sections SET enabled = $1 WHERE id = $2', [enabled, req.params.id]);
    }
    res.json({ ok: true });
  })
);

router.post(
  '/',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const { name } = req.body as { name?: string };
    if (!name?.trim()) return res.status(400).json({ error: 'Section name is required.' });
    const maxOrder = await pool.query('SELECT COALESCE(MAX(order_index), -1) as m FROM sections');
    const result = await pool.query('INSERT INTO sections (name, enabled, order_index) VALUES ($1, TRUE, $2) RETURNING id', [
      name.trim(),
      maxOrder.rows[0].m + 1,
    ]);
    res.status(201).json({ id: result.rows[0].id, name: name.trim(), enabled: true });
  })
);

router.delete(
  '/:id',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const inUse = await pool.query('SELECT COUNT(*)::int as c FROM questions WHERE section_id = $1', [req.params.id]);
    if (inUse.rows[0].c > 0) {
      return res
        .status(409)
        .json({ error: `Cannot delete — ${inUse.rows[0].c} question(s) are assigned to this section. Reassign or delete them first.` });
    }
    await pool.query('DELETE FROM sections WHERE id = $1', [req.params.id]);
    res.json({ ok: true });
  })
);

export default router;
