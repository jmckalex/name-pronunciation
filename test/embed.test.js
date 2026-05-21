// test/embed.test.js
const test = require('node:test');
const assert = require('node:assert');
const { escapeHtml, groupLabel, renderGroupEmbed } = require('../lib/embed');

// --- escapeHtml -------------------------------------------------------------

test('escapeHtml escapes the HTML-significant characters', () => {
  assert.strictEqual(escapeHtml(`<a href="x">&'`), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;');
});

test('escapeHtml renders null and undefined as an empty string', () => {
  assert.strictEqual(escapeHtml(null), '');
  assert.strictEqual(escapeHtml(undefined), '');
});

// --- groupLabel -------------------------------------------------------------

test('groupLabel omits the number for a lecture', () => {
  assert.strictEqual(groupLabel('lecture', null), 'Lecture');
});

test('groupLabel includes the number for a class or seminar', () => {
  assert.strictEqual(groupLabel('class', 2), 'Class 2');
  assert.strictEqual(groupLabel('seminar', 1), 'Seminar 1');
});

// --- renderGroupEmbed -------------------------------------------------------

const GROUP = { code: 'PH426class1', type: 'class', courseCode: 'PH426', number: 1,
                title: 'Philosophy of Science' };

test('renderGroupEmbed renders one rooted div with a scoped style block', () => {
  const html = renderGroupEmbed(GROUP, [], 'https://x.ac.uk');
  assert.ok(html.trimStart().startsWith('<div class="npg-embed">'));
  assert.ok(html.trimEnd().endsWith('</div>'));
  assert.ok(html.includes('<style>'));
  // Every rule is scoped under .npg-embed so it cannot leak into the host page.
  assert.ok(!/\n\.[a-z]/.test(html.replace(/\.npg-embed/g, '')));
});

test('renderGroupEmbed shows the course code, group label, and title', () => {
  const html = renderGroupEmbed(GROUP, [], 'https://x.ac.uk');
  assert.ok(html.includes('PH426'));
  assert.ok(html.includes('Class 1'));
  assert.ok(html.includes('Philosophy of Science'));
});

test('renderGroupEmbed builds absolute media URLs from the base URL', () => {
  const students = [{ given_name: 'David', surname: 'Abebe', phonetic: 'ah-BEH-beh',
                      photo: 'pic.jpg', recording_filename: 'rec.wav' }];
  const html = renderGroupEmbed(GROUP, students, 'https://x.ac.uk/');
  assert.ok(html.includes("url('https://x.ac.uk/photos/pic.jpg')"));
  assert.ok(html.includes('src="https://x.ac.uk/recordings/rec.wav"'));
  // A trailing slash on the base URL must not produce a doubled slash.
  assert.ok(!html.includes('x.ac.uk//'));
});

test('renderGroupEmbed shows initials and a no-recording note when media is absent', () => {
  const students = [{ given_name: 'Mei', surname: 'Lin', phonetic: '', photo: null,
                      recording_filename: null }];
  const html = renderGroupEmbed(GROUP, students, 'https://x.ac.uk');
  assert.ok(html.includes('>ML<'));
  assert.ok(html.includes('no recording'));
  assert.ok(!html.includes('<audio'));
});

test('renderGroupEmbed escapes student-supplied text', () => {
  const students = [{ given_name: '<script>alert(1)</script>', surname: '"&<>',
                      phonetic: '</style>', photo: null, recording_filename: null }];
  const html = renderGroupEmbed(GROUP, students, 'https://x.ac.uk');
  assert.ok(!html.includes('<script>alert(1)'));
  assert.ok(!html.includes('</style>x'));
  assert.ok(html.includes('&lt;script&gt;'));
});

test('renderGroupEmbed handles an empty group', () => {
  const html = renderGroupEmbed(GROUP, [], 'https://x.ac.uk');
  assert.ok(html.includes('No students listed yet.'));
  assert.ok(!html.includes('<audio'));
});

test('renderGroupEmbed links back to the group page', () => {
  const html = renderGroupEmbed(GROUP, [], 'https://x.ac.uk');
  assert.ok(html.includes('href="https://x.ac.uk/g/PH426class1"'));
});
