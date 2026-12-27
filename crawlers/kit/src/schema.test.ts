import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { INSTITUTIONS, SCHOOLS, Snapshot, compact, currentTerm, encodeForm, nextTerm, requirementFromText } from './index.ts';

test('snapshot file contract shared with ingest', async (t) => {
  const path = new URL('../../../fixtures/contract/snapshots.json', import.meta.url);
  const { base, cases } = JSON.parse(await readFile(path, 'utf8'));
  const withFields = (fields: object) => ({ ...base, offerings: [{ ...base.offerings[0], ...fields }] });
  for (const { name, fields, snapshot, valid, normalized } of cases) {
    await t.test(name, () => {
      const input = snapshot === undefined ? withFields(fields) : snapshot;
      const result = Snapshot.safeParse(input);
      // Crawlers may clean up padded inputs, but only the normalized file is valid for ingest.
      assert.equal(result.success, valid || normalized !== undefined);
      if (result.success) assert.deepEqual(result.data, normalized ? withFields(normalized) : input);
    });
  }
});

test('v1 fixtures still validate as v2 snapshots', async () => {
  for (const name of ['ntnu-115-1', 'nycu-115-1']) {
    const raw = JSON.parse(await readFile(new URL(`../../../fixtures/${name}.json`, import.meta.url), 'utf8'));
    assert.equal(Snapshot.parse(raw).school, name.split('-')[0]);
  }
});

test('duplicate sourceId and unknown fields are rejected', () => {
  const base = {
    school: 'ntu', schoolName: 'x', term: '115-1', isDemo: true,
    offerings: [{ sourceId: 'a', courseCode: 'c', title: 't', instructors: [], sourceUrl: 'https://example.edu/' }]
  };
  assert.ok(Snapshot.safeParse(base).success);
  const distinct = ['é', 'e\u0301'].map((sourceId) => ({ ...base.offerings[0], sourceId }));
  assert.deepEqual(Snapshot.parse({ ...base, offerings: distinct }).offerings, distinct);
  const padded = { ...base.offerings[0], sourceId: '\u0085a\ufeff' };
  assert.ok(!Snapshot.safeParse({ ...base, offerings: [base.offerings[0], padded] }).success);
  assert.ok(!Snapshot.safeParse({ ...base, offerings: [base.offerings[0], base.offerings[0]] }).success);
  assert.ok(!Snapshot.safeParse({ ...base, offerings: [{ ...base.offerings[0], bogus: 1 }] }).success);
  assert.ok(!Snapshot.safeParse({ ...base, term: '2026-fall' }).success);
  const one = base.offerings[0];
  assert.ok(!Snapshot.safeParse({ ...base, offerings: [{ ...one, sourceUrl: 'https:example.edu' }] }).success);
  assert.ok(!Snapshot.safeParse({ ...base, offerings: [{ ...one, sourceUrl: 'bad-url' }] }).success);
  assert.ok(!Snapshot.safeParse({ ...base, offerings: [{ ...one, title: 'A\u0000B' }] }).success);
  assert.ok(!Snapshot.safeParse({ ...base, offerings: [{ ...one, credits: 2.345 }] }).success);
  assert.ok(Snapshot.safeParse({ ...base, offerings: [{ ...one, credits: 2.2 }] }).success);
  assert.ok(!Snapshot.safeParse({ ...base, offerings: [{ ...one, schedule: [{ day: 1, periods: ['1'], room: 'x' }] }] }).success);
  assert.ok(Snapshot.safeParse({ ...base, source: { name: 's', url: 'https://example.edu/', fetchedAt: '2026-11-26T12:00:00Z' } }).success);
  assert.ok(!Snapshot.safeParse({ ...base, source: { name: 's', url: 'https://example.edu/', fetchedAt: '2026-11-26T12:00Z' } }).success);
  assert.ok(!Snapshot.safeParse({ ...base, source: { name: 's', url: 'https://example.edu/', fetchedAt: '2026-11-26T24:00:00Z' } }).success);
});

test('helpers', () => {
  assert.deepEqual(compact({ notes: '\u0085 ', title: ' A\u0085' }), { title: 'A' });
  assert.equal(currentTerm(new Date('2026-11-26T00:00:00Z')), '115-1');
  assert.equal(currentTerm(new Date('2027-03-01T00:00:00Z')), '115-2');
  assert.equal(nextTerm('115-1'), '115-2');
  assert.equal(nextTerm('115-2'), '116-1');
  assert.equal(requirementFromText('必修'), 'required');
  assert.equal(requirementFromText('通識選修'), 'general');
  assert.equal(requirementFromText(undefined), undefined);
});

test('school slugs come from data/institutions.json', () => {
  const base = {
    schoolName: 'x', term: '115-1', isDemo: true,
    offerings: [{ sourceId: 'a', courseCode: 'c', title: 't', instructors: [], sourceUrl: 'https://example.edu/' }]
  };
  assert.equal(INSTITUTIONS.length, Object.keys(SCHOOLS).length);
  assert.equal(SCHOOLS.nsysu?.name, '國立中山大學');
  assert.equal(SCHOOLS.ntu?.nameEn, 'National Taiwan University');
  assert.ok(Snapshot.safeParse({ ...base, school: 'nsysu' }).success);
  assert.ok(!Snapshot.safeParse({ ...base, school: 'nowhere' }).success);
  assert.ok(!Snapshot.safeParse({ ...base, school: 'toString' }).success);
});

test('encodeForm writes legacy charsets', () => {
  assert.equal(encodeForm({ a: 'x y', b: '+/=' }), 'a=x+y&b=%2B%2F%3D');
  assert.equal(encodeForm({ q: '中山' }, 'big5'), 'q=%A4%A4%A4s');
  assert.equal(encodeForm({ q: '中山' }), new URLSearchParams({ q: '中山' }).toString());
});
