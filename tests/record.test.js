// Run with: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const { isOver, recordOf } = require('../app/static/js/zsa-record.js');

test('a program is over the day after its last day, Bangladesh time', () => {
  const at = (p, when) => isOver(p, Date.parse(when));
  const seminar = { category: 'Free Seminar', start_date: '2027-01-08' };
  assert.equal(at({ end_date: '2027-01-08' }, '2027-01-08T23:00:00+06:00'), false);
  assert.equal(at({ end_date: '2027-01-08' }, '2027-01-09T00:01:00+06:00'), true);
  assert.equal(at(seminar, '2027-01-09T00:01:00+06:00'), true, 'a seminar without an end date');
  assert.equal(at({ category: 'Programming & Tech', start_date: '2027-01-08' }, '2027-03-01T00:00:00+06:00'), false, 'a course without an end date stays open');
  assert.equal(at({}, '2027-03-01T00:00:00+06:00'), false);
});

test('the record: PraniMedix first when the form is the same, unknown is left out, zero is kept', () => {
  const program = { external_form_url: 'https://forms.gle/a', record_registered: 9, record_attended: 0, record_certificates: null, record_note: 'own' };
  const event = { registration_url: 'https://forms.gle/a', record_attended: 85, record_note_bn: 'ভালো', record_note_en: '' };
  assert.deepEqual(recordOf(program, [event], false), { counts: [['attended', 85]], note: 'ভালো' });
  assert.deepEqual(recordOf(program, [{ ...event, registration_url: 'https://forms.gle/b' }], false), { counts: [['registered', 9], ['attended', 0]], note: 'own' });
  assert.equal(recordOf({ external_form_url: null }, [{ registration_url: '' }], false), null);
  assert.equal(recordOf({ external_form_url: 'https://forms.gle/a' }, [{ registration_url: 'https://forms.gle/a' }], false), null, 'nothing written, or the database is not upgraded yet');
});
