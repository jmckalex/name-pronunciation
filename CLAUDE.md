# Project Operating Instructions

This file is read by Claude Code at the start of every session. It establishes the working agreements that apply across all tasks.

## Context

This project builds a name-pronunciation web app, hosted on a DigitalOcean droplet. The London School of Economics is interested in using it. The app is a Node.js/Express server (`server.js`) serving static HTML from `public/` and persisting user-submitted audio in `recordings/` and student photos in `photos/`.

The architect (the human you are working with) is Jason. Jason works in vanilla JavaScript (ES2022+), not TypeScript. There is no compilation step. JSDoc comments document public functions.

## Working Agreements

### Branching and commits

- **Never commit directly to `main`.** All work happens on branches.
- **Branch names follow conventions**: `agent-N-description` for autonomous sessions (`agent-1-recording-ui`, `agent-2-storage-quota`), `feature/something` for features, `fix/something` for bug fixes.
- **Commit frequently.** Each logically complete unit of work gets its own commit. Small commits are recoverable; large ones are not.
- **Commit messages follow conventional commits**: `feat:`, `fix:`, `refactor:`, `test:`, `docs:`, `chore:`. Subject under 72 characters, imperative mood ("add" not "added"). Body explains *why* if not self-evident.
- **Once tests exist, every commit must pass them.** Fix tests before committing, or revert.
- **Never use `git push --force`, `git push -f`, or `git reset --hard origin/<branch>`.** If you think you need them, stop and write to `architect-notes.md`.

### The `recordings/` and `photos/` directories are off-limits

The `recordings/` directory holds user-submitted audio — people's names in their own voices. The `photos/` directory holds user-submitted student photographs. Both are sensitive personal data, especially given the LSE context (UK GDPR applies).

- **Never read, edit, write, or delete files inside `recordings/` or `photos/`.** If a task seems to require this, stop and write to `architect-notes.md` first.
- **Never commit anything inside `recordings/` or `photos/`.** The pre-commit hook blocks both; do not bypass it.
- **Storage logic that operates on those directories is fine.** Code that reads/writes to them at runtime (in `server.js` etc.) is the entire point of the app. The restriction is on Claude touching the directory contents directly during development.

### Stopping and asking

When working autonomously (overnight or otherwise), the architect cannot answer questions in real time. When you encounter a situation that needs human judgement, the correct response is **not** to guess and proceed — it is to stop the current task cleanly and write to `architect-notes.md`.

Situations that warrant stopping:

- The task brief is ambiguous on a point that affects your implementation
- You discover a design decision that wasn't anticipated and could go several ways
- A change would affect data handling, privacy, or how recordings are stored or served
- You're about to install a non-trivial dependency that wasn't in the brief
- You're about to refactor something outside your assigned task scope
- You've tried the same fix three times without success
- You're considering modifying anything related to deployment, the droplet, or production configuration

When stopping: leave the codebase in a clean state — committed, tests passing on what you've done — and write a detailed note. Then end the session. Wasted compute is cheaper than wasted code.

### Note-taking format

When stopping to ask, append to `architect-notes.md`:

```
## [YYYY-MM-DD HH:MM] <Task>: <one-line summary>

**Context**: What you were trying to do.

**Question/blocker**: What you need from the architect.

**Options considered**: 2-3 alternatives, with brief pros/cons.

**State of the work**: What branch you're on, what's committed, what's left.

---
```

Don't delete previous notes. The architect reads through them.

### Testing discipline

The project has a test suite: the built-in `node:test` runner, with tests in `test/`, run via `npm test`. The pre-commit hook runs it automatically. When adding new functionality:

- **Every new public function gets a test.** Every bug fix includes a regression test.
- **Run the full test suite before committing.** `npm test`.
- **Don't disable failing tests to make the suite pass.** Fix the underlying issue, or fix the test and explain in the commit message. If unsure, stop and ask.
- **Don't write tests that don't assert anything meaningful.** A test should fail if behaviour breaks.

If you find yourself adding non-trivial logic without a corresponding test, that's a signal to write one.

### Code style

- **Vanilla JavaScript, ES2022+.** Use `import`/`export` (ESM) or `require` (CommonJS) — match the existing project. Check `package.json`'s `"type"` field.
- **JSDoc for public APIs.** Document parameter types, return types, behaviour. Internal helpers can be undocumented if obvious from a short read.
- **Prefer pure functions where reasonable.** Side effects are sometimes necessary (filesystem, network) but localise them and make them visible.
- **Avoid clever code.** Boring readable code is what we want.
- **No `eslint-disable` without a comment explaining why.**

### Security and privacy considerations

This app handles audio recordings, photographs, and short biographies of real people. Things to keep in mind:

- **Input validation on filenames.** Never trust user-supplied filenames; sanitise before any filesystem operation. Path traversal (`../../etc/passwd`) and shell-metacharacter injection are the main risks.
- **MIME type and size limits.** Recordings should have enforced size limits and content-type restrictions.
- **No PII in logs.** Names are PII; logs shouldn't record uploaded names or audio metadata unless necessary.
- **CORS and authentication.** If you're touching anything that affects who can submit or read recordings, stop and ask before changing it.

### Dependencies

- **Don't add dependencies without good reason.** Each is a thing that can break or that introduces supply-chain risk. Prefer 50 lines of code to a 10MB package for one function.
- **Pin versions.** No `^` or `~` ranges for new additions; exact versions.
- **Update with care.** Don't update existing dependencies as part of unrelated work. Updates are their own commits with their own justification.

### What to read first

For any non-trivial task:

1. `README.md` for project overview
2. `server.js` and the contents of `public/`
3. `package.json` for current dependencies and scripts
4. Current state of `architect-notes.md`

### Communication style

When responding to the architect (in commits, notes, or interactive sessions):

- Be direct. Skip preambles.
- Reference specific files and line numbers where relevant.
- Flag uncertainty honestly. "I think this is right but I'm not 100% sure about X" is more useful than false confidence.
- If you made a decision the architect should review, say so explicitly.
- Don't apologise reflexively. A clean explanation is more useful than expressions of regret.

## Project Glossary

- **The architect** — Jason
- **The droplet** — the DigitalOcean VM where the app is deployed
- **Recordings** — user-submitted audio files in `recordings/`, holding name pronunciations
- **Photos** — user-submitted student photographs in `photos/`
- **Personal link** — a student's private page at `/s/<token>`; the secret `token` is their only credential
- **LSE** — London School of Economics, the intended institutional user

## Final Notes

The most important habit: **commit often, on a branch, with the pre-commit hook in place.** Everything else is recoverable from good commit history. Skipping that discipline is the only way to lose real work.

If anything here conflicts with a specific task brief, the brief wins for that task, but flag the conflict in `architect-notes.md` so the standing instructions can be updated.
