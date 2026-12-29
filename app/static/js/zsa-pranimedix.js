/**
 * PraniMedix on the academy site: its published news (read live, nothing is copied) and the seminar in the hero.
 * Write a post once in the PraniMedix admin panel and it shows on both sites.
 */
(function (global) {
  'use strict';

  var SITE = 'https://pranimedix.app';
  var DB = 'https://gilwajqvcbtzfzrcweug.supabase.co';
  var KEY = 'sb_publishable_D4ltzYkfPvhnG8kfQii80g_dr2BZV7A'; // public browser key: the database only shows published posts

  /** https addresses only; an address inside pranimedix.app gets its language. */
  function safeLink(value, bn) {
    if (/^https:\/\//.test(value || '')) return value;
    if (/^\/([^/\\]|$)/.test(value || '')) return SITE + (bn ? '' : '/en') + value;
    return '';
  }

  /** The seminar and course posts point back to this site, so they are left out here. */
  function readPosts(rows) {
    return (Array.isArray(rows) ? rows : []).filter(function (r) {
      return r && r.title_bn && /^\d{4}-\d{2}-\d{2}$/.test(r.event_date || '') && !/^\/learn\//.test(r.link_url || '') &&
        !/^https:\/\/([^/]+\.)?zunsynthesisacademy\.me(\/|$)/.test(r.link_url || '');
    });
  }

  function view(r, bn) {
    var pick = function (k) { return (bn || !r[k + '_en'] ? r[k + '_bn'] : r[k + '_en']) || ''; };
    var opts = { month: 'long', year: 'numeric', timeZone: 'UTC' };
    if (!r.month_only) opts.day = 'numeric';
    return {
      title: pick('title'), label: pick('label'),
      text: pick('body').split('\n').map(function (x) { return x.trim(); }).filter(Boolean)[0] || '',
      day: new Intl.DateTimeFormat(bn ? 'bn-BD' : 'en-GB', opts).format(new Date(r.event_date + 'T00:00:00Z')),
      link: safeLink(r.link_url, bn) || SITE + (bn ? '' : '/en') + (r.section === 'update' ? '/updates/' : '/activities/'),
    };
  }

  /** The next program that is still open and has a picture. */
  function nextProgram(rows, now) {
    var ends = function (p) { var d = p.end_date || p.start_date; return d ? Date.parse(d + 'T23:59:59+06:00') : Infinity; };
    return (Array.isArray(rows) ? rows : []).filter(function (p) {
      return p.cover_image_url && /^(https:\/\/|\/(?!\/))/.test(p.cover_image_url) && /^(https:\/\/|\/(?!\/))/.test(p.cta_url || '') && ends(p) >= now;
    }).sort(function (a, b) { return (Date.parse(a.start_date) || Infinity) - (Date.parse(b.start_date) || Infinity); })[0] || null;
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { safeLink: safeLink, readPosts: readPosts, view: view, nextProgram: nextProgram };
  if (typeof document === 'undefined') return;

  function isBn() {
    if (global.ZSA && global.ZSA.i18n) return global.ZSA.i18n.getLang() === 'bn';
    return document.documentElement.lang === 'bn';
  }
  function make(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; return n; }
  function get(url, key) {
    return fetch(url, { headers: { apikey: key }, signal: AbortSignal.timeout ? AbortSignal.timeout(12000) : undefined })
      .then(function (r) { return r.ok ? r.json() : Promise.reject(new Error(String(r.status))); });
  }

  var posts = [], program = null;

  function drawPosts() {
    var bn = isBn();
    document.querySelectorAll('[data-pranimedix-posts]').forEach(function (box) {
      if (!posts.length) return;
      box.replaceChildren.apply(box, posts.slice(0, Number(box.dataset.pranimedixPosts) || 3).map(function (r) {
        var p = view(r, bn), li = make('li', 'pm-post'), a = make('a', 'pm-post-link');
        a.href = p.link; a.target = '_blank'; a.rel = 'noopener';
        a.append(make('span', 'pm-post-meta', [p.label, p.day].filter(Boolean).join(' · ')), make('strong', 'pm-post-title', p.title));
        if (p.text) a.append(make('span', 'pm-post-text', p.text));
        li.append(a);
        return li;
      }));
      var wrap = box.closest('[data-pranimedix-wrap]');
      if (wrap) wrap.hidden = false;
    });
  }

  function drawShots() {
    var bn = isBn();
    document.querySelectorAll('img[data-src-bn]').forEach(function (img) {
      if (!img.dataset.srcEn) img.dataset.srcEn = img.getAttribute('src');
      var next = bn ? img.dataset.srcBn : img.dataset.srcEn;
      if (img.getAttribute('src') !== next) img.src = next;
    });
  }

  function drawProgram() {
    var box = document.getElementById('heroSpotlight');
    if (!box) return;
    box.hidden = !program;
    var grid = document.getElementById('heroGrid');
    if (grid) grid.classList.toggle('hero-single', !program);
    if (!program) return;
    var bn = isBn();
    box.href = program.cta_url;
    var img = box.querySelector('img');
    if (img.getAttribute('src') !== program.cover_image_url) img.src = program.cover_image_url;
    img.alt = program.title;
    var t = global.ZSA && global.ZSA.i18n ? global.ZSA.i18n.t : function (en) { return en; };
    box.querySelector('[data-spot="title"]').textContent = t(program.title);
    box.querySelector('[data-spot="kind"]').textContent = t(program.category || '');
    box.querySelector('[data-spot="when"]').textContent = program.start_date
      ? new Intl.DateTimeFormat(bn ? 'bn-BD' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(program.start_date + 'T00:00:00Z'))
      : (bn ? 'তারিখ শিগগিরই জানানো হবে' : 'Date to be announced');
  }

  function start() {
    drawShots();
    if (document.querySelector('[data-pranimedix-posts]')) {
      get(DB + '/rest/v1/site_posts?select=section,event_date,month_only,title_bn,title_en,label_bn,label_en,body_bn,body_en,link_url&published=is.true&order=event_date.desc,created_at.desc&limit=40', KEY)
        .then(function (rows) { posts = readPosts(rows); drawPosts(); })
        .catch(function () { /* the section stays hidden, or keeps the link written in the page */ });
    }
    var cfg = global.ZSA_SUPABASE_CONFIG;
    if (document.getElementById('heroSpotlight') && cfg) {
      get(cfg.url.replace(/\/+$/, '') + '/rest/v1/programs?is_active=eq.true&cover_image_url=not.is.null&select=title,category,cover_image_url,cta_url,start_date,end_date', cfg.publishableKey)
        .then(function (rows) { program = nextProgram(rows, Date.now()); drawProgram(); })
        .catch(function () { /* the seminar written in the page stays */ });
    }
    global.addEventListener('zsa-lang-change', function () { drawShots(); drawPosts(); if (program) drawProgram(); });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})(typeof window !== 'undefined' ? window : globalThis);
