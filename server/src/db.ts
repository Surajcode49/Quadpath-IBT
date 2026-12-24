import { Pool } from 'pg';
import bcrypt from 'bcrypt';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  // eslint-disable-next-line no-console
  console.error(
    'DATABASE_URL is not set. Copy server/.env.example to server/.env and set DATABASE_URL to your Postgres/Supabase connection string.'
  );
  process.exit(1);
}

// Local/dev Postgres usually has no TLS; Supabase and most hosted providers require it.
// Override with PGSSL=false / PGSSL=true in .env if this guess is wrong for your setup.
const isLocal = /localhost|127\.0\.0\.1/.test(connectionString);
const sslEnv = process.env.PGSSL;
const useSsl = sslEnv ? sslEnv === 'true' : !isLocal;

export const pool = new Pool({
  connectionString,
  ssl: useSsl ? { rejectUnauthorized: false } : undefined,
  // Higher than the pg default of 10 so many candidates hitting autosave at once
  // don't queue behind each other. Supabase's Transaction pooler is designed for
  // exactly this pattern (many short-lived connections); override with PGPOOL_MAX
  // in .env if your Postgres plan has a lower connection ceiling.
  max: process.env.PGPOOL_MAX ? Number(process.env.PGPOOL_MAX) : 20,
  idleTimeoutMillis: 30000,
});

export async function initDb(): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS candidates (
      candidate_id TEXT PRIMARY KEY,
      password_hash TEXT NOT NULL,
      name TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      last_login_at TIMESTAMPTZ,
      last_seen_at TIMESTAMPTZ
    );

    CREATE TABLE IF NOT EXISTS uploaded_files (
      folder TEXT NOT NULL,
      name TEXT NOT NULL,
      data BYTEA NOT NULL,
      PRIMARY KEY (folder, name)
    );

    CREATE TABLE IF NOT EXISTS sections (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      enabled BOOLEAN NOT NULL DEFAULT TRUE,
      order_index INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS questions (
      id TEXT PRIMARY KEY,
      section_id INTEGER REFERENCES sections(id) ON DELETE SET NULL,
      text TEXT NOT NULL DEFAULT '',
      image_path TEXT,
      option_a TEXT NOT NULL,
      option_b TEXT NOT NULL,
      option_c TEXT NOT NULL,
      option_d TEXT NOT NULL,
      correct INTEGER NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      exam_title TEXT NOT NULL DEFAULT 'General Aptitude Test',
      timer_minutes INTEGER NOT NULL DEFAULT 30,
      instructions TEXT NOT NULL DEFAULT '',
      admin_password_hash TEXT NOT NULL,
      published BOOLEAN NOT NULL DEFAULT FALSE,
      marks_correct REAL NOT NULL DEFAULT 1,
      marks_negative REAL NOT NULL DEFAULT 0,
      max_violations INTEGER NOT NULL DEFAULT 3,
      coaching_name TEXT NOT NULL DEFAULT '',
      logo_path TEXT,
      instructions_image_path TEXT,
      exam_ended_at TIMESTAMPTZ
    );

    CREATE TABLE IF NOT EXISTS results (
      candidate_id TEXT PRIMARY KEY REFERENCES candidates(candidate_id) ON DELETE CASCADE,
      candidate_name TEXT NOT NULL,
      answers JSONB NOT NULL DEFAULT '{}'::jsonb,
      score REAL NOT NULL,
      total INTEGER NOT NULL,
      submitted_at TIMESTAMPTZ NOT NULL
    );

    CREATE TABLE IF NOT EXISTS exam_sessions (
      candidate_id TEXT PRIMARY KEY REFERENCES candidates(candidate_id) ON DELETE CASCADE,
      started_at TIMESTAMPTZ NOT NULL,
      submitted_at TIMESTAMPTZ
    );

    CREATE TABLE IF NOT EXISTS exam_progress (
      candidate_id TEXT NOT NULL REFERENCES candidates(candidate_id) ON DELETE CASCADE,
      question_id TEXT NOT NULL,
      selected INTEGER,
      marked BOOLEAN NOT NULL DEFAULT FALSE,
      visited BOOLEAN NOT NULL DEFAULT FALSE,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (candidate_id, question_id)
    );

    CREATE TABLE IF NOT EXISTS exam_violations (
      id SERIAL PRIMARY KEY,
      candidate_id TEXT NOT NULL REFERENCES candidates(candidate_id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      occurred_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  `);

  // migrate existing deployments created before these columns existed
  // (Postgres supports IF NOT EXISTS on ADD COLUMN, so this is safe to run every startup)
  await pool.query(`ALTER TABLE settings ADD COLUMN IF NOT EXISTS coaching_name TEXT NOT NULL DEFAULT ''`);
  await pool.query(`ALTER TABLE settings ADD COLUMN IF NOT EXISTS logo_path TEXT`);
  await pool.query(`ALTER TABLE settings ADD COLUMN IF NOT EXISTS instructions_image_path TEXT`);
  await pool.query(`ALTER TABLE candidates ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMPTZ`);
  await pool.query(`ALTER TABLE candidates ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ`);
  await pool.query(`ALTER TABLE settings ADD COLUMN IF NOT EXISTS exam_ended_at TIMESTAMPTZ`);

  // picture options (A-D) and a stable question order (bulk imports share one created_at)
  for (const l of ['a', 'b', 'c', 'd']) {
    await pool.query(`ALTER TABLE questions ADD COLUMN IF NOT EXISTS option_${l}_image TEXT`);
  }
  await pool.query(`ALTER TABLE questions ADD COLUMN IF NOT EXISTS seq BIGSERIAL`);

  // seed settings row (admin password defaults to admin123) if not present
  const settingsRow = await pool.query('SELECT id FROM settings WHERE id = 1');
  if (settingsRow.rowCount === 0) {
    const hash = bcrypt.hashSync('admin123', 10);
    await pool.query(
      `INSERT INTO settings (id, exam_title, timer_minutes, instructions, admin_password_hash, published, marks_correct, marks_negative, max_violations)
       VALUES (1, 'General Aptitude Test', 30, '', $1, FALSE, 1, 0, 3)`,
      [hash]
    );
  }

  // seed the four standard sections if none exist yet
  const sectionCount = await pool.query('SELECT COUNT(*)::int as c FROM sections');
  if (sectionCount.rows[0].c === 0) {
    const names = ['Mathematics', 'Physics', 'Chemistry', 'Biology'];
    for (let i = 0; i < names.length; i++) {
      await pool.query('INSERT INTO sections (name, enabled, order_index) VALUES ($1, TRUE, $2)', [names[i], i]);
    }
  }

  // demo candidate + sample questions, only when explicitly asked for (SEED_DEMO=true)
  if (process.env.SEED_DEMO !== 'true') return;
  const candCount = await pool.query('SELECT COUNT(*)::int as c FROM candidates');
  if (candCount.rows[0].c === 0) {
    const hash = bcrypt.hashSync('test1234', 10);
    await pool.query('INSERT INTO candidates (candidate_id, password_hash, name) VALUES ($1, $2, $3)', [
      'DEMO001',
      hash,
      'Test Candidate',
    ]);
  }

  const qCount = await pool.query('SELECT COUNT(*)::int as c FROM questions');
  if (qCount.rows[0].c === 0) {
    const firstSection = await pool.query('SELECT id FROM sections ORDER BY order_index ASC LIMIT 1');
    const firstSectionId = firstSection.rows[0].id;
    const seed: [string, string, string, string, string, number][] = [
      ['Which planet is known as the Red Planet?', 'Venus', 'Mars', 'Jupiter', 'Saturn', 1],
      ['What is the capital city of Japan?', 'Seoul', 'Beijing', 'Tokyo', 'Bangkok', 2],
      ['Solve: 12 x 8 = ?', '86', '96', '104', '108', 1],
      ['Which gas do plants primarily absorb for photosynthesis?', 'Oxygen', 'Nitrogen', 'Carbon dioxide', 'Hydrogen', 2],
      ['Who wrote the play Romeo and Juliet?', 'Charles Dickens', 'William Shakespeare', 'Jane Austen', 'Mark Twain', 1],
    ];
    for (const [text, a, b, c, d, correct] of seed) {
      await pool.query(
        `INSERT INTO questions (id, section_id, text, option_a, option_b, option_c, option_d, correct)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [`q_${Math.random().toString(36).slice(2, 9)}`, firstSectionId, text, a, b, c, d, correct]
      );
    }
  }
}
