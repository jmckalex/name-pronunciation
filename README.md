# Name Pronunciation Guide

> *"A person's name is to that person the sweetest and most important sound in any language."*
> — Dale Carnegie

A small, self-hosted web application for collecting students' names — their correct spelling and pronunciation — alongside an optional photograph and a short biography, and organising that information by department, degree programme, course, and class.

## Why this exists

The application began with a single, concrete problem. Graduation ceremonies involve reading hundreds of names aloud, from many linguistic backgrounds, and the person at the lectern usually meets most of those names cold. A mispronounced name, on the day it most matters, stings — for the graduating student and their family in the audience. So the first thing the application does is let students record themselves saying their own name, and give the reader a private page to listen through in advance.

But a name is rarely wanted on its own. Around it, the application collects the things that place a student: a photograph, a short biography, and — from the institution's own roster — their department, degree programme, and the courses and classes they take. The result is a small, flexible record of the student body — names, faces, voices, and a few words — that can be browsed whole, a single class at a time, or filtered down to one department or one degree.

Each student gets a personal page — reached through a private link — to record their name, give an optional phonetic spelling, upload a photo, and write a short introduction. The reader gets pages to browse and search: the whole roster, a single teaching group, or a whole course. No accounts to manage, no app to install, nothing to learn.

## Screenshots

*(Add screenshots of the student recording page and the reader's browsing page here once deployed.)*

## How it works

**For students.** Each student has a personal page, reached through a unique secret link (`/s/<token>`) the institution sends them. The page is pre-filled with their name from the roster; they can correct it, record their name via the browser's microphone (the standard MediaRecorder API — no plugins, works on phones and laptops), upload a photo, and write a short "About you" introduction in a simple rich-text editor. Everything can be revisited and changed at the same link until the ceremony. A student may also copy a separate **read-only** link to their page — to paste into an email or an email signature — so others can hear how their name is said. Posted somewhere that shows link previews, it unfurls into a tidy card (via server-rendered Open Graph tags).

**For the reader.** A separate page lists every student grouped alphabetically by surname — each with their photo (or initials), name, phonetic spelling, and an inline audio player — behind a live search filter.

**For the administrator.** A password-protected admin page (`/admin.html`) shows the whole student roster in a searchable, sortable table that stays responsive even with many thousands of students. A detail panel shows each student's photo and personal link and lets their record be corrected, including their bio; records can also be selected and deleted in bulk. A roster can be pre-loaded by uploading a spreadsheet (see "Importing a roster" below), and every student's personal link can be exported as a CSV for the institution to send out by mail-merge. Students can also be organised into **course groups** — lectures, classes, and seminars — each with its own page (see "Course groups" below).

**Behind the scenes.** A small Node/Express server, a SQLite database for the student roster, and audio recordings plus student photos stored on disk. No external services, no third-party APIs, nothing to pay for.

## Importing a roster

Rather than waiting for every student to submit, an administrator can pre-load the roster from a spreadsheet. On the admin page, upload an `.xlsx` or `.csv` file: each row is one student, and columns are matched to fields by their header name — student ID, given name, surname, email, programme, department, phonetic, and about. Student ID, given name, and surname are required; unrecognised columns are reported and ignored.

Students are matched by student ID, so re-uploading a corrected sheet updates existing records rather than duplicating them. A blank cell never overwrites data already held, so an administrative re-upload cannot erase a student's recording or other contributed content.

## Course groups

Students can be organised into the teaching groups they belong to — lectures, classes, and seminars — so that the reader, or anyone preparing for a smaller event, can work through one group at a time rather than the whole roster. Each group has its own page at `/g/<code>` listing just its members.

Groups are defined by uploading a JSON file on the admin page:

```json
{
  "groups": [
    { "type": "lecture", "courseCode": "PH426",
      "title": "Philosophy of Science",
      "students": [100234, 100567] },
    { "type": "class", "courseCode": "PH426", "number": 1,
      "students": [100234] },
    { "type": "seminar", "courseCode": "EC420", "number": 2,
      "students": [100567] }
  ]
}
```

Each group has a `type` (`lecture`, `class`, or `seminar`), a `courseCode`, and a list of `students` given by student ID. A class or seminar also has a `number`; a lecture does not (a course has only one). An optional `title` gives the page a human-readable heading. The group's page code is derived from these — `PH426lecture`, `PH426class1`, `EC420seminar2` — so the page above is reached at `/g/PH426class1`.

Groups are matched by that code: re-uploading a file adds or updates the groups it contains and leaves any others untouched. The admin page reports what was added, updated, and left unchanged, and flags any student IDs not found in the roster. It lists every group with its link (also exportable as a CSV), and a "Remove all groups" action clears them for a fresh start.

Each course also has a **course page** at `/c/<courseCode>` (for example `/c/PH426`) that gathers all of that course's groups — lecture, classes, and seminars — onto one page. Every group is a collapsible section, closed by default and opened with a click (or with "Expand all"), so a course with many groups stays easy to scan. A group page links back to its course page, and the admin group list links to it too.

A group can also be **embedded in another web page**. `GET /api/groups/<code>/embed.html` returns the group as a self-contained HTML fragment — its pronunciation list, with its own scoped styling and no script — that an institution can drop into one of its own pages. Photos and recordings in the fragment are referenced by URL back to this server. The fragment can be included server-side or shown in an `<iframe>`; loading it with client-side script from another origin would additionally need a CORS header, which is not enabled by default (see "Data protection").

## Quick start (local development)

```bash
git clone https://github.com/YOUR-USERNAME/name-pronunciation.git
cd name-pronunciation
npm install
npm start
```

Then open:
- `http://localhost:3000/` — landing page
- `http://localhost:3000/admin.html` — admin roster page (`admin` / `admin`)
- `http://localhost:3000/reader.html` — reader's browsing page
- `http://localhost:3000/s/<token>` — a student's personal page; get a token from the admin page's CSV export

Microphone access requires a secure context, but `localhost` counts as secure, so this works without TLS during development. In production you will need HTTPS (see below).

### Requirements

- Node.js 18 or later (LTS recommended)
- Build tools for `better-sqlite3`: on Debian/Ubuntu, `sudo apt-get install build-essential python3`

### Tests

```bash
npm test
```

The suite uses Node's built-in `node:test` runner — no extra dependencies — and currently covers the bio sanitiser and secure-token generation. A pre-commit hook runs it on every commit.

## Deployment

The application is small enough to run on the cheapest tier of any cloud provider. A typical deployment uses a Linux VM running the Node process as a systemd service behind an nginx reverse proxy with a Let's Encrypt certificate.

### 1. Clone and install

```bash
git clone https://github.com/YOUR-USERNAME/name-pronunciation.git
cd name-pronunciation
npm install --production
```

### 2. Run as a systemd service

Create `/etc/systemd/system/name-pronunciation.service`:

```ini
[Unit]
Description=Name Pronunciation Guide
After=network.target

[Service]
Type=simple
User=YOUR-USER
WorkingDirectory=/home/YOUR-USER/name-pronunciation
ExecStart=/usr/bin/node server.js
Restart=on-failure
Environment=PORT=3001
Environment=NODE_ENV=production

[Install]
WantedBy=multi-user.target
```

Then:

```bash
sudo systemctl daemon-reload
sudo systemctl enable name-pronunciation
sudo systemctl start name-pronunciation
```

### 3. nginx reverse proxy

Create `/etc/nginx/sites-available/pronounce`:

```nginx
server {
    listen 80;
    server_name pronounce.example.ac.uk;

    client_max_body_size 10M;

    location / {
        proxy_pass http://127.0.0.1:3001;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Enable it, then run certbot to add TLS:

```bash
sudo ln -s /etc/nginx/sites-available/pronounce /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d pronounce.example.ac.uk
```

**TLS is not optional.** Browsers refuse microphone access on plain HTTP (except on `localhost`), so the student page will silently fail without a valid certificate.

### 4. Backups

The application's entire state lives in three places:

- `pronunciations.db` — the SQLite database with names and metadata
- `recordings/` — the audio files
- `photos/` — the student photos

A nightly rsync of all three to a second location is enough. For example:

```bash
# /etc/cron.daily/name-pronunciation-backup
rsync -a /home/YOUR-USER/name-pronunciation/pronunciations.db \
         /home/YOUR-USER/name-pronunciation/recordings/ \
         /home/YOUR-USER/name-pronunciation/photos/ \
         backup-host:/backups/name-pronunciation/$(date +\%F)/
```

## Data protection

This application processes voice recordings, photographs, and short written biographies of identifiable individuals — all personal data under UK GDPR. Anyone deploying it for real use should review the following points with their institution's data protection officer.

**Lawful basis.** Consent is the natural basis: students choose to record themselves, and the purpose (helping the reader pronounce their name at graduation) is narrow and obvious. The student-facing page should state the purpose, the retention period, and how to request deletion before they record. Note that pre-loading a roster by spreadsheet import processes identifiable data (names, student IDs, programmes) before any student has acted; whether that is covered by the same basis, or needs its own, is a question for the institution's data protection officer.

**Retention.** Recordings should be deleted shortly after the ceremony — a window of two to four weeks is typical, to allow for rescheduled ceremonies or post-event review. The admin page can delete records individually or in bulk (`DELETE /api/students/:id` and `POST /api/students/bulk-delete`); a scheduled cleanup script is straightforward to add (see "Future work" below).

**Access control.** The admin page (`/admin.html`) and its data-modifying API endpoints are protected by HTTP Basic authentication. The shipped credentials are a placeholder (`admin` / `admin`, overridable via the `ADMIN_USER` and `ADMIN_PASS` environment variables) and **must be changed before any real deployment.**

Each student reaches their own page through a per-student secret link (`/s/<token>`) — a 128-bit unguessable token, exported from the admin page for the institution to distribute (by mail-merge; the app does not send email itself). A leaked link exposes only that one student's page. The tokens do not expire and cannot currently be revoked from the UI; adding revocation would be a small change.

A student may also share a **read-only** link to their own page (`/p/<share_token>`). This carries a *separate* token from the edit link, so sharing it never grants the ability to change the record — it exposes only a view of that one student. The student chooses whether to share it; the group-embed fragment (`/api/groups/<code>/embed.html`) is public on the same footing as the group page it mirrors.

The reader page, by contrast, is still open to anyone with the URL, and `GET /api/students` (which it uses) and the `/photos` and `/recordings` directories are served publicly. The course-group and course pages (`/g/<code>` and `/c/<courseCode>`, and the `GET /api/groups/:code` and `GET /api/courses/:code` data behind them) are public on the same footing: neither a group code nor a course code is a secret, so anyone who can guess or is given one — `PH426class1`, `PH426` and the like are short and predictable — can see those students' photos, names, and recordings. Before deployment you should restrict the reader, group, and course pages to the people who need them — e.g. via HTTP basic auth in nginx, or an institutional SSO integration — and consider whether the public roster and group APIs and the media directories should be locked down with them. (The admin-only group *management* endpoints — upload, list, CSV export, and delete — are already behind the admin password; only the per-group viewing pages are open.)

The HTTP Basic protection on the admin page is deliberately minimal, to keep the surface area small and the code easy to audit; a stronger scheme can be added — see "Future work".

**Storage location.** All data stays on the server you deploy to. No third-party services, no analytics, no CDN. If your institution requires data to remain within a particular jurisdiction, hosting on an appropriate VM is enough to satisfy that.

**Data subject rights.** Students retain the right to access, correct, or delete their recording. The simplest implementation is a contact email address on the student page; deletion via the admin endpoint takes a few seconds.

## Future work / contributions welcome

The reference implementation is intentionally minimal. Likely useful additions:

- **Stronger authentication.** The admin page uses placeholder HTTP Basic credentials; a real deployment needs proper admin credentials, and basic auth or SSO for the reader page. (The student page is now protected by per-student tokens.)
- **Token revocation.** A way to regenerate a student's token from the admin page, invalidating a leaked link.
- **Scheduled cleanup.** A cron job (or `node-cron` task) that deletes recordings and photos older than the configured retention period.
- **IPA helper.** A small clickable IPA palette to make phonetic entry easier for students who want to provide one.
- **Internationalisation.** The student-facing strings are currently in English only.

Contributions are welcome. Please open an issue first to discuss anything substantial.

## Licence

MIT. See `LICENSE`.

## Acknowledgements

Built initially for use at the London School of Economics, with the hope that other institutions might find it useful too. The epigraph is from Dale Carnegie's *How to Win Friends and Influence People* (1936) — a book one need not endorse in its entirety to recognise the truth of that particular line.
