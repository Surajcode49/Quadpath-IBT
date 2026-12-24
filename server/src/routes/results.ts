import { Router } from 'express';
import { ZipArchive } from 'archiver';
import fs from 'fs';
import path from 'path';
import { QUESTION_COLUMNS, QUESTION_ORDER } from '../utils/questionRow';
import { pool } from '../db';
import { requireAdmin } from '../middleware/auth';
import { asyncHandler } from '../utils/asyncHandler';
import { renderCandidateResultPdf, PdfQuestion, PdfSection } from '../utils/generateResultPdf';

const router = Router();
router.use(requireAdmin);

router.get(
  '/',
  asyncHandler(async (_req, res) => {
    const result = await pool.query(
      `SELECT candidate_id as "candidateId", candidate_name as "candidateName", score, total, submitted_at as "submittedAt"
       FROM results ORDER BY submitted_at DESC`
    );
    res.json(result.rows.map((r) => ({ ...r, score: Number(r.score) })));
  })
);

function csvEscape(value: string): string {
  if (/[",\n]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

// Full report: one row per candidate, overall marks breakdown plus a correct/total
// breakdown per section, in submission order — meant to be handed straight to a
// coaching institute.
router.get(
  '/export',
  asyncHandler(async (_req, res) => {
    const settingsResult = await pool.query('SELECT marks_correct, marks_negative FROM settings WHERE id = 1');
    const marksCorrect = Number(settingsResult.rows[0].marks_correct);
    const marksNegative = Number(settingsResult.rows[0].marks_negative);

    const sectionsResult = await pool.query('SELECT id, name FROM sections ORDER BY order_index ASC');
    const sections = sectionsResult.rows as { id: number; name: string }[];

    const questionsResult = await pool.query(
      `SELECT q.id, q.section_id, q.correct FROM questions q LEFT JOIN sections s ON s.id = q.section_id WHERE s.enabled = TRUE OR q.section_id IS NULL`
    );
    const questions = questionsResult.rows as { id: string; section_id: number | null; correct: number }[];
    const questionsBySection = new Map<number, typeof questions>();
    for (const q of questions) {
      if (q.section_id === null) continue;
      if (!questionsBySection.has(q.section_id)) questionsBySection.set(q.section_id, []);
      questionsBySection.get(q.section_id)!.push(q);
    }

    const resultsResult = await pool.query(
      `SELECT candidate_id, candidate_name, answers, score, total, submitted_at FROM results ORDER BY submitted_at ASC`
    );

    const header = [
      'Candidate ID',
      'Name',
      'Attempted',
      'Correct',
      'Incorrect',
      'Unattempted',
      'Negative Marks Deducted',
      'Total Marks',
      'Max Possible Marks',
      'Percentage',
      'Submitted At',
      ...sections.flatMap((s) => [`${s.name} Correct`, `${s.name} Attempted`, `${s.name} Total`]),
    ];

    const maxPossible = questions.length * marksCorrect;

    const rows = resultsResult.rows.map((r: any) => {
      const answers = r.answers as Record<string, number>;

      let correctCount = 0;
      let incorrectCount = 0;
      for (const q of questions) {
        if (answers[q.id] === undefined) continue;
        if (answers[q.id] === q.correct) correctCount += 1;
        else incorrectCount += 1;
      }
      const attempted = correctCount + incorrectCount;
      const unattempted = questions.length - attempted;
      const negativeDeducted = incorrectCount * marksNegative;
      const totalMarks = Number(r.score);
      const pct = maxPossible > 0 ? ((totalMarks / maxPossible) * 100).toFixed(1) : '0.0';

      const sectionCells = sections.flatMap((s) => {
        const sectionQuestions = questionsBySection.get(s.id) || [];
        let sCorrect = 0;
        let sAttempted = 0;
        for (const q of sectionQuestions) {
          if (answers[q.id] === undefined) continue;
          sAttempted += 1;
          if (answers[q.id] === q.correct) sCorrect += 1;
        }
        return [String(sCorrect), String(sAttempted), String(sectionQuestions.length)];
      });

      return [
        r.candidate_id,
        csvEscape(r.candidate_name),
        String(attempted),
        String(correctCount),
        String(incorrectCount),
        String(unattempted),
        String(negativeDeducted),
        String(totalMarks),
        String(maxPossible),
        pct,
        new Date(r.submitted_at).toLocaleString(),
        ...sectionCells,
      ];
    });

    const csv = [header.join(','), ...rows.map((row) => row.join(','))].join('\n');
    const meta = `Marking scheme: +${marksCorrect} per correct answer, -${marksNegative} per incorrect answer. Total Marks = (Correct x ${marksCorrect}) - (Incorrect x ${marksNegative}).\n\n`;

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="exam-report-${Date.now()}.csv"`);
    res.send(meta + csv);
  })
);

function safeFilePart(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'candidate';
}

// One PDF per submitted candidate — score summary plus the full question-by-question
// answer review (same content as that candidate's own Results page) — all zipped
// together so the admin can hand out or archive every result in one download.
router.get(
  '/export-zip',
  asyncHandler(async (_req, res) => {
    const settingsResult = await pool.query(
      'SELECT exam_title, coaching_name, marks_correct, marks_negative FROM settings WHERE id = 1'
    );
    const settingsRow = settingsResult.rows[0];
    const examTitle = settingsRow.exam_title as string;
    const coachingName = (settingsRow.coaching_name as string) || '';
    const marksCorrect = Number(settingsRow.marks_correct);
    const marksNegative = Number(settingsRow.marks_negative);

    const sectionsResult = await pool.query('SELECT id, name FROM sections ORDER BY order_index ASC');
    const sections = sectionsResult.rows as PdfSection[];

    const questionsResult = await pool.query(
      `SELECT ${QUESTION_COLUMNS} FROM questions q LEFT JOIN sections s ON s.id = q.section_id
       WHERE s.enabled = TRUE OR q.section_id IS NULL ${QUESTION_ORDER}`
    );
    const uploads = path.join(__dirname, '..', '..', 'uploads', 'questions');
    const cache = new Map<string, Buffer | null>();
    const load = (name: string | null): Buffer | null => {
      if (!name) return null;
      if (!cache.has(name)) {
        const file = path.join(uploads, path.basename(name));
        // the PDF library can only embed PNG and JPEG
        cache.set(name, /\.(png|jpe?g)$/i.test(name) && fs.existsSync(file) ? fs.readFileSync(file) : null);
      }
      return cache.get(name)!;
    };
    const picture = (name: string | null) => {
      const data = load(name);
      return data ? { data, exact: path.basename(name!).startsWith('pdf_') } : null;
    };
    const questions: PdfQuestion[] = questionsResult.rows.map((r: any) => ({
      id: r.id,
      sectionId: r.section_id,
      text: r.text,
      image: picture(r.image_path),
      options: [r.option_a, r.option_b, r.option_c, r.option_d],
      optionImages: [r.option_a_image, r.option_b_image, r.option_c_image, r.option_d_image].map(picture),
      correct: r.correct,
    }));

    const resultsResult = await pool.query(
      `SELECT candidate_id, candidate_name, answers, score, total, submitted_at FROM results ORDER BY candidate_name ASC`
    );

    if (resultsResult.rowCount === 0) {
      return res.status(404).json({ error: 'No submitted results yet.' });
    }

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="student-results-${Date.now()}.zip"`);

    const archive = new ZipArchive({ zlib: { level: 6 } });
    archive.on('error', (err) => {
      // headers are already sent by the time this can fire, so just abort the stream
      res.destroy(err);
    });
    archive.pipe(res);

    const usedNames = new Set<string>();
    for (const r of resultsResult.rows as any[]) {
      const pdfBuffer = await renderCandidateResultPdf({
        examTitle,
        coachingName,
        marksCorrect,
        marksNegative,
        candidateId: r.candidate_id,
        candidateName: r.candidate_name,
        score: Number(r.score),
        total: r.total,
        submittedAt: r.submitted_at,
        answers: r.answers as Record<string, number>,
        questions,
        sections,
      });

      let filename = `${safeFilePart(r.candidate_id)}_${safeFilePart(r.candidate_name)}.pdf`;
      let n = 2;
      while (usedNames.has(filename)) {
        filename = `${safeFilePart(r.candidate_id)}_${safeFilePart(r.candidate_name)}_${n}.pdf`;
        n += 1;
      }
      usedNames.add(filename);

      archive.append(pdfBuffer, { name: filename });
    }

    await archive.finalize();
  })
);

export default router;
