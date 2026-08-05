export interface ParsedCandidateRow {
  candidateId: string;
  name: string;
}

export interface CandidateListParseResult {
  parsed: ParsedCandidateRow[];
  errors: string[];
}

const HEADER_WORDS = new Set(['id', 'candidateid', 'candidate id', 'roll', 'rollno', 'roll no', 'name', 'studentname', 'student name']);

/**
 * Accepts pasted or file-extracted text where each line is one candidate,
 * columns separated by a comma or a tab (tabs are what you get pasting from Excel):
 *   CAND1001,Aisha Verma
 *   CAND1002,Rohit Sharma
 * A header row (e.g. "ID,Name") is detected and skipped automatically.
 * Duplicate IDs within the list are flagged, not silently deduplicated.
 */
export function parseCandidateList(raw: string): CandidateListParseResult {
  const lines = raw
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  const parsed: ParsedCandidateRow[] = [];
  const errors: string[] = [];
  const seen = new Set<string>();

  lines.forEach((line, i) => {
    const cols = (line.includes('\t') ? line.split('\t') : line.split(',')).map((c) => c.trim());
    if (cols.length < 1 || !cols[0]) {
      errors.push(`Line ${i + 1}: could not read an ID from "${line}".`);
      return;
    }
    const [candidateId, name = ''] = cols;

    // skip an obvious header row
    if (i === 0 && HEADER_WORDS.has(candidateId.toLowerCase()) && (!name || HEADER_WORDS.has(name.toLowerCase()))) {
      return;
    }

    const key = candidateId.toLowerCase();
    if (seen.has(key)) {
      errors.push(`Line ${i + 1}: duplicate ID "${candidateId}" — skipped.`);
      return;
    }
    seen.add(key);

    parsed.push({ candidateId, name: name || candidateId });
  });

  if (parsed.length === 0 && errors.length === 0) {
    errors.push('No candidate rows found. Each line should be an ID, optionally followed by a comma and a name.');
  }

  return { parsed, errors };
}
