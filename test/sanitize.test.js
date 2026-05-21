// test/sanitize.test.js
const test = require('node:test');
const assert = require('node:assert');
const { sanitizeBio } = require('../lib/sanitize');

test('sanitizeBio keeps allowed formatting tags', () => {
  const out = sanitizeBio('<p>Hello <strong>world</strong> and <em>all</em>.</p>');
  assert.strictEqual(out, '<p>Hello <strong>world</strong> and <em>all</em>.</p>');
});

test('sanitizeBio keeps lists and blockquotes', () => {
  const out = sanitizeBio('<ul><li>one</li><li>two</li></ul><blockquote>q</blockquote>');
  assert.strictEqual(out, '<ul><li>one</li><li>two</li></ul><blockquote>q</blockquote>');
});

test('sanitizeBio strips <script> tags and their contents', () => {
  const out = sanitizeBio('<p>hi</p><script>alert(1)</script>');
  assert.ok(!out.includes('<script'), 'script tag removed');
  assert.ok(!out.includes('alert'), 'script body removed');
  assert.strictEqual(out, '<p>hi</p>');
});

test('sanitizeBio removes event-handler attributes', () => {
  const out = sanitizeBio('<strong onclick="evil()">bold</strong>');
  assert.ok(!out.includes('onclick'), 'onclick attribute removed');
  assert.ok(out.includes('bold'), 'visible text kept');
});

test('sanitizeBio drops images and their onerror payload', () => {
  const out = sanitizeBio('<img src="x" onerror="alert(1)">');
  assert.ok(!out.includes('<img'), 'img tag removed');
  assert.ok(!out.includes('onerror'), 'onerror handler removed');
});

test('sanitizeBio rejects javascript: link schemes', () => {
  const out = sanitizeBio('<a href="javascript:alert(1)">click</a>');
  assert.ok(!out.includes('javascript:'), 'javascript: URL removed');
  assert.ok(out.includes('click'), 'link text kept');
});

test('sanitizeBio keeps safe links and hardens them', () => {
  const out = sanitizeBio('<a href="https://lse.ac.uk">LSE</a>');
  assert.ok(out.includes('href="https://lse.ac.uk"'), 'safe href kept');
  assert.ok(out.includes('rel="noopener noreferrer nofollow"'), 'rel hardened');
  assert.ok(out.includes('target="_blank"'), 'target added');
});

test('sanitizeBio unwraps disallowed tags but keeps their text', () => {
  const out = sanitizeBio('<div><b>kept</b></div>');
  // <div> and <b> are not allowed; their text content survives.
  assert.ok(out.includes('kept'));
  assert.ok(!out.includes('<div'));
  assert.ok(!out.includes('<b>'));
});

test('sanitizeBio returns an empty string for non-string input', () => {
  assert.strictEqual(sanitizeBio(null), '');
  assert.strictEqual(sanitizeBio(undefined), '');
  assert.strictEqual(sanitizeBio(42), '');
  assert.strictEqual(sanitizeBio({}), '');
});
