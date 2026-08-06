export interface Section {
  id: number;
  name: string;
  enabled: boolean;
}

export interface Question {
  id: string;
  sectionId: number | null;
  text: string;
  imageUrl: string | null;
  options: [string, string, string, string];
  correct?: number; // present only in admin / review contexts
}

export interface CandidateSummary {
  candidateId: string;
  name: string;
}

export interface ExamSettings {
  examTitle: string;
  timerMinutes: number;
  instructions: string;
  published: boolean;
  marksCorrect: number;
  marksNegative: number;
  maxViolations: number;
  coachingName: string;
  logoUrl: string | null;
  instructionsImageUrl: string | null;
}

export interface PublicBranding {
  examTitle: string;
  coachingName: string;
  logoUrl: string | null;
  published: boolean;
}

export interface ResultSummary {
  candidateId: string;
  candidateName: string;
  score: number;
  total: number;
  submittedAt: string;
}

export interface ReviewData {
  candidateId: string;
  candidateName: string;
  score: number;
  total: number;
  submittedAt: string;
  answers: Record<string, number>;
  questions: Question[];
}

export interface ParsedImportQuestion {
  text: string;
  options: [string, string, string, string];
  correct: number;
  imagePath?: string;
  imageUrl?: string | null;
}

export interface ImportParseResult {
  parsed: ParsedImportQuestion[];
  errors: string[];
}

export interface ParsedCandidateRow {
  candidateId: string;
  name: string;
}

export interface CandidateListParseResult {
  parsed: ParsedCandidateRow[];
  errors: string[];
}

export interface ExamProgress {
  session: { startedAt: string; submitted: boolean } | null;
  answers: Record<string, number>;
  marked: Record<string, boolean>;
  visited: Record<string, boolean>;
  violations: number;
}
