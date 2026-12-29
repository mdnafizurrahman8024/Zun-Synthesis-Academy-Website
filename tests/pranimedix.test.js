// Run with: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const { safeLink, readPosts, view, nextProgram } = require('../app/static/js/zsa-pranimedix.js');

test('links are https or pages of pranimedix.app, nothing else', () => {
  assert.equal(safeLink('/updates/', true), 'https://pranimedix.app/updates/');
  assert.equal(safeLink('/updates/', false), 'https://pranimedix.app/en/updates/');
  assert.equal(safeLink('https://doi.org/x', true), 'https://doi.org/x');
  for (const bad of ['javascript:alert(1)', '//evil.com', '/\\evil.com', 'http://a.b', '', null]) assert.equal(safeLink(bad, true), '');
});

test('posts that point back to the academy are not shown twice', () => {
  const row = (x) => ({ title_bn: 'ক', event_date: '2026-12-24', section: 'activity', ...x });
  const rows = [row({ link_url: '/learn/' }), row({ link_url: '/learn/advancing-poultry-health/' }), row({ link_url: 'https://www.zunsynthesisacademy.me/x' }), row({ link_url: 'https://zunsynthesisacademy.me.evil.com' }), row({}), row({ title_bn: '' }), row({ event_date: 'x' })];
  assert.equal(readPosts(rows).length, 2);
  assert.deepEqual(readPosts(null), []);
});

test('a post is shown in the chosen language, Bangla when there is no English', () => {
  const r = { section: 'update', event_date: '2026-12-24', title_bn: 'রোগ যাচাই', title_en: 'Disease check', label_bn: 'PoultryMedix', body_bn: ' প্রথম\nদ্বিতীয়' };
  assert.equal(view(r, true).title, 'রোগ যাচাই');
  assert.match(view(r, true).day, /২৪ ডিসেম্বর/);
  const en = view(r, false);
  assert.deepEqual([en.title, en.label, en.text, en.day, en.link], ['Disease check', 'PoultryMedix', 'প্রথম', '24 December 2026', 'https://pranimedix.app/en/updates/']);
  assert.equal(view({ ...r, month_only: true }, false).day, 'December 2026');
});

test('the hero shows the nearest open program, and none when all are over', () => {
  const p = (slug, x) => ({ slug, cover_image_url: '/images/a.webp', cta_url: '/a', ...x });
  const now = Date.parse('2026-12-24T12:00:00Z');
  assert.equal(nextProgram([p('later', { start_date: '2027-02-01' }), p('soon', { start_date: '2027-01-10' }), p('undated'), p('over', { start_date: '2026-12-01' })], now).slug, 'soon');
  assert.equal(nextProgram([p('undated')], now).slug, 'undated');
  assert.equal(nextProgram([p('over', { start_date: '2026-12-01' }), p('bad', { cta_url: 'javascript:1' }), p('nopic', { cover_image_url: null })], now), null);
});
