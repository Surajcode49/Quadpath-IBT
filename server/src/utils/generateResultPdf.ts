import PDFDocument from 'pdfkit';

export interface PdfPicture {
  data: Buffer;
  /** cut from the question paper at 3 pixels per point */
  exact: boolean;
}

export interface PdfQuestion {
  image: PdfPicture | null;
  optionImages: (PdfPicture | null)[];
  id: string;
  sectionId: number | null;
  text: string;
  options: [string, string, string, string];
  correct: number;
}

export interface PdfSection {
  id: number;
  name: string;
}

export interface CandidateResultPdfInput {
  examTitle: string;
  coachingName: string;
  marksCorrect: number;
  marksNegative: number;
  candidateId: string;
  candidateName: string;
  score: number;
  total: number;
  submittedAt: string;
  answers: Record<string, number>;
  questions: PdfQuestion[];
  sections: PdfSection[];
}

const INK = '#111318';
const SLATE = '#6b7280';
const TEAL = '#0f9d78';
const RED = '#d64545';
const LINE = '#d9dce1';

function fmtNum(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

// Renders one candidate's score summary + full question-by-question answer review
// (same information as their own /results page in the app) into a single in-memory
// PDF and resolves with the finished buffer. Kept as one function per candidate so
// callers can generate many of these and zip them together without holding more
// than one PDF in memory at a time.
export function renderCandidateResultPdf(input: CandidateResultPdfInput): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 40 });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const sectionName = new Map(input.sections.map((s) => [s.id, s.name]));

    let correctCount = 0;
    let incorrectCount = 0;
    for (const q of input.questions) {
      const sel = input.answers[q.id];
      if (sel === undefined) continue;
      if (sel === q.correct) correctCount += 1;
      else incorrectCount += 1;
    }
    const unattempted = input.questions.length - correctCount - incorrectCount;
    const negativeDeducted = incorrectCount * input.marksNegative;
    const maxPossible = input.questions.length * input.marksCorrect;
    const pct = maxPossible > 0 ? Math.round((input.score / maxPossible) * 100) : 0;

    // --- Header ---
    doc.fillColor(INK).fontSize(18).font('Helvetica-Bold').text(input.examTitle || 'Exam');
    if (input.coachingName) {
      doc.fillColor(SLATE).fontSize(10).font('Helvetica').text(input.coachingName);
    }
    doc.moveDown(0.6);
    doc.fillColor(INK).fontSize(13).font('Helvetica-Bold').text(`${input.candidateName} (${input.candidateId})`);
    doc.fillColor(SLATE).fontSize(9).font('Helvetica').text(`Submitted: ${new Date(input.submittedAt).toLocaleString()}`);
    doc.moveDown(0.8);

    // --- Score summary ---
    doc
      .fillColor(INK)
      .fontSize(12)
      .font('Helvetica-Bold')
      .text(`Total Marks: ${fmtNum(input.score)} / ${fmtNum(maxPossible)}  (${pct}%)`);
    doc.moveDown(0.3);
    doc
      .fontSize(10)
      .font('Helvetica')
      .fillColor(SLATE)
      .text(
        `Correct: ${correctCount}   Incorrect: ${incorrectCount}   Unattempted: ${unattempted}` +
          (input.marksNegative > 0 ? `   Negative marks deducted: ${fmtNum(negativeDeducted)}` : '')
      );
    doc
      .fontSize(9)
      .fillColor(SLATE)
      .text(
        `Marking scheme: +${fmtNum(input.marksCorrect)} per correct answer` +
          (input.marksNegative > 0 ? `, -${fmtNum(input.marksNegative)} per incorrect answer` : ', no negative marking') +
          '.'
      );
    doc.moveDown(0.6);
    doc
      .moveTo(doc.x, doc.y)
      .lineTo(doc.page.width - doc.page.margins.right, doc.y)
      .strokeColor(LINE)
      .stroke();
    doc.moveDown(0.8);

    doc.fillColor(INK).fontSize(11).font('Helvetica-Bold').text('Answer Key & Review');
    doc.moveDown(0.4);

    // --- Per-question review ---
    let lastSection: number | null | undefined = undefined;
    input.questions.forEach((q, idx) => {
      if (q.sectionId !== lastSection) {
        lastSection = q.sectionId;
        const name = q.sectionId !== null ? sectionName.get(q.sectionId) : undefined;
        if (name) {
          if (idx > 0) doc.moveDown(0.3);
          doc.fillColor(SLATE).fontSize(9).font('Helvetica-Bold').text(name.toUpperCase());
          doc.moveDown(0.2);
        }
      }

      const selected = input.answers[q.id];
      const wasAnswered = selected !== undefined;
      const isCorrect = selected === q.correct;

      const left = doc.page.margins.left;
      const width = doc.page.width - left - doc.page.margins.right;
      const bottom = () => doc.page.height - doc.page.margins.bottom;
      const ensure = (height: number) => {
        if (doc.y + height > bottom()) doc.addPage();
      };
      /** size on the page: paper size, shrunk if needed */
      const pictureSize = (pic: PdfPicture, maxWidth: number) => {
        const img = (doc as any).openImage(pic.data) as { width: number; height: number };
        const w = pic.exact ? img.width / 3 : Math.min(img.width * 0.75, 300);
        const h = (img.height * w) / img.width;
        const fit = Math.min(1, maxWidth / w, (bottom() - doc.page.margins.top - 30) / h);
        return { w: w * fit, h: h * fit };
      };
      /** draws a picture and moves below it */
      const drawPicture = (pic: PdfPicture, x: number, maxWidth: number) => {
        const { w, h } = pictureSize(pic, maxWidth);
        ensure(h + 4);
        const y = doc.y;
        doc.image(pic.data, x, y, { width: w, height: h });
        doc.x = left;
        doc.y = y + h + 3;
      };

      // keep the heading on the same page as the start of its question
      ensure(q.image ? pictureSize(q.image, width).h + 30 : 60);
      const heading = `${String(idx + 1).padStart(2, '0')}. `;
      doc
        .fillColor(isCorrect ? TEAL : RED)
        .fontSize(10)
        .font('Helvetica-Bold')
        .text(`${heading}${isCorrect ? 'Correct' : wasAnswered ? 'Incorrect' : 'Not answered'}`, left, doc.y, { width });
      doc.moveDown(0.15);
      if (q.image) drawPicture(q.image, left, width);
      else doc.fillColor(INK).fontSize(10).font('Helvetica').text(q.text, left, doc.y, { width });

      doc.moveDown(0.15);
      q.options.forEach((opt, oIdx) => {
        const isThisCorrect = oIdx === q.correct;
        const isThisSelected = oIdx === selected;
        let color = SLATE;
        let note = '';
        if (isThisCorrect) {
          color = TEAL;
          note = isThisSelected ? '  (your answer, correct)' : '  (correct answer)';
        } else if (isThisSelected) {
          color = RED;
          note = '  (your answer)';
        }
        const picture = q.optionImages[oIdx];
        ensure(picture ? 40 : 14);
        doc
          .fontSize(9.5)
          .font(isThisCorrect || isThisSelected ? 'Helvetica-Bold' : 'Helvetica')
          .fillColor(color);
        const label = `${String.fromCharCode(65 + oIdx)}.`;
        if (picture) {
          const y = doc.y;
          doc.text(label, left + 8, y);
          doc.y = y;
          drawPicture(picture, left + 24, width - 150);
          if (note) doc.fontSize(8).fillColor(color).text(note.trim(), left + 24, doc.y);
        } else {
          doc.text(`${label} ${opt}${note}`, left + 8, doc.y, { width: width - 8 });
        }
      });

      doc.moveDown(0.7);
    });

    doc.end();
  });
}
