// server.js
const express = require('express');
const multer = require('multer');
const Database = require('better-sqlite3');
const ExcelJS = require('exceljs');
const { Readable } = require('stream');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const app = express();
const PORT = process.env.PORT || 3000;
const RECORDINGS_DIR = path.join(__dirname, 'recordings');

// Ensure recordings directory exists
if (!fs.existsSync(RECORDINGS_DIR)) {
  fs.mkdirSync(RECORDINGS_DIR, { recursive: true });
}

// Database setup. The `students` table is the roster: one row per student,
// whether or not they have recorded their name yet. `id` is the student ID for
// rows loaded from a roster spreadsheet; rows created by a self-submitted
// recording get an auto-assigned id. `recording_filename` is null until a
// recording exists; `photo` is reserved for a future photo-upload feature.
const db = new Database(path.join(__dirname, 'pronunciations.db'));
db.exec(`
  CREATE TABLE IF NOT EXISTS students (
    id                 INTEGER PRIMARY KEY,
    given_name         TEXT NOT NULL,
    surname            TEXT NOT NULL,
    phonetic           TEXT,
    email              TEXT,
    programme          TEXT,
    department         TEXT,
    about              TEXT,
    photo              TEXT,
    recording_filename TEXT,
    created_at         DATETIME DEFAULT CURRENT_TIMESTAMP
  )
`);

// Multer setup for audio uploads — store with random filename, original extension
const storage = multer.diskStorage({
  destination: RECORDINGS_DIR,
  filename: (req, file, cb) => {
    const id = crypto.randomBytes(8).toString('hex');
    cb(null, `${id}.webm`);
  }
});
const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 } // 5 MB cap — plenty for a name
});

// --- Admin authentication (HTTP Basic Auth) ---------------------------------
// Credentials default to admin/admin but can be overridden via the environment
// (ADMIN_USER / ADMIN_PASS) without touching code. This is deliberately simple;
// see README "Future work" for a stronger access-control model.
const ADMIN_USER = process.env.ADMIN_USER || 'admin';
const ADMIN_PASS = process.env.ADMIN_PASS || 'admin';

/**
 * Constant-time string equality, to avoid leaking secrets through the timing
 * of an ordinary `===` comparison.
 * @param {string} a
 * @param {string} b
 * @returns {boolean} true if the strings are byte-for-byte equal.
 */
function safeEqual(a, b) {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Express middleware enforcing HTTP Basic Auth on admin-only routes. When
 * credentials are absent or wrong it responds 401 with a WWW-Authenticate
 * challenge, which prompts the browser's native login dialog.
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 */
function requireAdmin(req, res, next) {
  const header = req.headers.authorization || '';
  const [scheme, encoded] = header.split(' ');
  if (scheme === 'Basic' && encoded) {
    const decoded = Buffer.from(encoded, 'base64').toString('utf8');
    const sep = decoded.indexOf(':');
    if (sep !== -1) {
      const user = decoded.slice(0, sep);
      const pass = decoded.slice(sep + 1);
      if (safeEqual(user, ADMIN_USER) && safeEqual(pass, ADMIN_PASS)) {
        return next();
      }
    }
  }
  res.set('WWW-Authenticate', 'Basic realm="Name Pronunciation Admin", charset="UTF-8"');
  return res.status(401).send('Authentication required.');
}

// Serve the admin page only to authenticated admins. Registered before the
// static middleware so it takes precedence over an unprotected public/admin.html.
app.get(['/admin', '/admin.html'], requireAdmin, (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

app.use(express.static('public'));
app.use('/recordings', express.static(RECORDINGS_DIR));
app.use(express.json());

// Submit a recording. This is the student-facing flow: it always creates a new
// student row and requires an audio file. `id` is auto-assigned.
app.post('/api/submit', upload.single('audio'), (req, res) => {
  const { givenName, surname, phonetic } = req.body;
  if (!givenName || !surname || !req.file) {
    return res.status(400).json({ error: 'Missing required fields' });
  }
  const stmt = db.prepare(
    'INSERT INTO students (given_name, surname, phonetic, recording_filename) VALUES (?, ?, ?, ?)'
  );
  const result = stmt.run(givenName.trim(), surname.trim(), (phonetic || '').trim(), req.file.filename);
  res.json({ success: true, id: result.lastInsertRowid });
});

// List all students, sorted by surname. Returns summary columns only — the
// heavy `about` text and other detail are fetched per-student via
// GET /api/students/:id. Kept lightweight so the admin table and reader page
// can load the whole roster in one request.
app.get('/api/students', (req, res) => {
  const rows = db.prepare(`
    SELECT id, given_name, surname, phonetic, programme, department, recording_filename
      FROM students
     ORDER BY surname COLLATE NOCASE, given_name COLLATE NOCASE
  `).all();
  res.json(rows);
});

// Full detail for one student (admin only) — includes the fields the summary
// list omits, for the admin detail panel.
app.get('/api/students/:id', requireAdmin, (req, res) => {
  const row = db.prepare(`
    SELECT id, given_name, surname, phonetic, email, programme,
           department, about, photo, recording_filename, created_at
      FROM students WHERE id = ?
  `).get(req.params.id);
  if (!row) {
    return res.status(404).json({ error: 'Student not found' });
  }
  res.json(row);
});

// Update a student's text fields (admin only). The recording and photo files
// are not editable here — only the name and roster metadata.
app.put('/api/students/:id', requireAdmin, (req, res) => {
  const { givenName, surname, phonetic, email, programme, department, about } = req.body;
  if (typeof givenName !== 'string' || typeof surname !== 'string' ||
      !givenName.trim() || !surname.trim()) {
    return res.status(400).json({ error: 'Given name and surname are required' });
  }
  const row = db.prepare('SELECT id FROM students WHERE id = ?').get(req.params.id);
  if (!row) {
    return res.status(404).json({ error: 'Student not found' });
  }
  const str = v => (typeof v === 'string' ? v.trim() : '');
  db.prepare(`
    UPDATE students
       SET given_name = ?, surname = ?, phonetic = ?, email = ?,
           programme = ?, department = ?, about = ?
     WHERE id = ?
  `).run(givenName.trim(), surname.trim(), str(phonetic), str(email),
         str(programme), str(department), str(about), req.params.id);
  res.json({ success: true });
});

// Delete a student (admin only — for cleanup / bad submissions). Removes the
// associated recording file, if any.
app.delete('/api/students/:id', requireAdmin, (req, res) => {
  const row = db.prepare('SELECT recording_filename FROM students WHERE id = ?').get(req.params.id);
  if (row) {
    if (row.recording_filename) {
      const filepath = path.join(RECORDINGS_DIR, row.recording_filename);
      if (fs.existsSync(filepath)) fs.unlinkSync(filepath);
    }
    db.prepare('DELETE FROM students WHERE id = ?').run(req.params.id);
  }
  res.json({ success: true });
});

// Delete several students at once (admin only). Recording files are removed
// after the database rows are committed, so a file-system error cannot leave
// the database half-changed.
app.post('/api/students/bulk-delete', requireAdmin, (req, res) => {
  const ids = req.body && req.body.ids;
  if (!Array.isArray(ids) || ids.length === 0) {
    return res.status(400).json({ error: 'No student IDs provided' });
  }
  const cleanIds = [...new Set(
    ids.map(id => parseInt(id, 10)).filter(id => Number.isInteger(id))
  )];
  if (cleanIds.length === 0) {
    return res.status(400).json({ error: 'No valid student IDs provided' });
  }
  const selectFile = db.prepare('SELECT recording_filename FROM students WHERE id = ?');
  const deleteRow = db.prepare('DELETE FROM students WHERE id = ?');
  const files = [];
  const removeAll = db.transaction(list => {
    let deleted = 0;
    for (const id of list) {
      const row = selectFile.get(id);
      if (!row) continue;
      if (row.recording_filename) files.push(row.recording_filename);
      deleteRow.run(id);
      deleted++;
    }
    return deleted;
  });
  const deleted = removeAll(cleanIds);
  for (const name of files) {
    const filepath = path.join(RECORDINGS_DIR, name);
    if (fs.existsSync(filepath)) {
      try { fs.unlinkSync(filepath); } catch (err) { /* row already gone; leave orphan */ }
    }
  }
  res.json({ success: true, deleted });
});

// --- Roster import from spreadsheet -----------------------------------------
// Accepts an .xlsx or .csv upload, matches columns to known fields by header
// name, and upserts students keyed by student ID. The uploaded file is parsed
// in memory and never written to disk — it is personal data.

// Spreadsheet header text (normalised) -> database column. Headers are matched
// case-insensitively and ignoring punctuation, so "Student ID", "student_id"
// and "studentid" all map to `id`.
const COLUMN_ALIASES = {
  id:         ['id', 'student id', 'student number', 'student no'],
  given_name: ['given name', 'given names', 'first name', 'forename'],
  surname:    ['surname', 'family name', 'last name'],
  phonetic:   ['phonetic', 'phonetic spelling'],
  email:      ['email', 'email address', 'e mail'],
  programme:  ['programme', 'program'],
  department: ['department', 'dept'],
  about:      ['about', 'bio', 'biography'],
  photo:      ['photo', 'photograph', 'photo filename']
};

// Reverse lookup: normalised header -> canonical column name.
const HEADER_LOOKUP = {};
for (const [column, aliases] of Object.entries(COLUMN_ALIASES)) {
  for (const alias of aliases) HEADER_LOOKUP[alias] = column;
}

// Columns an import may write. `id` is the key; `recording_filename` and
// `created_at` are never set by an import.
const IMPORTABLE_COLUMNS = ['given_name', 'surname', 'phonetic', 'email',
                            'programme', 'department', 'about', 'photo'];

/**
 * Normalise a header string: lower-case, with punctuation collapsed to spaces.
 * @param {string} text
 * @returns {string}
 */
function normaliseHeader(text) {
  return String(text).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

/**
 * Convert an ExcelJS cell value to a trimmed string. ExcelJS returns numbers,
 * dates, and rich-text/hyperlink/formula objects as well as plain strings.
 * @param {*} value
 * @returns {string}
 */
function cellToString(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'object') {
    if (typeof value.text === 'string') return value.text.trim();
    if (Array.isArray(value.richText)) return value.richText.map(p => p.text).join('').trim();
    if (value.result !== undefined) return cellToString(value.result);
    if (value.hyperlink) return String(value.hyperlink).replace(/^mailto:/i, '').trim();
  }
  return String(value).trim();
}

// Prepared statements for the upsert.
const findStudent = db.prepare('SELECT id FROM students WHERE id = ?');
const insertStudent = db.prepare(`
  INSERT INTO students (id, given_name, surname, phonetic, email, programme, department, about, photo)
  VALUES (@id, @given_name, @surname, @phonetic, @email, @programme, @department, @about, @photo)
`);

/**
 * Insert a student, or update one that already exists. On update, only columns
 * with a non-empty incoming value are written, so blank cells never erase
 * existing data (e.g. a student's recording or self-entered "about" text).
 * @param {object} rec parsed row keyed by canonical column name; `id` numeric.
 * @returns {'inserted'|'updated'}
 */
function upsertStudent(rec) {
  if (!findStudent.get(rec.id)) {
    const params = { id: rec.id };
    for (const col of IMPORTABLE_COLUMNS) params[col] = rec[col] || null;
    insertStudent.run(params);
    return 'inserted';
  }
  const setCols = IMPORTABLE_COLUMNS.filter(col => rec[col]);
  if (setCols.length > 0) {
    const params = { id: rec.id };
    for (const col of setCols) params[col] = rec[col];
    db.prepare(
      `UPDATE students SET ${setCols.map(c => `${c} = @${c}`).join(', ')} WHERE id = @id`
    ).run(params);
  }
  return 'updated';
}

/**
 * Parse a roster spreadsheet and upsert its rows.
 * @param {Buffer} buffer the uploaded file
 * @param {boolean} isCsv true for .csv, false for .xlsx
 * @returns {Promise<{inserted:number, updated:number, skipped:object[], ignoredColumns:string[]}>}
 */
async function importRoster(buffer, isCsv) {
  const workbook = new ExcelJS.Workbook();
  let sheet;
  if (isCsv) {
    sheet = await workbook.csv.read(Readable.from([buffer]));
  } else {
    await workbook.xlsx.load(buffer);
    sheet = workbook.worksheets[0];
  }
  if (!sheet || sheet.rowCount < 1) {
    throw new Error('The spreadsheet appears to be empty.');
  }

  // Map header columns (row 1) to database fields.
  const colMap = {};
  const ignoredColumns = [];
  sheet.getRow(1).eachCell((cell, colNumber) => {
    const raw = cellToString(cell.value);
    if (!raw) return;
    const column = HEADER_LOOKUP[normaliseHeader(raw)];
    if (column && !(column in colMap)) {
      colMap[column] = colNumber;
    } else {
      ignoredColumns.push(raw);
    }
  });

  const required = ['id', 'given_name', 'surname'];
  const missing = required.filter(c => !(c in colMap));
  if (missing.length > 0) {
    const names = { id: 'student ID', given_name: 'given name', surname: 'surname' };
    throw new Error(`Missing required column(s): ${missing.map(c => names[c]).join(', ')}.`);
  }

  // Parse and validate data rows.
  const valid = [];
  const skipped = [];
  for (let r = 2; r <= sheet.rowCount; r++) {
    const row = sheet.getRow(r);
    const rec = {};
    for (const [column, colNumber] of Object.entries(colMap)) {
      rec[column] = cellToString(row.getCell(colNumber).value);
    }
    if (Object.values(rec).every(v => !v)) continue; // blank row

    if (!/^\d+$/.test(rec.id)) {
      skipped.push({ row: r, reason: `student ID is not a whole number ("${rec.id}")` });
      continue;
    }
    if (!rec.given_name) { skipped.push({ row: r, reason: 'given name is blank' }); continue; }
    if (!rec.surname)    { skipped.push({ row: r, reason: 'surname is blank' }); continue; }
    rec.id = parseInt(rec.id, 10);
    valid.push(rec);
  }

  const apply = db.transaction(rows => {
    let inserted = 0, updated = 0;
    for (const rec of rows) {
      if (upsertStudent(rec) === 'inserted') inserted++; else updated++;
    }
    return { inserted, updated };
  });
  const { inserted, updated } = apply(valid);

  return { inserted, updated, skipped, ignoredColumns };
}

// In-memory upload handler for the roster import — the file is never persisted.
const rosterUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 } // 2 MB — a roster sheet is small
}).single('file');

// Import a roster spreadsheet (admin only).
app.post('/api/import', requireAdmin, (req, res) => {
  rosterUpload(req, res, async (uploadErr) => {
    if (uploadErr) {
      const msg = uploadErr.code === 'LIMIT_FILE_SIZE'
        ? 'File too large — 2 MB maximum.'
        : 'Upload failed.';
      return res.status(400).json({ error: msg });
    }
    if (!req.file) {
      return res.status(400).json({ error: 'No file uploaded.' });
    }
    const name = (req.file.originalname || '').toLowerCase();
    const isCsv = name.endsWith('.csv');
    const isXlsx = name.endsWith('.xlsx');
    if (!isCsv && !isXlsx) {
      return res.status(400).json({ error: 'Unsupported file type — upload a .xlsx or .csv file.' });
    }
    try {
      const summary = await importRoster(req.file.buffer, isCsv);
      res.json({ success: true, ...summary });
    } catch (err) {
      res.status(400).json({ error: err.message || 'Could not read the spreadsheet.' });
    }
  });
});

app.listen(PORT, '127.0.0.1', () => {
  console.log(`Server running on http://localhost:${PORT}`);
  console.log(`  Student page:  http://localhost:${PORT}/`);
  console.log(`  Reader page:   http://localhost:${PORT}/reader.html`);
  console.log(`  Admin page:    http://localhost:${PORT}/admin.html`);
});
