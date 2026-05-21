// test/og.test.js
const test = require('node:test');
const assert = require('node:assert');
const { studentCardMeta } = require('../lib/og');

const PAGE = 'https://x.ac.uk/p/abc';
const BASE = 'https://x.ac.uk';

test('studentCardMeta builds title, description and url for a student', () => {
  const meta = studentCardMeta(
    { given_name: 'David', surname: 'Abebe', phonetic: '', photo: null }, PAGE, BASE);
  assert.ok(meta.includes('<meta property="og:title" content="How to pronounce David Abebe">'));
  assert.ok(meta.includes('<meta property="og:url" content="https://x.ac.uk/p/abc">'));
  assert.ok(meta.includes('content="Hear how David Abebe says their name aloud."'));
});

test('studentCardMeta puts the phonetic spelling in the description', () => {
  const meta = studentCardMeta(
    { given_name: 'David', surname: 'Abebe', phonetic: 'ah-BEH-beh', photo: null }, PAGE, BASE);
  assert.ok(meta.includes('Phonetic: / ah-BEH-beh /'));
});

test('studentCardMeta uses the student photo as the image when there is one', () => {
  const meta = studentCardMeta(
    { given_name: 'David', surname: 'Abebe', phonetic: '', photo: 'pic.jpg' }, PAGE, BASE);
  assert.ok(meta.includes('<meta property="og:image" content="https://x.ac.uk/photos/pic.jpg">'));
  assert.ok(meta.includes('og:image:alt'));
  assert.ok(meta.includes('content="summary_large_image"'));
  assert.ok(meta.includes('<meta name="twitter:image" content="https://x.ac.uk/photos/pic.jpg">'));
  assert.ok(!meta.includes('og-card.png'));
});

test('studentCardMeta points a photo-less student at their generated card image', () => {
  const meta = studentCardMeta(
    { given_name: 'David', surname: 'Abebe', phonetic: '', photo: null }, PAGE, BASE);
  assert.ok(meta.includes('<meta property="og:image" content="https://x.ac.uk/p/abc/card.png">'));
  assert.ok(meta.includes('content="summary_large_image"'));
  assert.ok(meta.includes('<meta property="og:image:width" content="1200">'));
});

test('studentCardMeta does not double a trailing slash on the base URL', () => {
  const meta = studentCardMeta(
    { given_name: 'D', surname: 'A', phonetic: '', photo: 'p.jpg' }, PAGE, 'https://x.ac.uk/');
  assert.ok(meta.includes('https://x.ac.uk/photos/p.jpg'));
  assert.ok(!meta.includes('x.ac.uk//photos'));
});

test('studentCardMeta returns a generic card, with the fallback image, for an unrecognised link', () => {
  const meta = studentCardMeta(null, PAGE, BASE);
  assert.ok(meta.includes('<meta property="og:title" content="Name Pronunciation">'));
  assert.ok(meta.includes('<meta property="og:image" content="https://x.ac.uk/og-card.png">'));
});

test('studentCardMeta escapes student-supplied text in attribute values', () => {
  const meta = studentCardMeta(
    { given_name: 'A"><script>', surname: 'B&', phonetic: '', photo: null }, PAGE, BASE);
  assert.ok(!meta.includes('<script>'));
  assert.ok(meta.includes('&quot;') && meta.includes('&amp;'));
});
