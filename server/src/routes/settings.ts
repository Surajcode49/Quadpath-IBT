import { Router } from 'express';
import bcrypt from 'bcrypt';
import multer from 'multer';
import { keepUpload } from '../utils/uploadStore';
import path from 'path';
import fs from 'fs';
import { pool } from '../db';
import { requireAdmin, requireAuth } from '../middleware/auth';
import { asyncHandler } from '../utils/asyncHandler';

const router = Router();

function logoUrl(logoPath: string | null): string | null {
  return logoPath ? `/uploads/branding/${path.basename(logoPath)}` : null;
}

function rowToSettings(r: any) {
  return {
    examTitle: r.exam_title,
    timerMinutes: r.timer_minutes,
    instructions: r.instructions,
    published: !!r.published,
    marksCorrect: Number(r.marks_correct),
    marksNegative: Number(r.marks_negative),
    maxViolations: r.max_violations,
    coachingName: r.coaching_name || '',
    logoUrl: logoUrl(r.logo_path),
    instructionsImageUrl: logoUrl(r.instructions_image_path),
    examEnded: !!r.exam_ended_at,
    examEndedAt: r.exam_ended_at,
  };
}

// Public: no auth required. Only the branding-safe subset — used by the landing
// page before anyone has logged in, so it must never leak marking scheme, max
// violations, instructions, etc.
router.get(
  '/public',
  asyncHandler(async (_req, res) => {
    const result = await pool.query('SELECT exam_title, coaching_name, logo_path, published FROM settings WHERE id = 1');
    const r = result.rows[0];
    res.json({
      examTitle: r.exam_title,
      coachingName: r.coaching_name || '',
      logoUrl: logoUrl(r.logo_path),
      published: !!r.published,
    });
  })
);

router.get(
  '/',
  requireAuth,
  asyncHandler(async (_req, res) => {
    const result = await pool.query('SELECT * FROM settings WHERE id = 1');
    res.json(rowToSettings(result.rows[0]));
  })
);

router.put(
  '/',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const { examTitle, timerMinutes, instructions, marksCorrect, marksNegative, maxViolations, coachingName } = req.body as {
      examTitle?: string;
      timerMinutes?: number;
      instructions?: string;
      marksCorrect?: number;
      marksNegative?: number;
      maxViolations?: number;
      coachingName?: string;
    };
    await pool.query(
      `UPDATE settings SET exam_title = $1, timer_minutes = $2, instructions = $3, marks_correct = $4, marks_negative = $5, max_violations = $6, coaching_name = $7 WHERE id = 1`,
      [
        examTitle?.trim() || 'Exam',
        Number(timerMinutes) > 0 ? Number(timerMinutes) : 30,
        instructions ?? '',
        Number.isFinite(Number(marksCorrect)) ? Number(marksCorrect) : 1,
        Number.isFinite(Number(marksNegative)) ? Number(marksNegative) : 0,
        Number(maxViolations) > 0 ? Number(maxViolations) : 3,
        coachingName ?? '',
      ]
    );
    res.json({ ok: true });
  })
);

router.put(
  '/publish',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const { published } = req.body as { published?: boolean };
    await pool.query('UPDATE settings SET published = $1 WHERE id = 1', [!!published]);
    res.json({ ok: true, published: !!published });
  })
);

// Admin-triggered "End Exam Now": force-ends the exam for every candidate who is
// currently in progress, before the timer runs out. Candidates are not kicked out
// immediately — their browser picks this up on its next heartbeat/progress check
// (within ~20s) and auto-submits whatever they've answered so far, same as a normal
// timeout. Does not affect candidates who haven't started or already submitted.
router.put(
  '/end-exam',
  requireAdmin,
  asyncHandler(async (_req, res) => {
    await pool.query('UPDATE settings SET exam_ended_at = now() WHERE id = 1');
    res.json({ ok: true, examEnded: true });
  })
);

// Undo an accidental "End Exam Now" — lets already-open candidate tabs keep going.
// Anyone who was already auto-submitted because of the end-exam trigger stays submitted.
router.put(
  '/resume-exam',
  requireAdmin,
  asyncHandler(async (_req, res) => {
    await pool.query('UPDATE settings SET exam_ended_at = NULL WHERE id = 1');
    res.json({ ok: true, examEnded: false });
  })
);

router.put(
  '/admin-password',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const { password } = req.body as { password?: string };
    if (!password?.trim()) return res.status(400).json({ error: 'Password is required.' });
    const hash = await bcrypt.hash(password, 10);
    await pool.query('UPDATE settings SET admin_password_hash = $1 WHERE id = 1', [hash]);
    res.json({ ok: true });
  })
);

// --- Coaching logo upload ---
const brandingDir = path.join(__dirname, '..', '..', 'uploads', 'branding');
if (!fs.existsSync(brandingDir)) fs.mkdirSync(brandingDir, { recursive: true });
const logoUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, brandingDir),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase() || '.png';
      cb(null, `logo_${Date.now()}${ext}`);
    },
  }),
  limits: { fileSize: 4 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (/^image\/(png|jpe?g|gif|webp|svg\+xml)$/.test(file.mimetype)) cb(null, true);
    else cb(new Error('Only PNG, JPG, GIF, WEBP or SVG images are allowed.'));
  },
});

router.post(
  '/logo',
  requireAdmin,
  logoUpload.single('logo'),
  asyncHandler(async (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'No logo uploaded.' });
    await keepUpload('branding', req.file.filename);
    await pool.query('UPDATE settings SET logo_path = $1 WHERE id = 1', [req.file.filename]);
    res.status(201).json({ logoUrl: `/uploads/branding/${req.file.filename}` });
  })
);

router.delete(
  '/logo',
  requireAdmin,
  asyncHandler(async (_req, res) => {
    await pool.query('UPDATE settings SET logo_path = NULL WHERE id = 1');
    res.json({ ok: true });
  })
);

// --- Instructions image upload (shown alongside the text instructions to candidates) ---
const instructionsImageUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, brandingDir),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase() || '.png';
      cb(null, `instr_${Date.now()}${ext}`);
    },
  }),
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (/^image\/(png|jpe?g|gif|webp)$/.test(file.mimetype)) cb(null, true);
    else cb(new Error('Only PNG, JPG, GIF or WEBP images are allowed.'));
  },
});

router.post(
  '/instructions-image',
  requireAdmin,
  instructionsImageUpload.single('image'),
  asyncHandler(async (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'No image uploaded.' });
    await keepUpload('branding', req.file.filename);
    await pool.query('UPDATE settings SET instructions_image_path = $1 WHERE id = 1', [req.file.filename]);
    res.status(201).json({ instructionsImageUrl: `/uploads/branding/${req.file.filename}` });
  })
);

router.delete(
  '/instructions-image',
  requireAdmin,
  asyncHandler(async (_req, res) => {
    await pool.query('UPDATE settings SET instructions_image_path = NULL WHERE id = 1');
    res.json({ ok: true });
  })
);

export default router;
