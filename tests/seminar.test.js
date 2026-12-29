// Run with: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { formLink, signupState } = require('../app/static/js/zsa-seminar.js');

test('only a Google Form is linked', () => {
  assert.equal(formLink('https://forms.gle/abc'), 'https://forms.gle/abc');
  assert.equal(formLink('https://docs.google.com/forms/d/e/x/viewform'), 'https://docs.google.com/forms/d/e/x/viewform');
  for (const bad of ['', null, 'http://forms.gle/a', 'https://docs.google.com/document/d/x', 'https://forms.gle.evil.com/a', 'javascript:alert(1)']) assert.equal(formLink(bad), '');
});

test('the button follows the dates, and the page stays as a record', () => {
  const at = (when, form) => signupState(form, '2027-01-07T23:59:59+06:00', '2027-01-08T20:30:00+06:00', Date.parse(when));
  assert.equal(at('2026-12-31T10:00:00+06:00', ''), 'soon');
  assert.equal(at('2027-01-07T23:59:00+06:00', 'x'), 'open');
  assert.equal(at('2027-01-08T19:00:00+06:00', 'x'), 'closed');
  assert.equal(at('2027-01-08T20:31:00+06:00', 'x'), 'over');
});

test('every text of the page is there in English and Bangla', () => {
  const html = fs.readFileSync(path.join(__dirname, '../app/static/advancing-poultry-health.html'), 'utf8');
  const count = (lang) => html.split(`data-l="${lang}"`).length;
  assert.ok(count('en') > 40);
  assert.equal(count('en'), count('bn'));
});
