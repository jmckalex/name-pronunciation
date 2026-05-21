// test/groups.test.js
const test = require('node:test');
const assert = require('node:assert');
const { GROUP_TYPES, deriveGroupCode, parseGroupsDocument } = require('../lib/groups');

// --- deriveGroupCode --------------------------------------------------------

test('deriveGroupCode appends the number for a class or seminar', () => {
  assert.strictEqual(deriveGroupCode('PH426', 'class', 1), 'PH426class1');
  assert.strictEqual(deriveGroupCode('EC420', 'seminar', 2), 'EC420seminar2');
});

test('deriveGroupCode omits the number for a lecture', () => {
  assert.strictEqual(deriveGroupCode('PH426', 'lecture', null), 'PH426lecture');
});

test('deriveGroupCode normalises the course code — upper-case, alphanumeric only', () => {
  assert.strictEqual(deriveGroupCode('ph 426', 'class', 1), 'PH426class1');
  assert.strictEqual(deriveGroupCode('ec-420', 'seminar', 3), 'EC420seminar3');
});

// --- parseGroupsDocument: happy path ---------------------------------------

test('parseGroupsDocument accepts a well-formed document', () => {
  const doc = {
    groups: [
      { type: 'lecture', courseCode: 'PH426', title: 'Philosophy of Science',
        students: [101, 102, 103] },
      { type: 'class', courseCode: 'PH426', number: 1, students: [101, 102] },
      { type: 'seminar', courseCode: 'EC420', number: 2, students: [103] }
    ]
  };
  const { groups, errors } = parseGroupsDocument(doc);
  assert.deepStrictEqual(errors, []);
  assert.strictEqual(groups.length, 3);
  assert.deepStrictEqual(groups[0], {
    code: 'PH426lecture', type: 'lecture', courseCode: 'PH426', number: null,
    title: 'Philosophy of Science', studentIds: [101, 102, 103]
  });
  assert.strictEqual(groups[1].code, 'PH426class1');
  assert.strictEqual(groups[2].code, 'EC420seminar2');
});

test('parseGroupsDocument accepts a JSON string and a bare array', () => {
  const fromString = parseGroupsDocument('{"groups":[{"type":"class","courseCode":"PH426","number":1,"students":[1]}]}');
  assert.strictEqual(fromString.groups.length, 1);
  const fromArray = parseGroupsDocument([
    { type: 'class', courseCode: 'PH426', number: 1, students: [1] }
  ]);
  assert.strictEqual(fromArray.groups.length, 1);
});

test('parseGroupsDocument coerces and de-duplicates student IDs', () => {
  const { groups } = parseGroupsDocument([
    { type: 'class', courseCode: 'PH426', number: 1, students: [1, '2', 2, 1] }
  ]);
  assert.deepStrictEqual(groups[0].studentIds, [1, 2]);
});

test('parseGroupsDocument treats a missing title as null', () => {
  const { groups } = parseGroupsDocument([
    { type: 'class', courseCode: 'PH426', number: 1, students: [] }
  ]);
  assert.strictEqual(groups[0].title, null);
  assert.deepStrictEqual(groups[0].studentIds, []);
});

// --- parseGroupsDocument: structural errors --------------------------------

test('parseGroupsDocument rejects a non-JSON string', () => {
  const { groups, errors } = parseGroupsDocument('not json {');
  assert.strictEqual(groups.length, 0);
  assert.strictEqual(errors.length, 1);
  assert.match(errors[0], /valid JSON/);
});

test('parseGroupsDocument rejects a document without a groups array', () => {
  const { groups, errors } = parseGroupsDocument({ foo: 'bar' });
  assert.strictEqual(groups.length, 0);
  assert.match(errors[0], /"groups" array/);
});

test('parseGroupsDocument rejects an unknown type', () => {
  const { groups, errors } = parseGroupsDocument([
    { type: 'tutorial', courseCode: 'PH426', students: [1] }
  ]);
  assert.strictEqual(groups.length, 0);
  assert.match(errors[0], /lecture, class, or seminar/);
});

test('parseGroupsDocument requires a course code', () => {
  const { groups, errors } = parseGroupsDocument([
    { type: 'lecture', courseCode: '   ', students: [1] }
  ]);
  assert.strictEqual(groups.length, 0);
  assert.match(errors[0], /"courseCode" is required/);
});

test('parseGroupsDocument requires a number for a class or seminar', () => {
  const { groups, errors } = parseGroupsDocument([
    { type: 'class', courseCode: 'PH426', students: [1] }
  ]);
  assert.strictEqual(groups.length, 0);
  assert.match(errors[0], /"number" must be a positive whole number/);
});

test('parseGroupsDocument forbids a number on a lecture', () => {
  const { groups, errors } = parseGroupsDocument([
    { type: 'lecture', courseCode: 'PH426', number: 1, students: [1] }
  ]);
  assert.strictEqual(groups.length, 0);
  assert.match(errors[0], /a lecture must not have a "number"/);
});

test('parseGroupsDocument reports a non-numeric student ID but keeps the rest', () => {
  const { groups, errors } = parseGroupsDocument([
    { type: 'class', courseCode: 'PH426', number: 1, students: [1, 'abc', 3] }
  ]);
  assert.strictEqual(groups.length, 1);
  assert.deepStrictEqual(groups[0].studentIds, [1, 3]);
  assert.strictEqual(errors.length, 1);
  assert.match(errors[0], /not a positive whole number/);
});

test('parseGroupsDocument keeps the first of two groups with the same code', () => {
  const { groups, errors } = parseGroupsDocument([
    { type: 'class', courseCode: 'PH426', number: 1, students: [1] },
    { type: 'class', courseCode: 'ph 426', number: 1, students: [2] }
  ]);
  assert.strictEqual(groups.length, 1);
  assert.deepStrictEqual(groups[0].studentIds, [1]);
  assert.match(errors[0], /duplicate group/);
});

test('parseGroupsDocument skips a bad group but keeps good ones', () => {
  const { groups, errors } = parseGroupsDocument([
    { type: 'class', courseCode: 'PH426', number: 1, students: [1] },
    { type: 'nonsense' },
    { type: 'seminar', courseCode: 'EC420', number: 1, students: [2] }
  ]);
  assert.strictEqual(groups.length, 2);
  assert.strictEqual(errors.length, 1);
});

test('GROUP_TYPES holds exactly the three teaching kinds', () => {
  assert.deepStrictEqual([...GROUP_TYPES].sort(), ['class', 'lecture', 'seminar']);
});
