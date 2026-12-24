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
  /** picture for each option, null where the option is text (or is inside the question picture) */
  optionImages: (string | null)[];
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
  examEnded: boolean;
  examEndedAt: string | null;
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

export type CandidateStatus = 'not_logged_in' | 'waiting' | 'smooth' | 'stalled' | 'submitted';

export interface LiveCandidateStatus {
  candidateId: string;
  name: string;
  loggedIn: boolean;
  lastLoginAt: string | null;
  lastSeenAt: string | null;
  online: boolean;
  started: boolean;
  startedAt: string | null;
  submitted: boolean;
  submittedAt: string | null;
  answered: number;
  totalQuestions: number;
  violations: number;
  status: CandidateStatus;
}

export interface LiveStatusResponse {
  maxViolations: number;
  totalQuestions: number;
  candidates: LiveCandidateStatus[];
}

export interface ExamProgress {
  session: { startedAt: string; submitted: boolean } | null;
  answers: Record<string, number>;
  marked: Record<string, boolean>;
  visited: Record<string, boolean>;
  violations: number;
  examEnded: boolean;
  secondsLeft: number;
}
