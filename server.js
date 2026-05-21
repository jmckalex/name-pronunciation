// server.js
const express = require('express');
const multer = require('multer');
const Database = require('better-sqlite3');
const ExcelJS = require('exceljs');
const { Readable } = require('stream');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { sanitizeBio } = require('./lib/sanitize');
const { generateToken } = require('./lib/tokens');
const { parseGroupsDocument } = require('./lib/groups');
const { renderGroupEmbed } = require('./lib/embed');
const { studentCardMeta } = require('./lib/og');
const { renderStudentCard, isRenderableName } = require('./lib/card-image');

const app = express();
const PORT = process.env.PORT || 3000;
const RECORDINGS_DIR = path.join(__dirname, 'recordings');
const PHOTOS_DIR = path.join(__dirname, 'photos');

// Ensure the upload directories exist. Both hold sensitive personal data
// (recorded voices, student photos) and are gitignored.
for (const dir of [RECORDINGS_DIR, PHOTOS_DIR]) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

// Database setup. The `students` table is the roster: one row per student,
// whether or not they have recorded their name yet. Rows are created by a
// roster spreadsheet import, keyed by student ID. `recording_filename` and
// `photo` are null until the student records a name / uploads a photo via
// their personal link; `token` is the secret carried in that per-student link.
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
    token              TEXT,
    share_token        TEXT,
    recording_filename TEXT,
    created_at         DATETIME DEFAULT CURRENT_TIMESTAMP
  )
`);

// Schema migration: each student carries two secrets. `token` is the credential
// in their private edit link (/s/<token>); `share_token` is the credential in
// the read-only link they may choose to share (/p/<share_token>). They are
// distinct so that sharing the read-only link never exposes edit access. Both
// columns were added after the first release, so an existing database needs
// them bolted on; a unique index on each prevents collisions (SQLite permits
// multiple NULLs in a unique index — the backfill below fills them in).
const studentColumns = db.prepare('PRAGMA table_info(students)').all().map(c => c.name);
for (const col of ['token', 'share_token']) {
  if (!studentColumns.includes(col)) {
    db.exec(`ALTER TABLE students ADD COLUMN ${col} TEXT`);
  }
}
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_students_token ON students(token)');
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_students_share_token ON students(share_token)');

const tokenExists = db.prepare('SELECT 1 FROM students WHERE token = ?');
const shareTokenExists = db.prepare('SELECT 1 FROM students WHERE share_token = ?');

/**
 * Generate a random token that does not collide with one already stored in the
 * given column's uniqueness index.
 * @param {import('better-sqlite3').Statement} existsStmt a prepared
 *   `SELECT 1 FROM students WHERE <column> = ?` statement.
 * @returns {string}
 */
function uniqueToken(existsStmt) {
  let token;
  do { token = generateToken(); } while (existsStmt.get(token));
  return token;
}

// Backfill any student missing either token — every row on the first run after
// each of these features landed. New rows are given both at import time.
for (const [col, existsStmt, noun] of [
  ['token', tokenExists, 'edit-link'],
  ['share_token', shareTokenExists, 'share-link']
]) {
  const missing = db.prepare(`SELECT id FROM students WHERE ${col} IS NULL`).all();
  if (missing.length > 0) {
    const assign = db.prepare(`UPDATE students SET ${col} = ? WHERE id = ?`);
    const backfill = db.transaction(rows => {
      for (const r of rows) assign.run(uniqueToken(existsStmt), r.id);
    });
    backfill(missing);
    console.log(`Assigned ${noun} tokens to ${missing.length} student(s).`);
  }
}

// Course groups — lectures, classes, and seminars. Each `groups` row is one
// teaching group, identified in its URL (`/g/<code>`) by `code`; the
// `group_members` join table records which students belong to it. Both are
// populated by a JSON upload on the admin page. The unique index on `code` is
// NOCASE so `/g/PH426class1` and `/g/ph426class1` cannot become two groups.
db.exec(`
  CREATE TABLE IF NOT EXISTS groups (
    id          INTEGER PRIMARY KEY,
    code        TEXT NOT NULL,
    type        TEXT NOT NULL,
    course_code TEXT NOT NULL,
    number      INTEGER,
    title       TEXT,
    created_at  DATETIME DEFAULT CURRENT_TIMESTAMP
  )
`);
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_groups_code ON groups(code COLLATE NOCASE)');
db.exec(`
  CREATE TABLE IF NOT EXISTS group_members (
    group_id   INTEGER NOT NULL,
    student_id INTEGER NOT NULL,
    PRIMARY KEY (group_id, student_id)
  )
`);
db.exec('CREATE INDEX IF NOT EXISTS idx_group_members_student ON group_members(student_id)');

// --- File uploads from a student's profile page -----------------------------
// One multer instance handles both the audio recording and the photo. The
// destination directory and the file extension are chosen per field, from the
// upload's MIME type — so a WAV recording is no longer mis-saved as `.webm`.
// Files are stored under a random name; the user-supplied filename is ignored.
const AUDIO_MIME_EXT = {
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/wav': 'wav',
  'audio/wave': 'wav',
  'audio/x-wav': 'wav',
  'audio/mp4': 'm4a',
  'audio/mpeg': 'mp3'
};
const PHOTO_MIME_EXT = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp'
};

/**
 * The MIME-to-extension map that applies to a given upload field.
 * @param {string} fieldname multer field name ('photo' or 'audio')
 * @returns {Object<string,string>}
 */
function extMapFor(fieldname) {
  return fieldname === 'photo' ? PHOTO_MIME_EXT : AUDIO_MIME_EXT;
}

const profileStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, file.fieldname === 'photo' ? PHOTOS_DIR : RECORDINGS_DIR);
  },
  filename: (req, file, cb) => {
    // fileFilter rejects unknown MIME types first, so the lookup always hits.
    const ext = extMapFor(file.fieldname)[file.mimetype];
    cb(null, `${crypto.randomBytes(8).toString('hex')}.${ext}`);
  }
});

// Handles a profile submission's optional audio + photo. Used as a callback
// (profileUpload(req, res, cb)) so MIME and size errors can be turned into a
// clean 400 rather than crashing the request.
const profileUpload = multer({
  storage: profileStorage,
  limits: { fileSize: 5 * 1024 * 1024 }, // 5 MB per file
  fileFilter: (req, file, cb) => {
    if (extMapFor(file.fieldname)[file.mimetype]) return cb(null, true);
    cb(new Error(`Unsupported ${file.fieldname === 'photo' ? 'image' : 'audio'} format.`));
  }
}).fields([
  { name: 'audio', maxCount: 1 },
  { name: 'photo', maxCount: 1 }
]);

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

// A student's personal page. The token in the path is the only credential;
// the page itself fetches the student's data from /api/me/:token. An invalid
// token still serves the page — it then shows a "link not recognised" message.
app.get('/s/:token', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'student.html'));
});

// A course group's page. The code in the path identifies the group; the page
// itself fetches its data from /api/groups/:code. An unknown code still serves
// the page — it then shows a "group link not recognised" message.
app.get('/g/:code', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'group.html'));
});

// A course page: every group under one course code, on one page. The page
// fetches its data from /api/courses/:code.
app.get('/c/:code', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'course.html'));
});

// A student's public, read-only "card" — the link a student may choose to
// share. It is addressed by `share_token`, a credential distinct from the
// edit-link `token`, so a shared link never grants edit access. The visible
// page is rendered client-side from /api/card/:shareToken; the Open Graph /
// Twitter Card tags are rendered server-side into the <head> so the link
// unfurls into a preview when posted (link-preview crawlers do not run JS).
const cardTemplate = fs.readFileSync(
  path.join(__dirname, 'public', 'public-card.html'), 'utf8'
);
app.get('/p/:shareToken', (req, res) => {
  const student = db.prepare(
    'SELECT given_name, surname, phonetic, photo FROM students WHERE share_token = ?'
  ).get(req.params.shareToken);
  // Honour X-Forwarded-Proto so URLs are https behind a TLS-terminating proxy —
  // many link-preview crawlers reject a non-https og:image.
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol)
    .split(',')[0].trim();
  const base = `${proto}://${req.get('host')}`;
  const pageUrl = `${base}/p/${encodeURIComponent(req.params.shareToken)}`;
  const meta = studentCardMeta(student, pageUrl, base);
  // A function replacement keeps a `$` in a student's name from being read as
  // a replacement pattern.
  res.type('html').send(cardTemplate.replace('<!--OG-->', () => meta));
});

// The personalised Open Graph card image for a shared link — the picture that
// appears when the link is posted somewhere that shows previews. It carries
// the student's initials and name (see lib/card-image.js) and is generated on
// the fly. Falls back to the generic public/og-card.png for an unrecognised
// link, or a name the card's font cannot render.
app.get('/p/:shareToken/card.png', async (req, res) => {
  const genericCard = path.join(__dirname, 'public', 'og-card.png');
  const student = db.prepare(
    'SELECT given_name, surname, phonetic FROM students WHERE share_token = ?'
  ).get(req.params.shareToken);
  if (!student || !isRenderableName(`${student.given_name} ${student.surname}`)) {
    return res.sendFile(genericCard);
  }
  try {
    const png = await renderStudentCard(student);
    res.set('Cache-Control', 'public, max-age=3600');
    res.type('png').send(png);
  } catch (err) {
    res.sendFile(genericCard);
  }
});

app.use(express.static('public'));
app.use('/recordings', express.static(RECORDINGS_DIR));
app.use('/photos', express.static(PHOTOS_DIR));
app.use(express.json());

/**
 * Delete a file from one of the upload directories, ignoring errors. A missing
 * file counts as success — the goal is only that it is gone. `path.basename`
 * guards against a stored value somehow containing path separators.
 * @param {string} dir
 * @param {string|null|undefined} filename
 */
function deleteFileQuietly(dir, filename) {
  if (!filename) return;
  try {
    const filepath = path.join(dir, path.basename(filename));
    if (fs.existsSync(filepath)) fs.unlinkSync(filepath);
  } catch (_) { /* best effort */ }
}

/**
 * Remove every file multer wrote for a request — used to clean up when a
 * profile update is rejected after the uploads have already reached disk.
 * @param {Object<string, Express.Multer.File[]>} [files] req.files
 */
function removeUploadedFiles(files) {
  if (!files) return;
  for (const list of Object.values(files)) {
    for (const f of list) {
      try { if (f.path && fs.existsSync(f.path)) fs.unlinkSync(f.path); } catch (_) { /* ignore */ }
    }
  }
}

/**
 * Render a value as a quoted CSV cell. Doubles embedded quotes, and defuses
 * spreadsheet formula injection by prefixing a leading =, +, -, @ (or control
 * character) with an apostrophe.
 * @param {*} value
 * @returns {string}
 */
function csvCell(value) {
  let s = String(value == null ? '' : value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

// A student's own view of their roster row, addressed by their secret token.
// The token is the credential, so no admin auth is required here.
app.get('/api/me/:token', (req, res) => {
  const row = db.prepare(`
    SELECT given_name, surname, phonetic, about, photo, recording_filename, share_token
      FROM students WHERE token = ?
  `).get(req.params.token);
  if (!row) {
    return res.status(404).json({ error: 'This link was not recognised.' });
  }
  res.json(row);
});

// A student's public read-only card, addressed by their shareable token.
// Returns only display fields — never a token or email — so a shared link
// exposes a view of the student and nothing more (in particular, not the
// edit-link credential).
app.get('/api/card/:shareToken', (req, res) => {
  const row = db.prepare(`
    SELECT given_name, surname, phonetic, about, photo, recording_filename
      FROM students WHERE share_token = ?
  `).get(req.params.shareToken);
  if (!row) {
    return res.status(404).json({ error: 'This link was not recognised.' });
  }
  res.json(row);
});

// A student updates their own profile via their personal link: they may
// correct their name, (re-)record it, upload a photo, and write a bio. The
// token is validated before multer runs, so an invalid link never writes a
// file. Any field may be omitted; a file already on the row is kept unless a
// new upload replaces it. The bio is sanitised before storage (stored-XSS).
app.post('/api/me/:token', (req, res) => {
  const student = db.prepare('SELECT * FROM students WHERE token = ?').get(req.params.token);
  if (!student) {
    return res.status(404).json({ error: 'This link was not recognised.' });
  }
  profileUpload(req, res, (uploadErr) => {
    if (uploadErr) {
      removeUploadedFiles(req.files);
      const msg = uploadErr.code === 'LIMIT_FILE_SIZE'
        ? 'A file is too large — 5 MB maximum per file.'
        : (uploadErr.message || 'Upload failed.');
      return res.status(400).json({ error: msg });
    }

    const givenName = (req.body.givenName || '').trim();
    const surname = (req.body.surname || '').trim();
    if (!givenName || !surname) {
      removeUploadedFiles(req.files);
      return res.status(400).json({ error: 'Given name and surname are required.' });
    }
    const phonetic = (req.body.phonetic || '').trim();
    const about = sanitizeBio(req.body.about);

    const newAudio = req.files && req.files.audio && req.files.audio[0];
    const newPhoto = req.files && req.files.photo && req.files.photo[0];

    db.prepare(`
      UPDATE students SET given_name = ?, surname = ?, phonetic = ?, about = ?
       WHERE id = ?
    `).run(givenName, surname, phonetic, about, student.id);

    if (newAudio) {
      db.prepare('UPDATE students SET recording_filename = ? WHERE id = ?')
        .run(newAudio.filename, student.id);
      deleteFileQuietly(RECORDINGS_DIR, student.recording_filename);
    }
    if (newPhoto) {
      db.prepare('UPDATE students SET photo = ? WHERE id = ?')
        .run(newPhoto.filename, student.id);
      deleteFileQuietly(PHOTOS_DIR, student.photo);
    }
    res.json({ success: true });
  });
});

// List all students, sorted by surname. Returns summary columns only — the
// heavy `about` text and other detail are fetched per-student via
// GET /api/students/:id. Kept lightweight so the admin table and reader page
// can load the whole roster in one request.
app.get('/api/students', (req, res) => {
  const rows = db.prepare(`
    SELECT id, given_name, surname, phonetic, programme, department,
           photo, recording_filename
      FROM students
     ORDER BY surname COLLATE NOCASE, given_name COLLATE NOCASE
  `).all();
  res.json(rows);
});

// Export every student's personal profile link as a CSV (admin only), for the
// institution to mail-merge. The app does not send email itself. Registered
// before GET /api/students/:id so "links.csv" is not mistaken for an id.
app.get('/api/students/links.csv', requireAdmin, (req, res) => {
  const rows = db.prepare(`
    SELECT id, given_name, surname, email, token
      FROM students
     ORDER BY surname COLLATE NOCASE, given_name COLLATE NOCASE
  `).all();
  const base = `${req.protocol}://${req.get('host')}`;
  const lines = ['student_id,given_name,surname,email,link'];
  for (const r of rows) {
    const link = r.token ? `${base}/s/${r.token}` : '';
    lines.push([r.id, r.given_name, r.surname, r.email, link].map(csvCell).join(','));
  }
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', 'attachment; filename="student-links.csv"');
  res.send(lines.join('\r\n'));
});

// Full detail for one student (admin only) — includes the fields the summary
// list omits, for the admin detail panel.
app.get('/api/students/:id', requireAdmin, (req, res) => {
  const row = db.prepare(`
    SELECT id, given_name, surname, phonetic, email, programme,
           department, about, photo, token, recording_filename, created_at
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
         str(programme), str(department), sanitizeBio(about), req.params.id);
  res.json({ success: true });
});

// Delete a student (admin only — for cleanup / bad submissions). Removes the
// associated recording and photo files, if any.
app.delete('/api/students/:id', requireAdmin, (req, res) => {
  const row = db.prepare(
    'SELECT recording_filename, photo FROM students WHERE id = ?'
  ).get(req.params.id);
  if (row) {
    db.prepare('DELETE FROM students WHERE id = ?').run(req.params.id);
    db.prepare('DELETE FROM group_members WHERE student_id = ?').run(req.params.id);
    deleteFileQuietly(RECORDINGS_DIR, row.recording_filename);
    deleteFileQuietly(PHOTOS_DIR, row.photo);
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
  const selectFiles = db.prepare('SELECT recording_filename, photo FROM students WHERE id = ?');
  const deleteRow = db.prepare('DELETE FROM students WHERE id = ?');
  const deleteMemberships = db.prepare('DELETE FROM group_members WHERE student_id = ?');
  const recordings = [];
  const photos = [];
  const removeAll = db.transaction(list => {
    let deleted = 0;
    for (const id of list) {
      const row = selectFiles.get(id);
      if (!row) continue;
      if (row.recording_filename) recordings.push(row.recording_filename);
      if (row.photo) photos.push(row.photo);
      deleteRow.run(id);
      deleteMemberships.run(id);
      deleted++;
    }
    return deleted;
  });
  const deleted = removeAll(cleanIds);
  for (const name of recordings) deleteFileQuietly(RECORDINGS_DIR, name);
  for (const name of photos) deleteFileQuietly(PHOTOS_DIR, name);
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
  INSERT INTO students (id, given_name, surname, phonetic, email, programme, department, about, photo, token, share_token)
  VALUES (@id, @given_name, @surname, @phonetic, @email, @programme, @department, @about, @photo, @token, @share_token)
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
    const params = {
      id: rec.id,
      token: uniqueToken(tokenExists),
      share_token: uniqueToken(shareTokenExists)
    };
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

    // A roster sheet may carry an `about` column; treat it as untrusted and
    // sanitise it now, so the stored value is consistent with bios authored
    // in the rich-text editor.
    if (rec.about) rec.about = sanitizeBio(rec.about);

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

// --- Course groups ----------------------------------------------------------
// Groups (lectures, classes, seminars) are defined by a JSON upload — see
// lib/groups.js for the document format. The import upserts by group code:
// groups in the file are added or updated, groups not mentioned are left
// untouched. A group's membership is replaced wholesale on every upsert.

// In-memory upload handler for the groups JSON — the file is never persisted.
const groupsUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 } // 2 MB — a group definition file is small
}).single('file');

// Prepared statements for the group upsert.
const findGroupByCode = db.prepare('SELECT id FROM groups WHERE code = ? COLLATE NOCASE');
const insertGroup = db.prepare(
  'INSERT INTO groups (code, type, course_code, number, title) VALUES (?, ?, ?, ?, ?)'
);
const updateGroupRow = db.prepare(
  'UPDATE groups SET type = ?, course_code = ?, number = ?, title = ? WHERE id = ?'
);
const clearGroupMembers = db.prepare('DELETE FROM group_members WHERE group_id = ?');
const addGroupMember = db.prepare(
  'INSERT OR IGNORE INTO group_members (group_id, student_id) VALUES (?, ?)'
);
const studentExistsById = db.prepare('SELECT 1 FROM students WHERE id = ?');

/**
 * Upsert a batch of parsed groups, inside one transaction. Each group is
 * inserted or updated by its code, and its membership replaced. Student IDs
 * not in the roster are skipped and reported.
 * @param {object[]} groups parsed groups from parseGroupsDocument().
 * @returns {{added:string[], updated:string[], unknownStudents:object[]}}
 */
const upsertGroups = db.transaction(groups => {
  const added = [];
  const updated = [];
  const unknownStudents = [];
  for (const g of groups) {
    const existing = findGroupByCode.get(g.code);
    let groupId;
    if (existing) {
      groupId = existing.id;
      updateGroupRow.run(g.type, g.courseCode, g.number, g.title, groupId);
      updated.push(g.code);
    } else {
      groupId = insertGroup.run(g.code, g.type, g.courseCode, g.number, g.title).lastInsertRowid;
      added.push(g.code);
    }
    clearGroupMembers.run(groupId);
    const unknown = [];
    for (const sid of g.studentIds) {
      if (studentExistsById.get(sid)) addGroupMember.run(groupId, sid);
      else unknown.push(sid);
    }
    if (unknown.length > 0) unknownStudents.push({ code: g.code, ids: unknown });
  }
  return { added, updated, unknownStudents };
});

/**
 * Every group with its member count, ordered for display. Shared by the admin
 * list endpoint and the CSV export.
 * @returns {object[]}
 */
function listGroupsWithCounts() {
  return db.prepare(`
    SELECT g.code, g.type, g.course_code, g.number, g.title,
           COUNT(gm.student_id) AS member_count
      FROM groups g
      LEFT JOIN group_members gm ON gm.group_id = g.id
     GROUP BY g.id
     ORDER BY g.course_code COLLATE NOCASE, g.type, g.number
  `).all();
}

// Import course groups from a JSON upload (admin only). Upserts by group code;
// groups already stored that are not in the file are left untouched.
app.post('/api/groups/import', requireAdmin, (req, res) => {
  groupsUpload(req, res, (uploadErr) => {
    if (uploadErr) {
      const msg = uploadErr.code === 'LIMIT_FILE_SIZE'
        ? 'File too large — 2 MB maximum.'
        : 'Upload failed.';
      return res.status(400).json({ error: msg });
    }
    if (!req.file) {
      return res.status(400).json({ error: 'No file uploaded.' });
    }
    if (!(req.file.originalname || '').toLowerCase().endsWith('.json')) {
      return res.status(400).json({ error: 'Unsupported file type — upload a .json file.' });
    }
    const { groups, errors } = parseGroupsDocument(req.file.buffer.toString('utf8'));
    const { added, updated, unknownStudents } = upsertGroups(groups);
    // Groups left alone — already stored, but not present in this upload.
    const touched = new Set([...added, ...updated].map(c => c.toLowerCase()));
    const untouched = listGroupsWithCounts()
      .map(g => g.code)
      .filter(code => !touched.has(code.toLowerCase()));
    res.json({ success: true, added, updated, untouched, unknownStudents, errors });
  });
});

// List every course group with its member count (admin only), for the admin
// page's group directory.
app.get('/api/groups', requireAdmin, (req, res) => {
  res.json(listGroupsWithCounts());
});

// Remove every course group and all memberships (admin only) — the "clean
// slate" action that pairs with the upsert-by-code import.
app.delete('/api/groups', requireAdmin, (req, res) => {
  const wipe = db.transaction(() => {
    db.prepare('DELETE FROM group_members').run();
    return db.prepare('DELETE FROM groups').run().changes;
  });
  res.json({ success: true, deleted: wipe() });
});

// Export every group's page link as a CSV (admin only). Registered before
// GET /api/groups/:code so "links.csv" is not mistaken for a group code.
app.get('/api/groups/links.csv', requireAdmin, (req, res) => {
  const base = `${req.protocol}://${req.get('host')}`;
  const lines = ['code,course_code,type,number,title,members,link'];
  for (const r of listGroupsWithCounts()) {
    lines.push([r.code, r.course_code, r.type, r.number, r.title,
                r.member_count, `${base}/g/${r.code}`].map(csvCell).join(','));
  }
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', 'attachment; filename="group-links.csv"');
  res.send(lines.join('\r\n'));
});

// One group's data for its public /g/<code> page: the group's identity, and
// the students in it — each with the fields the reader page shows, plus the
// bio. The stored `about` is sanitised HTML, safe to render verbatim.
app.get('/api/groups/:code', (req, res) => {
  const group = db.prepare(
    'SELECT id, code, type, course_code, number, title FROM groups WHERE code = ? COLLATE NOCASE'
  ).get(req.params.code);
  if (!group) {
    return res.status(404).json({ error: 'This group link was not recognised.' });
  }
  const students = db.prepare(`
    SELECT s.id, s.given_name, s.surname, s.phonetic, s.about, s.photo,
           s.recording_filename
      FROM group_members gm
      JOIN students s ON s.id = gm.student_id
     WHERE gm.group_id = ?
     ORDER BY s.surname COLLATE NOCASE, s.given_name COLLATE NOCASE
  `).all(group.id);
  res.json({
    code: group.code, type: group.type, courseCode: group.course_code,
    number: group.number, title: group.title, students
  });
});

// Every group under one course code, with each group's students, for the
// public /c/<code> course page. Groups are ordered lecture, then classes, then
// seminars, each by number. The course title is taken from the first group
// that has one (the lecture, where present).
app.get('/api/courses/:code', (req, res) => {
  const courseCode = String(req.params.code).toUpperCase().replace(/[^A-Z0-9]/g, '');
  const groups = db.prepare(`
    SELECT id, code, type, number, title
      FROM groups
     WHERE course_code = ? COLLATE NOCASE
     ORDER BY CASE type WHEN 'lecture' THEN 0 WHEN 'class' THEN 1
                        WHEN 'seminar' THEN 2 ELSE 3 END,
              number
  `).all(courseCode);
  if (groups.length === 0) {
    return res.status(404).json({ error: 'This course link was not recognised.' });
  }
  const membersOf = db.prepare(`
    SELECT s.id, s.given_name, s.surname, s.phonetic, s.about, s.photo,
           s.recording_filename
      FROM group_members gm
      JOIN students s ON s.id = gm.student_id
     WHERE gm.group_id = ?
     ORDER BY s.surname COLLATE NOCASE, s.given_name COLLATE NOCASE
  `);
  const titled = groups.find(g => g.title);
  res.json({
    courseCode,
    title: titled ? titled.title : null,
    groups: groups.map(g => ({
      code: g.code, type: g.type, number: g.number, title: g.title,
      students: membersOf.all(g.id)
    }))
  });
});

// A course group rendered as a self-contained HTML fragment, for embedding the
// group's pronunciation list inside another web page (see lib/embed.js). The
// response is the fragment itself, served as text/html. Public, like the group
// page. A cross-origin page can embed it server-side or in an <iframe>;
// fetching it from client-side script on another origin would additionally
// need a CORS header, which is deliberately not set here — see the README.
app.get('/api/groups/:code/embed.html', (req, res) => {
  const group = db.prepare(
    'SELECT id, code, type, course_code, number, title FROM groups WHERE code = ? COLLATE NOCASE'
  ).get(req.params.code);
  if (!group) {
    return res.status(404).type('text/plain').send('Group not found.');
  }
  const students = db.prepare(`
    SELECT s.given_name, s.surname, s.phonetic, s.photo, s.recording_filename
      FROM group_members gm
      JOIN students s ON s.id = gm.student_id
     WHERE gm.group_id = ?
     ORDER BY s.surname COLLATE NOCASE, s.given_name COLLATE NOCASE
  `).all(group.id);
  const baseUrl = `${req.protocol}://${req.get('host')}`;
  const fragment = renderGroupEmbed({
    code: group.code, type: group.type, courseCode: group.course_code,
    number: group.number, title: group.title
  }, students, baseUrl);
  res.type('text/html; charset=utf-8').send(fragment);
});

app.listen(PORT, '127.0.0.1', () => {
  console.log(`Server running on http://localhost:${PORT}`);
  console.log(`  Landing page:  http://localhost:${PORT}/`);
  console.log(`  Student page:  http://localhost:${PORT}/s/<token>`);
  console.log(`  Reader page:   http://localhost:${PORT}/reader.html`);
  console.log(`  Admin page:    http://localhost:${PORT}/admin.html`);
});
