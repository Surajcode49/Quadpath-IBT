import 'dotenv/config';
import express, { ErrorRequestHandler } from 'express';
import cors from 'cors';
import path from 'path';
import fs from 'fs';
import { initDb } from './db';
import { restoreUpload, syncUploads } from './utils/uploadStore';
import { asyncHandler } from './utils/asyncHandler';

import authRoutes from './routes/auth';
import candidateRoutes from './routes/candidates';
import questionRoutes from './routes/questions';
import settingsRoutes from './routes/settings';
import sectionRoutes from './routes/sections';
import examRoutes from './routes/exam';
import resultsRoutes from './routes/results';

const app = express();
const PORT = process.env.PORT ? Number(process.env.PORT) : 4000;

app.use(cors());
app.use(express.json({ limit: '2mb' }));

// uploaded question images (served publicly since they appear inside the exam UI)
app.use('/uploads', express.static(path.join(__dirname, '..', 'uploads'), { maxAge: '7d', immutable: true }));

// a picture missing from the folder is fetched from the database
app.get(
  '/uploads/:folder/:name',
  asyncHandler(async (req, res) => {
    const file = await restoreUpload(String(req.params.folder), String(req.params.name));
    if (!file) return res.status(404).json({ error: 'Picture not found.' });
    res.sendFile(file, { maxAge: '7d', immutable: true });
  })
);

app.get('/api/health', (_req, res) => res.json({ ok: true }));

app.use('/api/auth', authRoutes);
app.use('/api/candidates', candidateRoutes);
app.use('/api/questions', questionRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api/sections', sectionRoutes);
app.use('/api/exam', examRoutes);
app.use('/api/results', resultsRoutes);

// Serve the built React client (run `npm run build` in /client first) so the
// whole app can run as one process on one port in production.
const clientDist = path.join(__dirname, '..', '..', 'client', 'dist');
if (fs.existsSync(clientDist)) {
  app.use(express.static(clientDist));
  app.get(/^\/(?!api).*/, (_req, res) => {
    res.sendFile(path.join(clientDist, 'index.html'));
  });
} else {
  app.use((_req, res) => res.status(404).json({ error: 'Not found.' }));
}

// catches errors thrown/rejected inside async route handlers (via asyncHandler)
// so a database hiccup returns a proper 500 instead of hanging the request
const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  // eslint-disable-next-line no-console
  console.error(err);
  if (res.headersSent) return;
  res.status(500).json({ error: 'Something went wrong on the server. Please try again.' });
};
app.use(errorHandler);

initDb()
  .then(syncUploads)
  .then(() => {
    app.listen(PORT, () => {
      console.log(`IBT exam server running on http://localhost:${PORT}`);
    });
  })
  .catch((err) => {
    // eslint-disable-next-line no-console
    console.error('Failed to initialize the database. Check DATABASE_URL in server/.env.', err);
    process.exit(1);
  });
