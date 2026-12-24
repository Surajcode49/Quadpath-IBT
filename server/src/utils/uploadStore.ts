// Pictures are kept in the database as well as in the uploads folder. Many hosts empty
// the folder on every restart or redeploy, so missing files are written back from the database.
import fs from 'fs';
import path from 'path';
import { pool } from '../db';

const ROOT = path.join(__dirname, '..', '..', 'uploads');
const FOLDERS = ['questions', 'branding'];

/** call after a picture has been written to the uploads folder */
export async function keepUpload(folder: string, name: string): Promise<void> {
  const data = await fs.promises.readFile(path.join(ROOT, folder, name));
  await pool.query(
    'INSERT INTO uploaded_files (folder, name, data) VALUES ($1, $2, $3) ON CONFLICT (folder, name) DO NOTHING',
    [folder, name, data]
  );
}

/** writes one picture back to the folder; returns its path, or null if the database has no such picture */
export async function restoreUpload(folder: string, name: string): Promise<string | null> {
  if (!FOLDERS.includes(folder) || name !== path.basename(name) || name.startsWith('.')) return null;
  const result = await pool.query('SELECT data FROM uploaded_files WHERE folder = $1 AND name = $2', [folder, name]);
  if (!result.rows[0]) return null;
  const file = path.join(ROOT, folder, name);
  await fs.promises.writeFile(file, result.rows[0].data as Buffer);
  return file;
}

/** on start: saves pictures that are only in the folder, and brings back those that are only in the database */
export async function syncUploads(): Promise<void> {
  const stored = await pool.query('SELECT folder, name FROM uploaded_files');
  const inDb = new Set(stored.rows.map((r) => `${r.folder}/${r.name}`));
  let saved = 0;
  let restored = 0;
  for (const folder of FOLDERS) {
    const dir = path.join(ROOT, folder);
    await fs.promises.mkdir(dir, { recursive: true });
    const onDisk = new Set((await fs.promises.readdir(dir)).filter((n) => !n.startsWith('.')));
    for (const name of onDisk) {
      if (inDb.has(`${folder}/${name}`)) continue;
      await keepUpload(folder, name);
      saved += 1;
    }
    for (const r of stored.rows) {
      if (r.folder !== folder || onDisk.has(r.name)) continue;
      if (await restoreUpload(folder, r.name)) restored += 1;
    }
  }
  console.log(`Pictures: ${saved} newly saved to the database, ${restored} brought back to the uploads folder.`);
}
