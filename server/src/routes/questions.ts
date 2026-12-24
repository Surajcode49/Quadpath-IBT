import { Router } from 'express';
import multer from 'multer';
import { keepUpload } from '../utils/uploadStore';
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
import { QUESTION_COLUMNS, rowToQuestion } from '../utils/questionRow';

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
      // "pdf_" marks pictures cut by the automatic import (the UI shows them at paper size)
      const prefix = file.originalname.startsWith('pdf_') ? 'pdf' : 'img';
      cb(null, `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}${ext}`);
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
      `SELECT ${QUESTION_COLUMNS} FROM questions q LEFT JOIN sections s ON s.id = q.section_id ORDER BY COALESCE(s.order_index, 999), q.seq ASC`
    );
    res.json(result.rows.map((r) => rowToQuestion(r, true)));
  })
);

interface QuestionBody {
  text?: string;
  imageUrl?: string | null;
  imagePath?: string | null;
  options?: string[];
  optionImages?: (string | null)[];
  correct?: number;
  sectionId?: number | null;
}

/** validates one question and returns its column values, or an error message */
function toColumns(q: QuestionBody): { error: string } | { values: unknown[] } {
  const image = q.imageUrl || q.imagePath || null;
  const options = [0, 1, 2, 3].map((i) => (q.options?.[i] ?? '').trim());
  const optionImages = [0, 1, 2, 3].map((i) => (q.optionImages?.[i] ? path.basename(q.optionImages[i] as string) : null));
  if (!q.text?.trim() && !image) return { error: 'Provide question text, an image, or both.' };
  // with no option text or picture at all, the four options must be visible in the question picture
  const insideQuestionImage = !!image && options.every((o, i) => !o && !optionImages[i]);
  if (!insideQuestionImage && options.some((o, i) => !o && !optionImages[i])) {
    return { error: 'Each of the 4 options needs text or a picture.' };
  }
  if (!Number.isInteger(q.correct) || q.correct! < 0 || q.correct! > 3) return { error: 'A valid correct option (A-D) is required.' };
  return { values: [q.text?.trim() || '', image ? path.basename(image) : null, ...options, ...optionImages, q.correct] };
}

const INSERT_SQL = `INSERT INTO questions
  (id, section_id, text, image_path, option_a, option_b, option_c, option_d,
   option_a_image, option_b_image, option_c_image, option_d_image, correct)
  VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`;

router.post(
  '/upload-image',
  imageUpload.single('image'),
  asyncHandler(async (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'No image uploaded.' });
    await keepUpload('questions', req.file.filename);
    res.status(201).json({ imageUrl: `/uploads/questions/${req.file.filename}` });
  })
);

router.post(
  '/',
  asyncHandler(async (req, res) => {
    const columns = toColumns(req.body);
    if ('error' in columns) return res.status(400).json(columns);
    const sectionId = await resolveSectionId(req.body.sectionId);
    const id = uid();
    await pool.query(INSERT_SQL, [id, sectionId, ...columns.values]);
    res.status(201).json({ id, sectionId });
  })
);

router.put(
  '/:id',
  asyncHandler(async (req, res) => {
    const columns = toColumns(req.body);
    if ('error' in columns) return res.status(400).json(columns);
    const sectionId = await resolveSectionId(req.body.sectionId);
    const result = await pool.query(
      `UPDATE questions SET section_id = $2, text = $3, image_path = $4, option_a = $5, option_b = $6, option_c = $7, option_d = $8,
         option_a_image = $9, option_b_image = $10, option_c_image = $11, option_d_image = $12, correct = $13 WHERE id = $1`,
      [req.params.id, sectionId, ...columns.values]
    );
    if (result.rowCount === 0) return res.status(404).json({ error: 'Question not found.' });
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
              await keepUpload('questions', filename);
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
    const { questions, sectionId, replace } = req.body as { questions?: QuestionBody[]; sectionId?: number | null; replace?: boolean };
    if (!Array.isArray(questions) || questions.length === 0) {
      return res.status(400).json({ error: 'No questions to import.' });
    }
    const rows: unknown[][] = [];
    for (let i = 0; i < questions.length; i++) {
      const columns = toColumns(questions[i]);
      if ('error' in columns) return res.status(400).json({ error: `Question ${i + 1}: ${columns.error}` });
      rows.push(columns.values);
    }
    const resolvedSectionId = await resolveSectionId(sectionId);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      if (replace) await client.query('DELETE FROM questions WHERE section_id = $1', [resolvedSectionId]);
      for (const values of rows) await client.query(INSERT_SQL, [uid(), resolvedSectionId, ...values]);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
    res.status(201).json({ imported: rows.length, sectionId: resolvedSectionId });
  })
);

export default router;
