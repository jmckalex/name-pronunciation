// test/card-image.test.js
const test = require('node:test');
const assert = require('node:assert');
const { renderStudentCard, isRenderableName } = require('../lib/card-image');

// --- isRenderableName -------------------------------------------------------

test('isRenderableName accepts Latin-script names, accents and punctuation', () => {
  assert.ok(isRenderableName('David Abebe'));
  assert.ok(isRenderableName('José García-López'));
  assert.ok(isRenderableName('Saoirse O’Brien'));
});

test('isRenderableName rejects names in scripts the bundled font lacks', () => {
  assert.ok(!isRenderableName('陈伟'));        // CJK
  assert.ok(!isRenderableName('Мария')); // Cyrillic
  assert.ok(!isRenderableName('محمد'));       // Arabic
});

// --- renderStudentCard ------------------------------------------------------

test('renderStudentCard returns PNG image data', async () => {
  const buf = await renderStudentCard(
    { given_name: 'David', surname: 'Abebe', phonetic: 'ah-BEH-beh' });
  assert.ok(Buffer.isBuffer(buf));
  // The 8-byte PNG signature.
  assert.strictEqual(buf.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.ok(buf.length > 2000);
});

test('renderStudentCard works when there is no phonetic spelling', async () => {
  const buf = await renderStudentCard({ given_name: 'Mei', surname: 'Lin', phonetic: '' });
  assert.strictEqual(buf.subarray(0, 4).toString('hex'), '89504e47');
});

test('renderStudentCard handles a very long name without throwing', async () => {
  const buf = await renderStudentCard(
    { given_name: 'Maximilian Alexander', surname: 'Featherstonehaugh-Cholmondeley',
      phonetic: '' });
  assert.strictEqual(buf.subarray(0, 4).toString('hex'), '89504e47');
});
