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
  function draw(form) {
    var state = signupState(form, data.closes, data.ends, Date.now());
    document.querySelectorAll('[data-signup]').forEach(function (box) {
      var node = document.createElement(state === 'open' ? 'a' : 'p');
      if (state === 'open') { node.className = 'btn-main'; node.href = form; node.target = '_blank'; node.rel = 'noopener'; } else node.className = 'sem-state';
      ['en', 'bn'].forEach(function (lang, i) { var s = document.createElement('span'); s.dataset.l = lang; s.textContent = TEXT[state][i]; node.append(s); });
      box.replaceChildren(node);
    });
  }
  var written = formLink(data.form), cfg = global.ZSA_SUPABASE_CONFIG;
  draw(written);
  if (!cfg || !cfg.url) return;
  fetch(cfg.url.replace(/\/+$/, '') + '/rest/v1/programs?select=external_form_url&is_active=eq.true&slug=eq.' + encodeURIComponent(data.slug), { headers: { apikey: cfg.publishableKey } })
    .then(function (r) { return r.ok ? r.json() : []; })
    .then(function (rows) { draw(formLink(rows[0] && rows[0].external_form_url) || written); })
    .catch(function () { /* the address written in the page stays */ });
})(typeof window !== 'undefined' ? window : globalThis);
