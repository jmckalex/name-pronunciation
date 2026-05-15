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

// Delete a recording (for cleanup / bad submissions)
app.delete('/api/recordings/:id', (req, res) => {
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
