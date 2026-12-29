/**
 * What is kept after a program is over: how many registered, attended and got a certificate, and a short note.
 * The numbers are written in Admin > Programs. A seminar we run with PraniMedix has the same registration form in the
 * PraniMedix apps; the numbers written there come first, so they are typed only once.
 * A number nobody wrote is left out, never shown as 0.
 */
(function (global) {
  'use strict';

  var DB = 'https://gilwajqvcbtzfzrcweug.supabase.co';
  var KEY = 'sb_publishable_D4ltzYkfPvhnG8kfQii80g_dr2BZV7A'; // public browser key: only published trainings, no names
  var COUNTS = [['record_registered', 'registered'], ['record_attended', 'attended'], ['record_certificates', 'certificates']];

  function isSeminar(p) { return /seminar|workshop|webinar/i.test((p.category || '') + ' ' + (p.title || '')); }

  /** The last day, YYYY-MM-DD. A seminar without an end date ends on its own day; a course without one stays open. */
  function lastDay(p) {
    return String(p.end_date || (isSeminar(p) && p.course_mode !== 'recorded' ? p.start_date : '') || '').slice(0, 10);
  }
  function isOver(p, now) {
    var day = lastDay(p);
    return Boolean(day) && Date.parse(day + 'T23:59:59+06:00') < (now === undefined ? Date.now() : now);
  }

  function read(row, note) {
    if (!row) return null;
    var counts = COUNTS.filter(function (c) { return Number.isInteger(row[c[0]]) && row[c[0]] >= 0; }).map(function (c) { return [c[1], row[c[0]]]; });
    return counts.length || note ? { counts: counts, note: note || '' } : null;
  }
  /** { counts: [['attended', 85], …], note } or null. */
  function recordOf(program, events, bn) {
    var form = program && program.external_form_url;
    var e = form && (events || []).filter(function (x) { return x && x.registration_url === form; })[0];
    return read(e, e && ((bn ? e.record_note_bn : e.record_note_en) || e.record_note_bn || e.record_note_en)) || read(program, program && program.record_note);
  }

  /** The PraniMedix trainings, asked for only when a program with a form is over. [] when they cannot be read. */
  var asked = null;
  function events(programs) {
    if (!(programs || []).some(function (p) { return p.external_form_url && isOver(p); })) return Promise.resolve([]);
    asked = asked || fetch(DB + '/rest/v1/rpc/list_training_events', { headers: { apikey: KEY }, signal: AbortSignal.timeout ? AbortSignal.timeout(12000) : undefined })
      .then(function (r) { return r.ok ? r.json() : []; })
      .then(function (rows) { return Array.isArray(rows) ? rows : []; })
      .catch(function () { return []; });
    return asked;
  }

  var LABEL = { registered: ['registered', 'নিবন্ধন'], attended: ['attended', 'উপস্থিত'], certificates: ['certificates', 'সার্টিফিকেট'] };
  /** The numbers as one line for a card, each in its own span so the page's language switch can translate it. */
  function line(record) {
    var box = document.createElement('p');
    box.className = 'zsa-record';
    record.counts.forEach(function (c) { var s = document.createElement('span'); s.textContent = c[1].toLocaleString('en-US') + ' ' + LABEL[c[0]][0]; box.append(s); });
    return box;
  }

  var api = { isOver: isOver, lastDay: lastDay, recordOf: recordOf, events: events, line: line, LABEL: LABEL };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.ZSARecord = api;
})(typeof window !== 'undefined' ? window : globalThis);
