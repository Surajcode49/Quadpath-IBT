export interface ParsedQuestion {
  text: string;
  options: [string, string, string, string];
  correct: number; // 0-3
  imagePath?: string; // set when a [IMAGE:filename] marker was found in the question text
}

export interface ParseResult {
  parsed: ParsedQuestion[];
  errors: string[];
}

// matches an option's leading label at the start of a line: "1. ", "A) ", "(2) ", "c: " etc.
// the delimiter and trailing whitespace are mandatory, so option text that itself starts
// with a number (e.g. "106 m from O' downstream") is never mistaken for a label.
const OPTION_LABEL = /^\(?([A-Da-d1-4])[.):]\s+(.*)$/;
const ANSWER_LINE = /^Answer\s*[:\-]?\s*(.+)$/i;
const LEADING_QUESTION_NUMBER = /^\(?\d+\s*[.):]\s*/;
const IMAGE_MARKER = /\[IMAGE:([^\]]+)\]/;
// a line that looks like it starts a new table cell/row rather than continuing a
// wrapped sentence — "(A)", "(iii)", "Column-I" etc. Used to decide where the
// original document had structure (a table) that plain-text extraction lost.
const TABLE_ROW_START = /^(\(?[A-Za-z0-9]{1,4}\)|Column[\s-]*[IVX0-9]+)(?=\s|$)/;

/**
 * Handles two option styles:
 *   1. Question text?          OR   1. Question text?
 *   A) option                       1) option
 *   B) option                       2) option
 *   C) option                       3) option
 *   D) option                       4) option
 *   Answer: B                       Answer: 1
 *
 * Anchored on "Answer:" lines (the one unambiguous marker) rather than a fixed line
 * count per question, and on option-label lines rather than "last 4 lines" — this
 * survives real PDF extractions where a single option's math notation (e.g. "ms-1")
 * lands on multiple separate lines instead of one.
 */
export function parseQuestionsFromText(raw: string): ParseResult {
  const lines = raw
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim());

  const parsed: ParsedQuestion[] = [];
  const errors: string[] = [];
  let buffer: string[] = [];
  let itemNum = 0;

  function flush(answerToken: string) {
    itemNum += 1;
    let block = buffer;
    buffer = [];

    // strip leading bare section-header lines (e.g. "Physics", "Chemistry") that
    // sometimes land at the start of a block with no delimiter of their own — these
    // aren't part of the question and would otherwise throw off which line is the
    // question's own leading number.
    while (block.length && /^[A-Za-z]{3,20}$/.test(block[0])) block = block.slice(1);

    // The Answer token itself tells us whether this question's real options are
    // lettered (A-D) or numbered (1-4) — restrict label matching to that style only,
    // so e.g. a "(A) Column-I ..." table row never gets mistaken for a real option
    // when the actual options are numbered "1." / "2." / etc.
    const isNumericAnswer = /^[1-4]/.test(answerToken);
    const isLetterAnswer = /^[A-Da-d]/.test(answerToken);
    const labelPattern = isNumericAnswer
      ? /^\(?([1-4])[.):]\s+(.*)$/
      : isLetterAnswer
        ? /^\(?([A-Da-d])[.):]\s+(.*)$/
        : OPTION_LABEL;

    const labelIdx: number[] = [];
    block.forEach((l, idx) => {
      // the block's very first line is always the question's own leading number
      // ("12. Question text..."), never option 1 — a real option is never the
      // entire question, so skip index 0 unconditionally.
      if (idx > 0 && labelPattern.test(l)) labelIdx.push(idx);
    });

    if (labelIdx.length !== 4) {
      errors.push(
        `Item ${itemNum}: found ${labelIdx.length} labeled option(s) before "Answer:", need exactly 4. Check the text uses "A)"/"1." style labels consistently.`
      );
      return;
    }

    const questionLines = block.slice(0, labelIdx[0]);
    let imagePath: string | undefined;
    const questionLinesClean = questionLines.map((l) => {
      const m = l.match(IMAGE_MARKER);
      if (m) {
        imagePath = m[1];
        return l.replace(IMAGE_MARKER, '').trim();
      }
      return l;
    });
    let questionText = '';
    for (const line of questionLinesClean) {
      if (!questionText) questionText = line;
      else if (TABLE_ROW_START.test(line)) questionText += '\n' + line;
      else questionText += ' ' + line;
    }
    questionText = questionText
      .replace(LEADING_QUESTION_NUMBER, '')
      .split('\n')
      .map((l) => l.replace(/[ \t]+/g, ' ').trim())
      .filter(Boolean)
      .join('\n')
      .trim();

    const options: string[] = [];
    for (let i = 0; i < 4; i++) {
      const start = labelIdx[i];
      const end = i < 3 ? labelIdx[i + 1] : block.length;
      const firstLineMatch = block[start].match(labelPattern)!;
      const parts = [firstLineMatch[2], ...block.slice(start + 1, end)].filter(Boolean);
      let joined = '';
      for (const part of parts) {
        if (!joined) joined = part;
        else if (/^[-\d]/.test(part) && /[a-zA-Z0-9]$/.test(joined)) joined += part;
        else joined += ' ' + part;
      }
      options.push(joined.replace(/\s+/g, ' ').trim());
    }

    if (!questionText && !imagePath) {
      errors.push(
        `Item ${itemNum}: options and answer parsed fine, but the question text came out empty — this usually means the original question is a diagram/table that didn't extract as text. Add the question text (and an image, if needed) manually after import.`
      );
    }
    if (options.some((o) => !o)) {
      errors.push(`Item ${itemNum} ("${questionText.slice(0, 40)}..."): one or more options are empty.`);
      return;
    }

    let correct = -1;
    const letterMatch = answerToken.match(/^[A-Da-d]/);
    const numberMatch = answerToken.match(/^[1-4]/);
    if (letterMatch) correct = letterMatch[0].toUpperCase().charCodeAt(0) - 65;
    else if (numberMatch) correct = parseInt(numberMatch[0], 10) - 1;

    if (correct < 0 || correct > 3) {
      errors.push(`Item ${itemNum} ("${questionText.slice(0, 40)}..."): could not understand the answer "${answerToken}".`);
      return;
    }

    parsed.push({
      text: questionText || (imagePath ? '' : '(add question text)'),
      options: [options[0], options[1], options[2], options[3]],
      correct,
      ...(imagePath ? { imagePath } : {}),
    });
  }

  for (const line of lines) {
    const ansMatch = line.match(ANSWER_LINE);
    if (ansMatch) {
      flush(ansMatch[1].trim());
    } else if (line) {
      buffer.push(line);
    }
  }

  if (buffer.some(Boolean)) {
    errors.push(
      `Trailing content after the last "Answer:" line was ignored (${buffer.filter(Boolean).length} line(s)) — make sure every question ends with an "Answer:" line.`
    );
  }

  return { parsed, errors };
}
