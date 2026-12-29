/**
 * The register button of a seminar page. Registration is a Google Form: its address is the program's
 * "External form" in Admin > Programs, or data-form on this script. After the last day the button gives way
 * to a line of text, and the page stays as a record of the seminar.
 */
(function (global) {
  'use strict';

  /** A Google Form, or nothing. */
  function formLink(href) {
    try {
      var url = new URL(href || '');
      if (url.protocol === 'https:' && (url.hostname === 'forms.gle' || (url.hostname === 'docs.google.com' && url.pathname.indexOf('/forms/') === 0))) return url.href;
    } catch (_) { /* not an address */ }
    return '';
  }
  function signupState(form, closes, ends, now) {
    if (now > Date.parse(ends)) return 'over';
    if (now > Date.parse(closes)) return 'closed';
    return form ? 'open' : 'soon';
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { formLink: formLink, signupState: signupState };
  if (typeof document === 'undefined') return;

  var TEXT = {
    open: ["Register now (FREE)", "ফ্রি রেজিস্ট্রেশন করুন"],
    soon: ["Registration link coming soon", "রেজিস্ট্রেশন লিংক শিগগিরই আসছে"],
    closed: ["Registration has closed", "রেজিস্ট্রেশন শেষ"],
    over: ["This seminar has ended", "সেমিনারটি শেষ হয়েছে"]
  };
  var data = document.currentScript.dataset;
  function recordBox(row, events) {
    var pair = [false, true].map(function (bn) { return global.ZSARecord.recordOf(row, events, bn); });
    if (!pair[0]) return null;
    var box = document.createElement('div'); box.className = 'sem-record';
    var both = function (tag, texts) { var n = document.createElement(tag); ['en', 'bn'].forEach(function (lang, i) { var s = document.createElement('span'); s.dataset.l = lang; s.textContent = texts[i]; n.append(s); }); return n; };
    if (pair[0].counts.length) {
      var list = document.createElement('ul');
      pair[0].counts.forEach(function (c) { var li = document.createElement('li'); li.append(both('strong', [c[1].toLocaleString('en-US'), c[1].toLocaleString('bn-BD')]), both('span', global.ZSARecord.LABEL[c[0]])); list.append(li); });
      box.append(list);
    }
    if (pair[0].note) box.append(both('p', [pair[0].note, pair[1].note]));
    return box;
  }
  function draw(form, row, events) {
    var state = signupState(form, data.closes, data.ends, Date.now());
    document.querySelectorAll('[data-signup]').forEach(function (box) {
      var node = document.createElement(state === 'open' ? 'a' : 'p');
      if (state === 'open') { node.className = 'btn-main'; node.href = form; node.target = '_blank'; node.rel = 'noopener'; } else node.className = 'sem-state';
      ['en', 'bn'].forEach(function (lang, i) { var s = document.createElement('span'); s.dataset.l = lang; s.textContent = TEXT[state][i]; node.append(s); });
      box.replaceChildren(node);
      var record = state === 'over' && global.ZSARecord ? recordBox(row, events) : null;
      if (record) box.append(record);
    });
  }
  var written = formLink(data.form), cfg = global.ZSA_SUPABASE_CONFIG;
  draw(written);
  if (!cfg || !cfg.url) return;
  fetch(cfg.url.replace(/\/+$/, '') + '/rest/v1/programs?select=*&is_active=eq.true&slug=eq.' + encodeURIComponent(data.slug), { headers: { apikey: cfg.publishableKey } })
    .then(function (r) { return r.ok ? r.json() : []; })
    .then(function (rows) {
      var row = Object.assign({ end_date: data.ends.slice(0, 10) }, rows[0]), form = formLink(row.external_form_url) || written;
      row.external_form_url = form;
      draw(form, row, []);
      if (signupState(form, data.closes, data.ends, Date.now()) !== 'over') return;
      return global.ZSARecord.events([Object.assign({}, row, { end_date: '2000-01-01' })]).then(function (events) { draw(form, row, events); });
    })
    .catch(function () { /* the address written in the page stays */ });
})(typeof window !== 'undefined' ? window : globalThis);
