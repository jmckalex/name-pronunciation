// server.js
const express = require('express');
const multer = require('multer');
const Database = require('better-sqlite3');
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

// Database setup
const db = new Database(path.join(__dirname, 'pronunciations.db'));
db.exec(`
  CREATE TABLE IF NOT EXISTS recordings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    given_name TEXT NOT NULL,
    surname TEXT NOT NULL,
    phonetic TEXT,
    filename TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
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

// Submit a recording
app.post('/api/submit', upload.single('audio'), (req, res) => {
  const { givenName, surname, phonetic } = req.body;
  if (!givenName || !surname || !req.file) {
    return res.status(400).json({ error: 'Missing required fields' });
  }
  const stmt = db.prepare(
    'INSERT INTO recordings (given_name, surname, phonetic, filename) VALUES (?, ?, ?, ?)'
  );
  const result = stmt.run(givenName.trim(), surname.trim(), (phonetic || '').trim(), req.file.filename);
  res.json({ success: true, id: result.lastInsertRowid });
});

// List all recordings, sorted by surname
app.get('/api/recordings', (req, res) => {
  const rows = db.prepare(
    'SELECT id, given_name, surname, phonetic, filename, created_at FROM recordings ORDER BY surname COLLATE NOCASE, given_name COLLATE NOCASE'
  ).all();
  res.json(rows);
});

// Update a recording's metadata (admin only). The audio file itself is not
// editable here — only the submitted name fields.
app.put('/api/recordings/:id', requireAdmin, (req, res) => {
  const { givenName, surname, phonetic } = req.body;
  if (typeof givenName !== 'string' || typeof surname !== 'string' ||
      !givenName.trim() || !surname.trim()) {
    return res.status(400).json({ error: 'Given name and surname are required' });
  }
  const row = db.prepare('SELECT id FROM recordings WHERE id = ?').get(req.params.id);
  if (!row) {
    return res.status(404).json({ error: 'Recording not found' });
  }
  const cleanPhonetic = typeof phonetic === 'string' ? phonetic.trim() : '';
  db.prepare(
    'UPDATE recordings SET given_name = ?, surname = ?, phonetic = ? WHERE id = ?'
  ).run(givenName.trim(), surname.trim(), cleanPhonetic, req.params.id);
  res.json({ success: true });
});

// Delete a recording (admin only — for cleanup / bad submissions)
app.delete('/api/recordings/:id', requireAdmin, (req, res) => {
  const row = db.prepare('SELECT filename FROM recordings WHERE id = ?').get(req.params.id);
  if (row) {
    const filepath = path.join(RECORDINGS_DIR, row.filename);
    if (fs.existsSync(filepath)) fs.unlinkSync(filepath);
    db.prepare('DELETE FROM recordings WHERE id = ?').run(req.params.id);
  }
  res.json({ success: true });
});

app.listen(PORT, '127.0.0.1', () => {
  console.log(`Server running on http://localhost:${PORT}`);
  console.log(`  Student page:  http://localhost:${PORT}/`);
  console.log(`  Reader page:   http://localhost:${PORT}/reader.html`);
});
