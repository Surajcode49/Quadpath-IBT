import { Router } from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import mammoth from 'mammoth';
// pdf-parse has no types; require it dynamically to keep TS happy
// eslint-disable-next-line @typescript-eslint/no-var-requires
const pdfParse = require('pdf-parse');
import { pool } from '../db';
import { requireAdmin } from '../middleware/auth';
import { parseQuestionsFromText } from '../utils/parseQuestions';
import { asyncHandler } from '../utils/asyncHandler';

const router = Router();
router.use(requireAdmin);

const docUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024 } });

const uploadsDir = path.join(__dirname, '..', '..', 'uploads', 'questions');
if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });
const imageUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, uploadsDir),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase() || '.png';
      cb(null, `img_${Date.now()}_${Math.random().toString(36).slice(2, 8)}${ext}`);
    },
  }),
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (/^image\/(png|jpe?g|gif|webp)$/.test(file.mimetype)) cb(null, true);
    else cb(new Error('Only PNG, JPG, GIF or WEBP images are allowed.'));
  },
});

function uid() {
  return `q_${Math.random().toString(36).slice(2, 9)}`;
}

// Converts the HTML mammoth produces (with our custom upload:// image src values)
// into plain text, keeping an [IMAGE:filename] marker exactly where each image
// appeared so the question parser can associate it with the right question.
function htmlToTextWithImageMarkers(html: string): string {
  return html
    .replace(/<img[^>]*src="upload:\/\/([^"]+)"[^>]*>/g, '\n[IMAGE:$1]\n')
    .replace(/<\/(p|div|tr|li|h[1-6])>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .join('\n');
}

function rowToQuestion(r: any) {
  return {
    id: r.id,
    sectionId: r.section_id,
    text: r.text,
    imageUrl: r.image_path ? `/uploads/questions/${path.basename(r.image_path)}` : null,
    options: [r.option_a, r.option_b, r.option_c, r.option_d],
    correct: r.correct,
  };
}

// A question must always belong to a section, or it can silently vanish from the
// candidate-facing query. If the admin didn't pick one (or picked an invalid one),
// fall back to the first enabled section, then the first section at all, rather
// than ever writing a NULL section_id.
async function resolveSectionId(requested: number | null | undefined): Promise<number | null> {
  if (requested) {
    const check = await pool.query('SELECT id FROM sections WHERE id = $1', [requested]);
    if ((check.rowCount ?? 0) > 0) return requested;
  }
  const fallback = await pool.query(
    'SELECT id FROM sections ORDER BY enabled DESC, order_index ASC LIMIT 1'
  );
  return fallback.rows[0]?.id ?? null;
}

router.get(
  '/',
  asyncHandler(async (_req, res) => {
    const result = await pool.query(
      'SELECT id, section_id, text, image_path, option_a, option_b, option_c, option_d, correct FROM questions ORDER BY created_at ASC'
    );
    res.json(result.rows.map(rowToQuestion));
  })
);

router.post(
  '/upload-image',
  imageUpload.single('image'),
  asyncHandler(async (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'No image uploaded.' });
    res.status(201).json({ imageUrl: `/uploads/questions/${req.file.filename}` });
  })
);

router.post(
  '/',
  asyncHandler(async (req, res) => {
    const { text, imageUrl, options, correct, sectionId } = req.body as {
      text?: string;
      imageUrl?: string | null;
      options?: string[];
      correct?: number;
      sectionId?: number | null;
    };
    if (!text?.trim() && !imageUrl) {
      return res.status(400).json({ error: 'Provide question text, an image, or both.' });
    }
    if (!Array.isArray(options) || options.length !== 4 || options.some((o) => !o?.trim())) {
      return res.status(400).json({ error: 'Exactly 4 non-empty options are required.' });
    }
    if (typeof correct !== 'number' || correct < 0 || correct > 3) {
      return res.status(400).json({ error: 'A valid correct option (0-3) is required.' });
    }
    const resolvedSectionId = await resolveSectionId(sectionId);
    const id = uid();
    const imagePath = imageUrl ? path.basename(imageUrl) : null;
    await pool.query(
      `INSERT INTO questions (id, section_id, text, image_path, option_a, option_b, option_c, option_d, correct)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [id, resolvedSectionId, text?.trim() || '', imagePath, options[0].trim(), options[1].trim(), options[2].trim(), options[3].trim(), correct]
    );
    res.status(201).json({ id, sectionId: resolvedSectionId });
  })
);

router.put(
  '/:id',
  asyncHandler(async (req, res) => {
    const { text, imageUrl, options, correct, sectionId } = req.body as {
      text?: string;
      imageUrl?: string | null;
      options?: string[];
      correct?: number;
      sectionId?: number | null;
    };
    const existing = await pool.query('SELECT id FROM questions WHERE id = $1', [req.params.id]);
    if (existing.rowCount === 0) return res.status(404).json({ error: 'Question not found.' });
    if (!text?.trim() && !imageUrl) return res.status(400).json({ error: 'Provide question text, an image, or both.' });
    if (!Array.isArray(options) || options.length !== 4 || options.some((o) => !o?.trim())) {
      return res.status(400).json({ error: 'Exactly 4 non-empty options are required.' });
    }
    const resolvedSectionId = await resolveSectionId(sectionId);
    const imagePath = imageUrl ? path.basename(imageUrl) : null;
    await pool.query(
      `UPDATE questions SET section_id = $1, text = $2, image_path = $3, option_a = $4, option_b = $5, option_c = $6, option_d = $7, correct = $8 WHERE id = $9`,
      [resolvedSectionId, text?.trim() || '', imagePath, options[0].trim(), options[1].trim(), options[2].trim(), options[3].trim(), correct, req.params.id]
    );
    res.json({ ok: true });
  })
);

router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    await pool.query('DELETE FROM questions WHERE id = $1', [req.params.id]);
    res.json({ ok: true });
  })
);

// bulk delete a specific set of questions: POST /api/questions/bulk-delete { ids: [...] }
router.post(
  '/bulk-delete',
  asyncHandler(async (req, res) => {
    const { ids } = req.body as { ids?: string[] };
    if (!Array.isArray(ids) || ids.length === 0) return res.status(400).json({ error: 'No questions selected.' });
    const result = await pool.query('DELETE FROM questions WHERE id = ANY($1::text[])', [ids]);
    res.json({ deleted: result.rowCount ?? 0 });
  })
);

// delete every question in one section at once (e.g. clear a whole subject's paper and re-import)
router.post(
  '/delete-by-section',
  asyncHandler(async (req, res) => {
    const { sectionId } = req.body as { sectionId?: number };
    if (!sectionId) return res.status(400).json({ error: 'sectionId is required.' });
    const result = await pool.query('DELETE FROM questions WHERE section_id = $1', [sectionId]);
    res.json({ deleted: result.rowCount ?? 0 });
  })
);

// delete every question (danger zone - confirmed in the UI before calling)
router.post(
  '/delete-all',
  asyncHandler(async (_req, res) => {
    const result = await pool.query('DELETE FROM questions');
    res.json({ deleted: result.rowCount ?? 0 });
  })
);

// --- Document import: PDF / DOCX -> extracted text ---
router.post(
  '/import/extract',
  docUpload.single('file'),
  asyncHandler(async (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'No file uploaded.' });
    const name = req.file.originalname.toLowerCase();
    try {
      let text = '';
      if (name.endsWith('.pdf')) {
        const result = await pdfParse(req.file.buffer);
        text = result.text || '';
      } else if (name.endsWith('.docx')) {
        let imgCount = 0;
        const result = await mammoth.convertToHtml(
          { buffer: req.file.buffer },
          {
            convertImage: mammoth.images.imgElement(async (image) => {
              const imgBuf = await image.readAsBuffer();
              const ext = (image.contentType || 'image/png').split('/')[1]?.replace('jpeg', 'jpg') || 'png';
              imgCount += 1;
              const filename = `docximg_${Date.now()}_${imgCount}_${Math.random().toString(36).slice(2, 6)}.${ext}`;
              fs.writeFileSync(path.join(uploadsDir, filename), imgBuf);
              return { src: `upload://${filename}` };
            }),
          }
        );
        text = htmlToTextWithImageMarkers(result.value || '');
      } else {
        return res.status(400).json({ error: 'Please upload a .pdf or .docx file.' });
      }
      res.json({ text });
    } catch (err) {
      res.status(422).json({ error: 'Could not read that document. Try a different file or paste the text directly.' });
    }
  })
);

router.post(
  '/import/parse',
  asyncHandler(async (req, res) => {
    const { text } = req.body as { text?: string };
    if (!text?.trim()) return res.status(400).json({ error: 'No text provided.' });
    const result = parseQuestionsFromText(text);
    res.json({
      parsed: result.parsed.map((q) => ({
        ...q,
        imageUrl: q.imagePath ? `/uploads/questions/${q.imagePath}` : null,
      })),
      errors: result.errors,
    });
  })
);

router.post(
  '/import/commit',
  asyncHandler(async (req, res) => {
    const { questions, sectionId } = req.body as {
      questions?: { text: string; options: string[]; correct: number; imagePath?: string }[];
      sectionId?: number | null;
    };
    if (!Array.isArray(questions) || questions.length === 0) {
      return res.status(400).json({ error: 'No questions to import.' });
    }
    const resolvedSectionId = await resolveSectionId(sectionId);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      for (const q of questions) {
        await client.query(
          `INSERT INTO questions (id, section_id, text, image_path, option_a, option_b, option_c, option_d, correct) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [uid(), resolvedSectionId, q.text, q.imagePath ? path.basename(q.imagePath) : null, q.options[0], q.options[1], q.options[2], q.options[3], q.correct]
        );
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
    res.status(201).json({ imported: questions.length, sectionId: resolvedSectionId });
  })
);

export default router;
