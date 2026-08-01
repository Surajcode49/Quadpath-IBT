export interface ParsedQuestion {
  text: string;
  options: [string, string, string, string];
  correct: number; // 0-3
}

export interface ParseResult {
  parsed: ParsedQuestion[];
  errors: string[];
}

/**
 * Expects text formatted like:
 *   1. Question text?
 *   A) option
 *   B) option
 *   C) option
 *   D) option
 *   Answer: B
 */
export function parseQuestionsFromText(raw: string): ParseResult {
  const normalized = raw.replace(/\r\n/g, '\n').trim();
  const blocks = normalized
    .split(/\n(?=\s*\d+\s*[.)])/)
    .map((b) => b.trim())
    .filter(Boolean);

  const parsed: ParsedQuestion[] = [];
  const errors: string[] = [];

  blocks.forEach((block, i) => {
    const lines = block
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);

    if (lines.length < 5) {
      errors.push(`Item ${i + 1}: needs a question line, 4 options (A-D) and an Answer line.`);
      return;
    }

    const qText = lines[0].replace(/^\d+\s*[.)]\s*/, '').trim();
    const opts: string[] = [];
    let answerLetter: string | null = null;

    for (let j = 1; j < lines.length; j++) {
      const ans = lines[j].match(/^Answer\s*[:\-]?\s*([A-Da-d])/i);
      const opt = lines[j].match(/^([A-Da-d])\s*[.)]\s*(.+)$/);
      if (ans) answerLetter = ans[1].toUpperCase();
      else if (opt) opts.push(opt[2].trim());
    }

    if (!qText) {
      errors.push(`Item ${i + 1}: missing question text.`);
      return;
    }
    if (opts.length !== 4) {
      errors.push(`Item ${i + 1} ("${qText.slice(0, 40)}..."): found ${opts.length} options, need exactly 4 (A-D).`);
      return;
    }
    if (!answerLetter) {
      errors.push(`Item ${i + 1} ("${qText.slice(0, 40)}..."): no "Answer: X" line found.`);
      return;
    }

    parsed.push({
      text: qText,
      options: [opts[0], opts[1], opts[2], opts[3]],
      correct: answerLetter.charCodeAt(0) - 65,
    });
  });

  return { parsed, errors };
}
