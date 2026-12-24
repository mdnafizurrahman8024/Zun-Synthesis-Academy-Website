// Run with: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const { safeUrl, isPranimedix, period, works } = require('../app/static/js/zsa-partners.js');

test('partner links are https or pages of this site', () => {
  assert.equal(safeUrl('https://pranimedix.app'), 'https://pranimedix.app');
  assert.equal(safeUrl('/seminars/x'), '/seminars/x');
  for (const bad of ['javascript:alert(1)', '//evil.com', '/\\evil.com', 'http://a.b', 'https://a b', '', null]) assert.equal(safeUrl(bad), '');
});

test('the old PoultryMedix row counts as PraniMedix until the database is upgraded', () => {
  assert.ok(isPranimedix({ name: 'PoultryMedix' }));
  assert.ok(isPranimedix({ name: 'PraniMedix', slug: 'pranimedix' }));
  assert.ok(!isPranimedix({ name: 'PoultryMedix', slug: 'partner-1' }));
  assert.ok(!isPranimedix({ name: 'Vet Club' }));
});

test('dates: running, finished, and none', () => {
  assert.equal(period({ started_on: '2026-03-10' }, false), 'Since 10 March 2026');
  assert.equal(period({ started_on: '2026-03-10' }, true), '১০ মার্চ, ২০২৬ থেকে চলছে');
  assert.equal(period({ started_on: '2026-03-10', ended_on: '2026-06-01' }, false), 'March 2026 to June 2026');
  assert.equal(period({ started_on: '2026-03-10', ended_on: '2026-03-20' }, false), 'March 2026');
  assert.equal(period({}, false), '');
});

test('joint work: planned first, then newest; no title is left out; English when Bangla is missing', () => {
  const row = { activities: [{ date: '2026-01-02', title: 'A' }, { date: '', title: 'Planned', title_bn: 'পরিকল্পনা', link: 'javascript:x' }, { date: '2026-05-02', title: 'B', body: 'b' }, { body: 'no title' }, null] };
  assert.deepEqual(works(row, false).map((w) => w.title), ['Planned', 'B', 'A']);
  assert.deepEqual(works(row, true).map((w) => w.title), ['পরিকল্পনা', 'B', 'A']);
  assert.equal(works(row, false)[0].link, '');
  assert.equal(works(row, false)[1].day, '2 May 2026');
  assert.deepEqual(works({ activities: 'x' }, false), []);
});
