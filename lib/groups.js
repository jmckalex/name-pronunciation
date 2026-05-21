// lib/groups.js
// Parsing and validation for the course-group definitions uploaded on the
// admin page. A group is a lecture, class, or seminar for a given course; the
// uploaded JSON lists, for each group, the student IDs that belong to it.
//
// Everything here is pure — no database, no filesystem — so it can be unit
// tested in isolation. The server layer takes the parsed groups, checks the
// student IDs against the roster, and upserts them.

// The three kinds of teaching group. A lecture has no number (one per course);
// a class or seminar carries a number, so a course can have several.
const GROUP_TYPES = ['lecture', 'class', 'seminar'];

/**
 * Coerce a value to a positive whole number, or null if it is not one.
 * Accepts a number or a string of digits, so JSON `1` and `"1"` both work.
 * @param {*} value
 * @returns {number|null}
 */
function toPositiveInt(value) {
  if (typeof value === 'number' && Number.isInteger(value) && value > 0) {
    return value;
  }
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    const n = parseInt(value.trim(), 10);
    if (n > 0) return n;
  }
  return null;
}

/**
 * Derive the URL code that identifies a group, e.g. `PH426CLASS1`. It is the
 * course code (letters and digits only, upper-cased), then the type, then the
 * number for a class or seminar. This is the `<code>` in `/g/<code>`.
 *
 * @param {string} courseCode the course code, e.g. "PH426" or "ph 426".
 * @param {string} type 'lecture', 'class', or 'seminar'.
 * @param {number|null} [number] the class/seminar number; omitted for a lecture.
 * @returns {string} the URL code.
 */
function deriveGroupCode(courseCode, type, number) {
  const course = String(courseCode).toUpperCase().replace(/[^A-Z0-9]/g, '');
  const kind = String(type).toLowerCase();
  const suffix = kind === 'lecture' || number == null ? '' : String(number);
  return `${course}${kind}${suffix}`;
}

/**
 * @typedef {object} NormalisedGroup
 * @property {string} code the URL code, e.g. "PH426CLASS1".
 * @property {string} type 'lecture', 'class', or 'seminar'.
 * @property {string} courseCode normalised course code, e.g. "PH426".
 * @property {number|null} number the class/seminar number; null for a lecture.
 * @property {string|null} title optional human-readable course name.
 * @property {number[]} studentIds unique, positive student IDs in the group.
 */

/**
 * Parse and validate an uploaded groups document.
 *
 * Accepts either a JSON string or an already-parsed value. The expected shape
 * is `{ "groups": [ ... ] }`; a bare array is also accepted. Each group is
 * validated structurally — valid ones are returned in normalised form, and
 * every problem is collected as a human-readable message rather than thrown.
 * A group with any structural error is skipped whole.
 *
 * @param {string|object} input the uploaded document.
 * @returns {{groups: NormalisedGroup[], errors: string[]}}
 */
function parseGroupsDocument(input) {
  const errors = [];
  let doc = input;
  if (typeof input === 'string') {
    try {
      doc = JSON.parse(input);
    } catch (_) {
      return { groups: [], errors: ['The file is not valid JSON.'] };
    }
  }

  const list = Array.isArray(doc) ? doc
    : doc && typeof doc === 'object' && Array.isArray(doc.groups) ? doc.groups
    : null;
  if (!list) {
    return { groups: [], errors: ['Expected a JSON object with a "groups" array.'] };
  }

  const groups = [];
  const seenCodes = new Set();

  list.forEach((raw, index) => {
    const where = `Group ${index + 1}`;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      errors.push(`${where}: not an object.`);
      return;
    }

    const type = typeof raw.type === 'string' ? raw.type.toLowerCase().trim() : '';
    if (!GROUP_TYPES.includes(type)) {
      errors.push(`${where}: "type" must be lecture, class, or seminar.`);
      return;
    }

    const rawCourse = typeof raw.courseCode === 'string' ? raw.courseCode.trim() : '';
    const courseCode = rawCourse.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!courseCode) {
      errors.push(`${where}: "courseCode" is required.`);
      return;
    }

    // number: required positive integer for a class/seminar, forbidden for a
    // lecture (there is only ever one lecture per course).
    let number = null;
    if (type === 'lecture') {
      if (raw.number != null) {
        errors.push(`${where} (${courseCode} lecture): a lecture must not have a "number".`);
        return;
      }
    } else {
      number = toPositiveInt(raw.number);
      if (number == null) {
        errors.push(`${where} (${courseCode} ${type}): "number" must be a positive whole number.`);
        return;
      }
    }

    const title = typeof raw.title === 'string' && raw.title.trim()
      ? raw.title.trim()
      : null;
    const code = deriveGroupCode(courseCode, type, number);

    if (!Array.isArray(raw.students)) {
      errors.push(`${where} (${code}): "students" must be an array of student IDs.`);
      return;
    }
    const studentIds = [];
    for (const entry of raw.students) {
      const id = toPositiveInt(entry);
      if (id == null) {
        errors.push(`${where} (${code}): student ID "${entry}" is not a positive whole number.`);
        continue;
      }
      if (!studentIds.includes(id)) studentIds.push(id);
    }

    if (seenCodes.has(code)) {
      errors.push(`${where}: duplicate group "${code}" — only the first occurrence is kept.`);
      return;
    }
    seenCodes.add(code);

    groups.push({ code, type, courseCode, number, title, studentIds });
  });

  return { groups, errors };
}

module.exports = { GROUP_TYPES, deriveGroupCode, parseGroupsDocument };
