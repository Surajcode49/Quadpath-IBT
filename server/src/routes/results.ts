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

// Full report: one row per candidate, overall score plus a correct/total breakdown per
// section, in submission order — meant to be handed straight to a coaching institute.
router.get(
  '/export',
  asyncHandler(async (_req, res) => {
    const settingsResult = await pool.query('SELECT marks_correct, marks_negative FROM settings WHERE id = 1');
    const marksCorrect = Number(settingsResult.rows[0].marks_correct);
    const marksNegative = Number(settingsResult.rows[0].marks_negative);

    const sectionsResult = await pool.query('SELECT id, name FROM sections ORDER BY order_index ASC');
    const sections = sectionsResult.rows as { id: number; name: string }[];

    const questionsResult = await pool.query('SELECT id, section_id, correct FROM questions');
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
      'Total Score',
      'Total Questions',
      'Percentage',
      'Submitted At',
      ...sections.flatMap((s) => [`${s.name} Correct`, `${s.name} Attempted`, `${s.name} Total`]),
    ];

    const rows = resultsResult.rows.map((r: any) => {
      const answers = r.answers as Record<string, number>;
      const pct = r.total > 0 ? ((Number(r.score) / (r.total * marksCorrect)) * 100).toFixed(1) : '0.0';

      const sectionCells = sections.flatMap((s) => {
        const sectionQuestions = questionsBySection.get(s.id) || [];
        let correct = 0;
        let attempted = 0;
        for (const q of sectionQuestions) {
          if (answers[q.id] === undefined) continue;
          attempted += 1;
          if (answers[q.id] === q.correct) correct += 1;
        }
        return [String(correct), String(attempted), String(sectionQuestions.length)];
      });

      return [
        r.candidate_id,
        csvEscape(r.candidate_name),
        String(Number(r.score)),
        String(r.total),
        pct,
        new Date(r.submitted_at).toLocaleString(),
        ...sectionCells,
      ];
    });

    const csv = [header.join(','), ...rows.map((row) => row.join(','))].join('\n');
    const meta = `Marking scheme: +${marksCorrect} correct, -${marksNegative} incorrect\n\n`;

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="exam-report-${Date.now()}.csv"`);
    res.send(meta + csv);
  })
);

export default router;
