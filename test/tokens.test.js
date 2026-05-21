// test/tokens.test.js
const test = require('node:test');
const assert = require('node:assert');
const { generateToken } = require('../lib/tokens');

test('generateToken produces a URL-safe string', () => {
  // base64url alphabet only — safe to use unescaped in a URL path.
  assert.match(generateToken(), /^[A-Za-z0-9_-]+$/);
});

test('generateToken produces a token of adequate length', () => {
  // 16 bytes of base64url is 22 characters.
  assert.strictEqual(generateToken().length, 22);
});

test('generateToken does not collide across many calls', () => {
  const seen = new Set();
  for (let i = 0; i < 20000; i++) seen.add(generateToken());
  assert.strictEqual(seen.size, 20000, 'every generated token should be unique');
});
