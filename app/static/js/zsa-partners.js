/**
 * Partners and collaborations, edited in Admin > Partners (public.partners):
 * the cards on the home page, /partners/<slug>, and the dates and joint work on the PraniMedix page.
 * Before supabase/partners_collaboration_upgrade.sql has run, only names, logos and short texts are shown.
 */
(function (global) {
  'use strict';

  var BASIC = 'name,partner_type,logo_url,website_url,description';
  var FULL = BASIC + ',slug,name_bn,description_bn,details,details_bn,started_on,ended_on,activities';

  /** https addresses and pages of this site only. */
  function safeUrl(value) { return /^(https:\/\/[^\s]+|\/(?![/\\])[^\s]*)$/.test(value || '') ? value : ''; }
  function pick(row, key, bn) { return String((bn && row[key + '_bn']) || row[key] || row[key + '_bn'] || '').trim(); }
  function isPranimedix(row) { return row.slug === 'pranimedix' || (!row.slug && /^(prani|poultry)medix$/i.test(String(row.name || '').trim())); }

  function showDate(value, bn, withDay) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return '';
    var day = new Date(value + 'T00:00:00Z');
    if (isNaN(day)) return '';
    var opts = { month: 'long', year: 'numeric', timeZone: 'UTC' };
    if (withDay) opts.day = 'numeric';
    return new Intl.DateTimeFormat(bn ? 'bn-BD' : 'en-GB', opts).format(day);
  }

  /** "Since 10 March 2026" while it goes on, "March 2026 to June 2026", or nothing when no start date is set. */
  function period(row, bn) {
    var from = showDate(row.started_on, bn), to = showDate(row.ended_on, bn);
    if (from && to) return from === to ? from : from + (bn ? ' থেকে ' : ' to ') + to;
    if (from) return bn ? showDate(row.started_on, bn, true) + ' থেকে চলছে' : 'Since ' + showDate(row.started_on, bn, true);
    return to ? (bn ? to + ' পর্যন্ত' : 'Until ' + to) : '';
  }

  /** Joint work, newest first; work without a date yet (planned) comes first. */
  function works(row, bn) {
    return (Array.isArray(row.activities) ? row.activities : []).filter(function (a) { return a && typeof a === 'object' && pick(a, 'title', bn); })
      .slice().sort(function (a, b) { return String(b.date || '9999').localeCompare(String(a.date || '9999')); })
      .map(function (a) { return { title: pick(a, 'title', bn), body: pick(a, 'body', bn), day: showDate(a.date, bn, true), link: safeUrl(a.link) }; });
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { safeUrl: safeUrl, isPranimedix: isPranimedix, period: period, works: works };
  if (typeof document === 'undefined') return;

  function isBn() {
    if (global.ZSA && global.ZSA.i18n) return global.ZSA.i18n.getLang() === 'bn';
    return document.documentElement.lang === 'bn';
  }
  function make(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; return n; }
  function link(href, cls, text) {
    var a = make('a', cls, text);
    a.href = href;
    if (/^https:/.test(href)) { a.target = '_blank'; a.rel = 'noopener noreferrer'; }
    return a;
  }
  function logo(row, size) {
    var src = safeUrl(row.logo_url);
    if (!src) return make('span', 'pt-logo pt-letters', String(row.name || '?').trim().slice(0, 1).toUpperCase());
    var img = make('img', 'pt-logo');
    img.src = src; img.alt = ''; img.width = size; img.height = size; img.loading = 'lazy';
    img.addEventListener('error', function () { img.replaceWith(logo({ name: row.name }, size)); }, { once: true });
    return img;
  }

  function load() {
    var cfg = global.ZSA_SUPABASE_CONFIG;
    if (!cfg || !cfg.url || !cfg.publishableKey) return Promise.reject(new Error('no config'));
    function get(columns) {
      return fetch(cfg.url.replace(/\/+$/, '') + '/rest/v1/partners?is_active=eq.true&select=' + columns + '&order=display_order.asc,created_at.desc',
        { headers: { apikey: cfg.publishableKey }, signal: AbortSignal.timeout ? AbortSignal.timeout(12000) : undefined });
    }
    return get(FULL).then(function (r) { return r.status === 400 ? get(BASIC) : r; })
      .then(function (r) { return r.ok ? r.json() : Promise.reject(new Error(String(r.status))); })
      .then(function (rows) { return Array.isArray(rows) ? rows : []; });
  }

  // ---- Home page ----------------------------------------------------------
  var SHOWN = 2, showAll = false; // next to the large PraniMedix card
  function drawMore(others, bn) {
    var more = document.getElementById('partnersMore'), grid = document.getElementById('partnersGrid');
    if (!more) return;
    more.hidden = others.length <= SHOWN;
    more.setAttribute('aria-expanded', String(showAll));
    var left = others.length - SHOWN;
    more.textContent = showAll ? (bn ? 'কম দেখুন' : 'Show fewer')
      : (bn ? 'আরও ' + new Intl.NumberFormat('bn-BD').format(left) + 'টি পার্টনার দেখুন' : 'Show ' + left + ' more ' + (left === 1 ? 'partner' : 'partners'));
    Array.prototype.forEach.call(grid.children, function (card, i) { card.hidden = !showAll && i >= SHOWN; });
    more.onclick = function () {
      showAll = !showAll;
      drawMore(others, bn);
      var next = showAll && grid.children[SHOWN] && grid.children[SHOWN].querySelector('a');
      if (next) next.focus({ preventScroll: true });
    };
  }

  function drawCards(rows) {
    var grid = document.getElementById('partnersGrid');
    if (!grid) return;
    var bn = isBn(), own = rows.find(isPranimedix), others = rows.filter(function (r) { return !isPranimedix(r); });
    // The large PraniMedix card: its short text and dates follow the admin panel.
    var lead = document.querySelector('[data-pm-lead]'), when = document.querySelector('[data-pm-period]');
    if (own && own.slug) {
      if (lead && pick(own, 'description', bn)) { lead.setAttribute('data-no-i18n', ''); lead.textContent = pick(own, 'description', bn); }
      if (when) { when.textContent = period(own, bn); when.hidden = !when.textContent; }
    }
    if (!others.length) return;
    grid.setAttribute('data-no-i18n', '');
    grid.replaceChildren.apply(grid, others.map(function (row) {
      var card = make('article', 'pt-card'), text = make('div', 'pt-text'), title = make('h3', 'pt-name font-heading'), name = pick(row, 'name', bn);
      var page = row.slug ? '/partners/' + encodeURIComponent(row.slug) : '', site = safeUrl(row.website_url), brief = pick(row, 'description', bn);
      title.append(page ? link(page, '', name) : document.createTextNode(name));
      text.append(title);
      var meta = [row.partner_type, period(row, bn)].filter(Boolean).join(' · ');
      if (meta) text.append(make('p', 'pt-meta', meta));
      if (brief) text.append(make('p', 'pt-brief', brief));
      var links = make('p', 'pt-links');
      if (page) links.append(link(page, 'pt-about', bn ? 'আমাদের সহযোগিতা সম্পর্কে জানুন' : 'About our collaboration'));
      if (site) links.append(link(site, 'pt-site', bn ? 'ওয়েবসাইট' : 'Website'));
      if (links.childNodes.length) text.append(links);
      card.append(logo(row, 64), text);
      return card;
    }));
    drawMore(others, bn);
  }

  // ---- Detail pages -------------------------------------------------------
  function drawWorks(row, bn) {
    var box = document.querySelector('[data-partner-works]');
    if (!box) return;
    var list = works(row, bn);
    if (!list.length) return;
    var open = Array.prototype.map.call(box.querySelectorAll('details'), function (d) { return d.open; });
    box.replaceChildren.apply(box, list.map(function (w, i) {
      var li = make('li'), d = make('details', 'work'), s = make('summary');
      s.append(make('span', 'work-day', w.day || (bn ? 'তারিখ জানানো হবে' : 'Date to be announced')), make('strong', '', w.title));
      d.append(s);
      var body = make('div', 'work-body');
      (w.body || (bn ? 'বিস্তারিত শিগগিরই যোগ হবে।' : 'Details will be added soon.')).split('\n').filter(function (x) { return x.trim(); }).forEach(function (x) { body.append(make('p', '', x.trim())); });
      if (w.link) body.append(link(w.link, 'work-link', bn ? 'আরও দেখুন' : 'See more'));
      d.append(body);
      d.open = Boolean(open[i]);
      li.append(d);
      return li;
    }));
    var wrap = box.closest('[data-partner-works-wrap]');
    if (wrap) wrap.hidden = false;
  }

  function drawPage(row) {
    var bn = isBn(), when = document.querySelector('[data-partner-period]');
    if (when) { when.textContent = period(row, bn); when.hidden = !when.textContent; }
    drawWorks(row, bn);
    var root = document.querySelector('[data-partner-page]');
    if (!root) return; // PraniMedix has its own written page
    var name = pick(row, 'name', bn), site = safeUrl(row.website_url), details = pick(row, 'details', bn);
    document.title = name + ' | ' + (bn ? 'Zun Synthesis Academy-র সহযোগী' : 'Collaboration with Zun Synthesis Academy');
    root.querySelector('[data-p="name"]').textContent = name;
    root.querySelector('[data-p="brief"]').textContent = pick(row, 'description', bn);
    root.querySelector('[data-p="type"]').textContent = row.partner_type || '';
    root.querySelector('[data-p="logo"]').replaceChildren(logo(row, 56));
    var a = root.querySelector('[data-p="site"]');
    a.hidden = !site;
    if (site) a.href = site;
    var about = root.querySelector('[data-p="details"]');
    about.replaceChildren.apply(about, details.split('\n').filter(function (x) { return x.trim(); }).map(function (x) { return make('p', '', x.trim()); }));
    about.closest('section').hidden = !details;
    root.querySelector('[data-p="loading"]').hidden = true;
    root.querySelector('[data-p="content"]').hidden = false;
  }

  function start() {
    var home = document.getElementById('partnersGrid'), page = document.querySelector('[data-partner-slug], [data-partner-page]');
    if (!home && !page) return;
    var draw = null;
    load().then(function (rows) {
      if (home) draw = function () { drawCards(rows); };
      else {
        var slug = page.dataset.partnerSlug || decodeURIComponent(location.pathname.split('/').filter(Boolean).pop() || '');
        var row = rows.find(function (r) { return r.slug === slug; });
        if (!row) return Promise.reject(new Error('not found'));
        draw = function () { drawPage(row); };
      }
      draw();
      return null;
    }).catch(function (err) {
      var root = document.querySelector('[data-partner-page]');
      if (!root) return; // the text written in the page stays
      root.querySelector('[data-p="loading"]').hidden = true;
      root.querySelector(err.message === 'not found' ? '[data-p="missing"]' : '[data-p="failed"]').hidden = false;
    });
    global.addEventListener('zsa-lang-change', function () { if (draw) draw(); });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})(typeof window !== 'undefined' ? window : globalThis);
