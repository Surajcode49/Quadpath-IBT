import { Router } from 'express';
import { pool } from '../db';
import { requireAdmin } from '../middleware/auth';
import { asyncHandler } from '../utils/asyncHandler';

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

export default router;
