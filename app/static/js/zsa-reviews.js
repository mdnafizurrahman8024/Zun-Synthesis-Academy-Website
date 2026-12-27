(function (global) {
  'use strict';

  var selectedRating = 0; // 0: no rating given
  var BAD = 'text-sm rounded-xl px-3.5 py-2.5 mb-4 bg-red-50 dark:bg-red-500/10 text-red-600 dark:text-red-300 border border-red-200 dark:border-red-500/20';
  var GOOD = 'text-sm rounded-xl px-3.5 py-2.5 mb-4 bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/20';

  var FIELD = 'w-full rounded-xl px-3.5 py-2.5 text-sm bg-slate-50 dark:bg-dark-900/60 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white';
  var LABEL = 'block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1';
  // What save_course_review() refuses: supabase/reviews_courses_photos_upgrade.sql
  var ERRORS = {
    review_too_many: 'No more reviews or changes can be sent today. Please come back tomorrow.',
    review_photo_full: 'No more pictures can be taken today. Send your review without one, or try tomorrow.',
    review_place: 'Choose your district and upazila from the list.',
    review_course: 'This course is no longer open for new reviews.',
    review_sign_in: 'Please sign in again to send your review.',
  };
  var mine = []; // this student's own reviews
  var owner = ''; // whose they are
  var shown = {}; // review id: the row on its card
  var current = null; // the one in the form
  var photo = null; // null keeps the picture, '' takes it away, anything else is new
  var places = [];

  function $(id) {
    return document.getElementById(id);
  }

  function esc(val) {
    return String(val == null ? '' : val)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function say(en) {
    return global.ZSA && global.ZSA.i18n ? global.ZSA.i18n.t(en) : en;
  }

  function database(path) {
    var cfg = global.ZSA_SUPABASE_CONFIG;
    return fetch(cfg.url.replace(/\/+$/, '') + '/rest/v1/' + path, { headers: { apikey: cfg.publishableKey } }).then(function (resp) {
      if (!resp.ok) throw new Error('fetch failed');
      return resp.json();
    });
  }

  // ---- Places: [English, Bangla, [[English, Bangla]]], loaded only when a card or the form needs them ----
  var OUTSIDE = ['Outside', 'বাংলাদেশের বাইরে', []];
  var placesReady = null;
  function loadPlaces() {
    placesReady = placesReady || new Promise(function (done) {
      var tag = document.createElement('script');
      tag.src = '/js/zsa-places.js';
      tag.onload = function () { places = global.ZSA_PLACES || []; done(); };
      tag.onerror = function () { placesReady = null; done(); };
      document.head.appendChild(tag);
    });
    return placesReady;
  }
  function inBangla() {
    return Boolean(global.ZSA && global.ZSA.i18n && global.ZSA.i18n.getLang() === 'bn');
  }
  function placeLabel(x, bangla) {
    return bangla ? x[1] : x[0] === 'Outside' ? 'Outside Bangladesh' : x[0];
  }
  function pick(list, text) {
    function plain(s) { return String(s || '').normalize('NFC').trim().toLowerCase(); }
    var want = plain(text);
    return want && list.find(function (x) { return plain(x[0]) === want || plain(x[1]) === want || plain(placeLabel(x, false)) === want; });
  }
  function district(text) {
    return pick(places.concat([OUTSIDE]), text);
  }
  function placeText(r, bangla) {
    var d = district(r.district);
    if (!d) return '';
    var u = pick(d[2], r.upazila);
    return (u ? placeLabel(u, bangla) + ', ' : '') + placeLabel(d, bangla);
  }
  // PraniMedix's reviews.js has the same picker() and placeRows().
  /** A box to type in, with a button that opens the whole list. items(): rows of [name, the same name in the other language, old spelling]. */
  function picker(input, items, words) {
    const wrap = document.createElement('div'), open = document.createElement('button'), list = document.createElement('ul')
    const plain = (s) => String(s || '').normalize('NFC').toLowerCase().replace(/[\s.'’()-]/g, '')
    let rows = [], shown = [], at = -1, silent = false
    wrap.className = 'picker'; input.before(wrap); wrap.append(input, open, list)
    open.type = 'button'; open.tabIndex = -1; open.setAttribute('aria-label', words.open)
    open.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>'
    list.id = `${input.id}-list`; list.hidden = true; list.setAttribute('role', 'listbox'); list.setAttribute('aria-label', words.name); list.setAttribute('data-no-i18n', '')
    for (const [k, v] of Object.entries({ role: 'combobox', 'aria-autocomplete': 'list', 'aria-expanded': 'false', 'aria-controls': list.id, autocomplete: 'off' })) input.setAttribute(k, v)
    const exact = () => rows.find((r) => r.some((x) => x && plain(x) === plain(input.value)))
    const matches = () => {
      const want = plain(input.value), start = rows.filter((r) => r.some((x) => plain(x).startsWith(want)))
      return [...start, ...rows.filter((r) => !start.includes(r) && r.some((x) => plain(x).includes(want)))]
    }
    function mark(i) {
      at = i
      ;[...list.children].forEach((li, n) => li.classList.toggle('on', n === i))
      const li = list.children[i]
      if (!li) return input.removeAttribute('aria-activedescendant')
      input.setAttribute('aria-activedescendant', li.id)
      if (li.offsetTop < list.scrollTop) list.scrollTop = li.offsetTop
      else if (li.offsetTop + li.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = li.offsetTop + li.offsetHeight - list.clientHeight
    }
    function close() { list.hidden = true; input.setAttribute('aria-expanded', 'false'); mark(-1) }
    async function show(all) {
      rows = await items()
      if (input.disabled) return
      const now = exact()
      shown = all || now || !plain(input.value) ? rows : matches()
      list.replaceChildren(...shown.map((r, i) => {
        const li = document.createElement('li'), other = document.createElement('small')
        li.id = `${list.id}-${i}`; li.setAttribute('role', 'option'); li.setAttribute('aria-selected', String(r === now)); other.textContent = r[1]
        li.append(r[0], other); li.onclick = () => choose(r)
        return li
      }))
      if (!shown.length) { const li = document.createElement('li'); li.className = 'none'; li.textContent = words.none; list.append(li) }
      const fresh = list.hidden
      list.hidden = false; input.setAttribute('aria-expanded', 'true'); list.scrollTop = 0
      mark(now ? shown.indexOf(now) : plain(input.value) && shown.length ? 0 : -1)
      if (fresh) (matchMedia('(pointer: coarse)').matches ? wrap : list).scrollIntoView({ block: matchMedia('(pointer: coarse)').matches ? 'start' : 'nearest' }) // the phone's keyboard covers the lower half
    }
    function choose(r) {
      const changed = input.value !== r[0]
      input.value = r[0]; close()
      if (changed) { silent = true; input.dispatchEvent(new Event('input', { bubbles: true })); silent = false }
    }
    /** Leaving the box: a name typed in the other language, or the only one that fits, becomes the choice. */
    function leave() {
      close()
      if (!plain(input.value) || !rows.length) return
      const fits = matches(), r = exact() || (fits.length === 1 && fits[0])
      if (r) choose(r)
    }
    input.addEventListener('focus', () => show())
    input.addEventListener('click', () => { if (list.hidden) show() })
    input.addEventListener('input', () => { if (!silent) show() })
    input.addEventListener('blur', leave)
    input.addEventListener('keydown', (e) => {
      const down = e.key === 'ArrowDown'
      if (down || e.key === 'ArrowUp') { e.preventDefault(); if (list.hidden) show(); else if (shown.length) mark(at < 0 ? (down ? 0 : shown.length - 1) : (at + (down ? 1 : -1) + shown.length) % shown.length) }
      else if (e.key === 'Enter' && !list.hidden) { e.preventDefault(); if (shown[at]) choose(shown[at]) }
      else if (e.key === 'Escape' && !list.hidden) { e.preventDefault(); e.stopPropagation(); close() }
    })
    list.addEventListener('mousedown', (e) => e.preventDefault()) // the box keeps the focus while the list is used
    open.addEventListener('mousedown', (e) => e.preventDefault())
    open.onclick = () => { if (list.hidden) show(true); else close() }
    document.addEventListener('pointerdown', (e) => { if (!list.hidden && !wrap.contains(e.target)) leave() })
  }
  const OLD = { Barishal: 'Barisal', Bogura: 'Bogra', Chattogram: 'Chittagong', Cumilla: 'Comilla', Jashore: 'Jessore' }
  /** Names in the reader's alphabet; the city corporation comes first and "outside Bangladesh" last. */
  function placeRows(list, name, lang) {
    const rank = (x) => (x[0] === 'City Corporation' ? 0 : x[0] === 'Outside' ? 2 : 1)
    return [...list].sort((a, b) => rank(a) - rank(b) || name(a).localeCompare(name(b), lang)).map((x) => [name(x), x[1] === name(x) ? x[0].replace(/^Outside$/, 'Outside Bangladesh') : x[1], OLD[x[0]] || ''])
  }
  function choices(list) {
    return placeRows(list, function (x) { return placeLabel(x, inBangla()); }, inBangla() ? 'bn' : 'en');
  }
  function showUpazilas() {
    var d = district($('zsaReviewDistrict').value);
    var box = $('zsaReviewUpazila');
    box.disabled = box.nextElementSibling.disabled = !d || !d[2].length;
    $('zsaReviewArea').classList.toggle('hidden', Boolean(d) && d[0] === 'Outside'); // no upazila outside Bangladesh
    if (box.disabled) box.value = '';
    box.placeholder = say(box.disabled ? 'District first' : 'Type or choose');
  }

  // ---- Pictures ----
  // A small copy, redrawn so that the place and camera details inside the photo are gone.
  async function shrink(file) {
    var img = await createImageBitmap(file);
    for (var side = 1000; side >= 400; side -= 200) {
      var k = Math.min(1, side / Math.max(img.width, img.height));
      var c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.width * k));
      c.height = Math.max(1, Math.round(img.height * k));
      var g = c.getContext('2d');
      g.fillStyle = '#fff';
      g.fillRect(0, 0, c.width, c.height);
      g.drawImage(img, 0, 0, c.width, c.height);
      var data = c.toDataURL('image/webp', 0.78);
      if (data.indexOf('data:image/webp') !== 0) data = c.toDataURL('image/jpeg', 0.78);
      if (data.length <= 270000) return data;
    }
    throw new Error('too big');
  }
  function enlarge(src) {
    var box = document.createElement('dialog');
    box.className = 'review-big';
    var shut = document.createElement('button');
    shut.type = 'button';
    shut.setAttribute('aria-label', say('Close the picture'));
    shut.innerHTML = '<i class="fas fa-times" aria-hidden="true"></i>';
    var img = document.createElement('img');
    img.src = src;
    img.alt = '';
    box.append(img, shut);
    box.addEventListener('click', function (e) { if (e.target !== img) box.close(); });
    box.addEventListener('close', function () { box.remove(); });
    document.body.appendChild(box);
    box.showModal();
  }
  // The cards get their pictures when the section comes near the screen.
  function loadPictures(grid) {
    var moving = $('reviewsStrip').classList.contains('is-moving');
    var seen = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (!e.isIntersecting) return;
        seen.unobserve(e.target);
        (e.target.dataset.photo ? [e.target] : e.target.querySelectorAll('[data-photo]')).forEach(fetchInto);
      });
    }, { rootMargin: '300px' });
    if (moving) seen.observe($('reviews')); // the moving cards get their pictures together
    else grid.querySelectorAll('[data-photo]').forEach(function (b) { seen.observe(b); });
  }
  var pictures = {}; // review id: its picture, asked for once
  function fetchInto(b) {
    var id = b.dataset.photo;
    pictures[id] = pictures[id] || database('course_review_photos?select=data&review_id=eq.' + encodeURIComponent(id));
    pictures[id].then(function (rows) {
      if (!rows[0]) throw new Error('no picture');
      b.firstElementChild.src = rows[0].data;
      b.onclick = function () { enlarge(rows[0].data); };
    }).catch(function () {
      delete pictures[id];
      b.insertAdjacentHTML('afterend', face(shown[id]));
      b.remove();
    });
  }

  function renderStars(rating) {
    var out = '';
    var n = Math.max(0, Math.min(5, Math.round(Number(rating) || 0)));
    for (var i = 1; i <= 5; i++) {
      out += '<i class="fas fa-star ' + (i <= n ? 'text-amber-400' : 'text-slate-300 dark:text-slate-600') + '" aria-hidden="true"></i>';
    }
    return out;
  }

  function updateModalStars(val) {
    selectedRating = val;
    document.querySelectorAll('[data-review-star]').forEach(function (btn) {
      var star = Number(btn.dataset.reviewStar);
      btn.setAttribute('aria-pressed', String(star === val));
      btn.className = star <= val
        ? 'w-11 h-11 text-2xl text-amber-500 dark:text-amber-400'
        : 'w-11 h-11 text-2xl text-slate-300 dark:text-slate-600 hover:text-amber-500';
    });
    var label = $('zsaReviewRatingLabel');
    if (label) label.textContent = val ? val + ' / 5' : 'No rating';
  }

  function ensureModal() {
    if ($('zsaReviewSubmitModal')) return $('zsaReviewSubmitModal');
    var modal = document.createElement('div');
    modal.id = 'zsaReviewSubmitModal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.className = 'fixed inset-0 z-[145] hidden items-center justify-center bg-black/65 backdrop-blur-sm p-4 overflow-y-auto';
    modal.innerHTML =
      '<div class="relative w-full max-w-lg my-auto rounded-3xl border border-slate-200 dark:border-white/10 bg-white/95 dark:bg-slate-900/95 backdrop-blur-xl p-6 sm:p-8 shadow-2xl">' +
      '<button id="zsaReviewCloseBtn" type="button" aria-label="Close review modal" class="absolute top-4 right-4 w-9 h-9 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-200 hover:text-red-500"><i class="fas fa-times"></i></button>' +
      '<h3 class="text-xl sm:text-2xl font-heading font-bold text-slate-900 dark:text-white mb-1">Share Your Feedback</h3>' +
      '<p class="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mb-5">Give a rating, a comment, or both. Your name appears with it on the homepage.</p>' +
      '<div id="zsaReviewFormMsg" class="hidden text-sm rounded-xl px-3.5 py-2.5 mb-4" role="status"></div>' +
      '<form id="zsaReviewForm" class="space-y-4" novalidate>' +
      '<div><label for="zsaReviewCourse" class="' + LABEL + '">What is it about?</label>' +
      '<select id="zsaReviewCourse" class="' + FIELD + '"></select>' +
      '<p id="zsaReviewMine" class="hidden mt-2 text-xs font-semibold text-slate-600 dark:text-slate-300"></p></div>' +
      '<div>' +
      '<label class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Rating</label>' +
      '<div class="flex flex-wrap items-center -ml-2">' +
      [1, 2, 3, 4, 5].map(function (n) {
        return '<button type="button" data-review-star="' + n + '" aria-label="Rate ' + n + ' star"><i class="fas fa-star"></i></button>';
      }).join('') +
      '<span id="zsaReviewRatingLabel" class="ml-2 text-xs font-semibold text-slate-600 dark:text-slate-300">No rating</span>' +
      '</div></div>' +
      '<div><label for="zsaReviewAffiliation" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Role / Institution (optional)</label>' +
      '<input id="zsaReviewAffiliation" type="text" maxlength="160" placeholder="e.g. DVM Student, University of Rajshahi" class="w-full rounded-xl px-3.5 py-2.5 text-sm bg-slate-50 dark:bg-dark-900/60 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white"></div>' +
      '<div><label for="zsaReviewComment" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Your Feedback</label>' +
      '<textarea id="zsaReviewComment" rows="4" maxlength="1000" placeholder="What helped you, and what should we improve?" class="w-full rounded-xl px-3.5 py-2.5 text-sm bg-slate-50 dark:bg-dark-900/60 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white"></textarea></div>' +
      '<div class="grid sm:grid-cols-2 gap-4">' +
      '<div><label for="zsaReviewDistrict" class="' + LABEL + '">District</label>' +
      '<input id="zsaReviewDistrict" maxlength="60" autocomplete="off" placeholder="Type or choose" class="' + FIELD + '"></div>' +
      '<div id="zsaReviewArea"><label for="zsaReviewUpazila" class="' + LABEL + '">Upazila</label>' +
      '<input id="zsaReviewUpazila" maxlength="60" autocomplete="off" placeholder="District first" class="' + FIELD + ' disabled:opacity-60"></div></div>' +
      '<div><label for="zsaReviewPhoto" class="' + LABEL + '">Picture (optional)</label>' +
      '<input id="zsaReviewPhoto" type="file" accept="image/jpeg,image/png,image/webp" class="w-full text-sm text-slate-600 dark:text-slate-300 file:mr-3 file:min-h-11 file:px-4 file:rounded-xl file:border file:border-solid file:border-slate-300 dark:file:border-white/20 file:bg-transparent file:text-slate-700 dark:file:text-slate-200 file:font-semibold">' +
      '<img id="zsaReviewShot" alt="" class="hidden mt-3 max-h-48 rounded-xl">' +
      '<button id="zsaReviewDrop" type="button" class="hidden min-h-11 text-sm font-semibold underline text-slate-600 dark:text-slate-300">Remove picture</button></div>' +
      '<div class="flex flex-wrap gap-3"><button id="zsaReviewSubmitBtn" type="submit" class="flex-1 py-3 px-4 rounded-xl bg-gradient-to-r from-primary to-secondary text-white font-bold text-sm hover:opacity-95 disabled:opacity-60">Submit Feedback</button>' +
      '<button id="zsaReviewDelete" type="button" class="hidden py-3 px-5 rounded-xl border border-red-300 dark:border-red-500/40 text-red-600 dark:text-red-300 font-semibold text-sm">Delete review</button></div>' +
      '</form></div>';
    document.body.appendChild(modal);

    $('zsaReviewCloseBtn').addEventListener('click', closeModal);
    modal.addEventListener('click', function (e) { if (e.target === modal) closeModal(); });
    modal.querySelectorAll('[data-review-star]').forEach(function (btn) {
      btn.addEventListener('click', function () { var n = Number(btn.dataset.reviewStar); updateModalStars(n === selectedRating ? 0 : n); });
    });
    $('zsaReviewForm').addEventListener('submit', handleSubmit);
    $('zsaReviewCourse').addEventListener('change', function () { hideMessage(); fill(this.value); });
    var words = { open: say('Show the list'), none: say('No such name in the list') };
    picker($('zsaReviewDistrict'), async function () { await loadPlaces(); return places.length ? choices(places.concat([OUTSIDE])) : []; }, Object.assign({ name: say('District') }, words));
    picker($('zsaReviewUpazila'), async function () { var d = district($('zsaReviewDistrict').value); return choices(d ? d[2] : []); }, Object.assign({ name: say('Upazila') }, words));
    $('zsaReviewDistrict').addEventListener('input', function () { $('zsaReviewUpazila').value = ''; showUpazilas(); });
    $('zsaReviewPhoto').addEventListener('change', choosePhoto);
    $('zsaReviewDrop').addEventListener('click', function () { photo = current && current.photo ? '' : null; $('zsaReviewPhoto').value = ''; showShot(''); $('zsaReviewPhoto').focus(); });
    $('zsaReviewDelete').addEventListener('click', handleDelete);
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeModal(); });
    updateModalStars(0);
    return modal;
  }

  function closeModal() {
    var m = $('zsaReviewSubmitModal');
    if (m) {
      m.classList.add('hidden');
      m.classList.remove('flex');
    }
  }

  function message(text, good) {
    var msg = $('zsaReviewFormMsg');
    msg.textContent = text;
    msg.className = good ? GOOD : BAD;
    msg.scrollIntoView({ block: 'nearest' });
  }
  function hideMessage() {
    $('zsaReviewFormMsg').classList.add('hidden');
  }
  function showShot(src) {
    var img = $('zsaReviewShot');
    img.classList.toggle('hidden', !src);
    $('zsaReviewDrop').classList.toggle('hidden', !src);
    if (src) img.src = src; else img.removeAttribute('src');
  }
  async function choosePhoto() {
    var file = $('zsaReviewPhoto').files[0];
    if (!file) return;
    try {
      photo = await shrink(file);
      showShot(photo);
      hideMessage();
    } catch (_) {
      $('zsaReviewPhoto').value = '';
      message('This picture cannot be opened. Use a JPG, PNG or WebP.');
    }
  }

  // One account: one review of the academy as a whole, and one for each course.
  function fill(scope) {
    var before = current;
    current = mine.find(function (r) { return r.scope === scope; }) || null;
    var note = $('zsaReviewMine');
    note.classList.toggle('hidden', !current);
    $('zsaReviewDelete').classList.toggle('hidden', !current);
    $('zsaReviewSubmitBtn').textContent = current ? 'Save changes' : 'Submit Feedback';
    if (current) {
      note.textContent = !current.shown ? 'This is your earlier review. It appears after our team has read it.'
        : 'This is your earlier review. You can change or delete it here.';
    } else if (!before) {
      return; // another course chosen while writing: the text stays
    }
    var place = current || mine[0] || {};
    var d = district(place.district);
    $('zsaReviewComment').value = current ? current.comment : '';
    if (current) $('zsaReviewAffiliation').value = current.affiliation;
    updateModalStars(current && current.rating ? current.rating : 0);
    $('zsaReviewDistrict').value = d ? placeLabel(d, inBangla()) : '';
    showUpazilas();
    var u = d && pick(d[2], place.upazila);
    $('zsaReviewUpazila').value = u ? placeLabel(u, inBangla()) : '';
    photo = null;
    $('zsaReviewPhoto').value = '';
    showShot(current && current.photo);
  }

  async function loadMine() {
    var client = await global.ZSA.auth.getClient();
    var res = await client.rpc('my_course_reviews');
    if (res.error) throw res.error;
    mine = res.data || [];
  }

  function listCourses(programs, chosen) {
    var box = $('zsaReviewCourse');
    var rows = [['overall', say('The academy as a whole')]].concat(programs.map(function (p) { return [p.id, p.title]; }));
    mine.forEach(function (r) { // a course that is closed now
      if (!rows.some(function (x) { return x[0] === r.scope; })) rows.push([r.scope, r.course_title]);
    });
    box.replaceChildren.apply(box, rows.map(function (x) { return new Option(x[1], x[0]); }));
    box.value = rows.some(function (x) { return x[0] === chosen; }) ? chosen : 'overall';
  }

  // The signed-in student's own cards and the main button offer to change what is there.
  function markMine() {
    var label = document.querySelector('#writeReviewBtn span');
    if (label) label.textContent = mine.length ? 'Write or Edit a Review' : 'Write a Review';
    document.querySelectorAll('.review-own').forEach(function (x) { x.remove(); });
    document.querySelectorAll('#reviewsGrid article').forEach(function (card) {
      var r = shown[card.dataset.id];
      var own = r && mine.find(function (m) {
        return ['scope', 'rating', 'comment', 'affiliation', 'district', 'upazila'].every(function (k) { return (m[k] || '') === (r[k] || ''); });
      });
      if (!own) return;
      card.querySelector('.review-who').insertAdjacentHTML('beforeend', '<p class="review-own flex flex-wrap items-center gap-x-3 text-sm text-slate-600 dark:text-slate-300"><span>Your review</span>' +
        '<button type="button" class="min-h-11 font-semibold underline underline-offset-4 text-slate-700 dark:text-slate-200" data-edit="' + esc(own.scope) + '"' + (card.hasAttribute('aria-hidden') ? ' tabindex="-1"' : '') + '>Edit or delete</button></p>');
    });
  }
  async function syncMine() {
    var session = global.ZSA.auth && global.ZSA.auth.getSession();
    var id = (session && session.user && session.user.id) || '';
    if (id === owner) return;
    owner = id;
    mine = [];
    try { if (id) await loadMine(); } catch (_) { owner = ''; } // asked again at the next change
    markMine();
  }

  async function openModal(scope) {
    var auth = global.ZSA && global.ZSA.auth;
    var session = auth && auth.getSession();
    if (!session || !session.user) {
      if (auth) auth.openAuthModal('login');
      return;
    }
    var modal = ensureModal();
    hideMessage();
    $('zsaReviewForm').reset();
    mine = [];
    current = {}; // so that fill() starts from an empty form
    listCourses([], 'overall');
    fill('overall');
    var profile = auth.getProfile && auth.getProfile();
    $('zsaReviewAffiliation').value = (profile && profile.institution) || '';
    modal.classList.remove('hidden');
    modal.classList.add('flex');
    var btn = $('zsaReviewSubmitBtn');
    btn.disabled = true; // until this student's own reviews are here
    try {
      var got = await Promise.all([global.ZSA.checkout && global.ZSA.checkout.loadPrograms ? global.ZSA.checkout.loadPrograms() : [], loadMine(), loadPlaces()]);
      if (!places.length) throw new Error('no places');
      var first = mine.find(function (r) { return r.scope === 'overall'; }) || mine[0] || { scope: 'overall' };
      listCourses(got[0], typeof scope === 'string' ? scope : first.scope);
      markMine();
      current = current || {};
      fill($('zsaReviewCourse').value);
      btn.disabled = false;
    } catch (_) {
      message('Your reviews could not be loaded. Check the internet and open this window again.');
    }
  }

  function explain(err, other) {
    var text = String((err && err.message) || '');
    var known = Object.keys(ERRORS).find(function (k) { return text.indexOf(k) !== -1; });
    return known ? ERRORS[known] : other;
  }

  async function handleSubmit(event) {
    event.preventDefault();
    var btn = $('zsaReviewSubmitBtn');
    var scope = $('zsaReviewCourse').value;
    var comment = $('zsaReviewComment').value.trim();
    var d = district($('zsaReviewDistrict').value);
    var typed = $('zsaReviewUpazila').value.trim();
    var u = d && pick(d[2], typed);

    if (!selectedRating && !comment) return message('Please choose a rating or write something.');
    if (!d) { $('zsaReviewDistrict').focus(); return message('Choose your district from the list.'); }
    if (d[2].length && !u) { $('zsaReviewUpazila').focus(); return message('Choose your upazila from the list.'); }

    var changing = Boolean(current);
    btn.disabled = true;
    btn.textContent = 'Submitting…';
    try {
      var client = await global.ZSA.auth.getClient();
      var res = await client.rpc('save_course_review', {
        p_scope: scope, p_rating: selectedRating || null, p_comment: comment, p_affiliation: $('zsaReviewAffiliation').value,
        p_district: d[0], p_upazila: u ? u[0] : '', p_photo: photo,
      });
      if (res.error) throw res.error;
      try { await loadMine(); } catch (_) {} // it is saved; only the form could not be refreshed
      current = current || {};
      fill(scope);
      var live = res.data.status === 'shown';
      message(!live ? 'Thank you! Our team will read your feedback before it appears.'
        : changing ? 'Your changes are saved.' : 'Thank you! Your feedback is on the homepage now.', true);
      loadApprovedReviews();
    } catch (err) {
      message(explain(err, 'Could not send your feedback. Your text is still here: check the internet and try again.'));
    } finally {
      btn.disabled = false;
      btn.textContent = current ? 'Save changes' : 'Submit Feedback';
    }
  }

  async function handleDelete() {
    if (!global.confirm(say('This review and its picture will be deleted for good. Delete them?'))) return;
    var btn = $('zsaReviewDelete');
    var scope = $('zsaReviewCourse').value;
    btn.disabled = true;
    try {
      var client = await global.ZSA.auth.getClient();
      var res = await client.rpc('delete_my_course_review', { p_scope: scope });
      if (res.error) throw res.error;
      mine = mine.filter(function (r) { return r.scope !== scope; });
      fill(scope);
      message('Your review has been deleted. You can write a new one whenever you like.', true);
      loadApprovedReviews();
    } catch (_) {
      message('It was not deleted. Check the internet and try again.');
    } finally {
      btn.disabled = false;
    }
  }

  // Three or more cards drift by themselves; the second half only closes the loop. A finger stops them and can push them
  // along; they go on 8 seconds after it lets go.
  var drift = { time: 0, timer: 0, firm: false }; // firm: stopped on purpose, so only the button starts it again
  function setMoving(grid, moving) {
    var strip = $('reviewsStrip');
    clearTimeout(drift.timer);
    drift.firm = false;
    strip.classList.remove('is-still');
    strip.classList.toggle('is-moving', moving);
    strip.scrollLeft = 0;
    grid.style.animationDelay = '';
    $('reviewsPause').hidden = !moving;
    $('reviewsPause').textContent = 'Pause';
    if (!moving) return;
    var own = Array.from(grid.children);
    var sets = Math.max(1, Math.ceil(screen.width / grid.offsetWidth)); // few cards are repeated until they fill a wide screen
    for (var i = 1; i < sets * 2; i++) {
      own.forEach(function (card) {
        var twin = card.cloneNode(true);
        twin.setAttribute('aria-hidden', 'true');
        twin.querySelectorAll('button, a').forEach(function (b) { b.tabIndex = -1; });
        grid.appendChild(twin);
      });
    }
    drift.time = own.length * 9 * sets;
    grid.style.setProperty('--time', drift.time + 's');
  }
  function stopStrip(firm) {
    var strip = $('reviewsStrip');
    clearTimeout(drift.timer);
    drift.firm = drift.firm || firm;
    if (!strip.classList.contains('is-moving') || strip.classList.contains('is-still') || global.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    var x = -new DOMMatrixReadOnly(getComputedStyle($('reviewsGrid')).transform).m41;
    strip.classList.add('is-still');
    strip.scrollLeft = x;
    $('reviewsPause').textContent = 'Move again';
  }
  function runStrip() {
    var strip = $('reviewsStrip');
    var half = $('reviewsGrid').offsetWidth / 2;
    clearTimeout(drift.timer);
    drift.firm = false;
    $('reviewsGrid').style.animationDelay = -(strip.scrollLeft % half) / half * drift.time + 's';
    strip.classList.remove('is-still');
    strip.scrollLeft = 0;
    $('reviewsPause').textContent = 'Pause';
  }
  function watchStrip() {
    var strip = $('reviewsStrip');
    function later() {
      if (drift.firm || !strip.classList.contains('is-still')) return;
      clearTimeout(drift.timer);
      drift.timer = setTimeout(runStrip, 8000);
    }
    $('reviewsPause').addEventListener('click', function () { if (strip.classList.contains('is-still')) runStrip(); else stopStrip(true); });
    strip.addEventListener('pointerdown', function (e) { if (e.pointerType !== 'mouse') stopStrip(false); });
    strip.addEventListener('wheel', function (e) { if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) { stopStrip(false); later(); } }, { passive: true });
    strip.addEventListener('focusin', function (e) { if (e.target.matches(':focus-visible')) stopStrip(true); });
    ['touchend', 'touchcancel', 'scroll'].forEach(function (name) { strip.addEventListener(name, later, { passive: true }); });
    $('reviewsAll').addEventListener('click', function () {
      everything = !everything;
      showCards();
      markMine();
    });
  }

  // ---- Languages: a review stays as it was written; a translation is shown only when a reader asks ----
  var ROMAN = /^(ami|amar|amader|apni|apnar|apnader|achhe|nai|hoy|hoi|hoye|hobe|kore|korte|korbo|koren|korechi|valo|bhalo|vhalo|khub|onek|kintu|ebong|jonno|jonne|theke|diye|niye|ekta|eta|egulo|jodi|tahole|parbe|lage|laglo|lagse|shob|dorkar|dhonnobad|sundor|chai|shikhte|bujhte)$/;
  // 'bn', 'en', 'roman' (Bangla in English letters), or '' when there is nothing to translate.
  function languageOf(text) {
    var bangla = (text.match(/[\u0980-\u09FF]/g) || []).length;
    var words = text.toLowerCase().match(/[a-z]+/g) || [];
    var latin = words.join('').length;
    if (!bangla && latin < 2) return '';
    if (bangla * 2 >= latin) return 'bn';
    var known = words.filter(function (w) { return ROMAN.test(w); }).length;
    return known > 1 || (known && words.length < 5) ? 'roman' : 'en';
  }
  var WRITTEN = { bn: 'Written in Bangla', en: 'Written in English', roman: 'Bangla in English letters' };
  var SEE = { bn: 'See Bangla translation', en: 'See English translation' };
  var written = {}; // review id: its own words
  // The browser translates by itself where it can (Chrome and Edge): free, without a key, and the words stay on the device.
  // Safari, Firefox and older phones get a link to Google Translate, as do Bangla words in English letters.
  var PAIR = { bn: { sourceLanguage: 'en', targetLanguage: 'bn' }, en: { sourceLanguage: 'bn', targetLanguage: 'en' } };
  var can = {};
  var translators = {};
  function inTime(work, ms) {
    return Promise.race([work, new Promise(function (_, no) { setTimeout(function () { no(new Error('slow')); }, ms); })]);
  }
  var checked = Promise.all(['bn', 'en'].map(async function (to) {
    try {
      can[to] = 'Translator' in global && await inTime(global.Translator.availability(PAIR[to]), 1500) !== 'unavailable';
    } catch (_) {
      can[to] = false;
    }
  }));
  async function translation(text, to, wait) {
    translators[to] = translators[to] || global.Translator.create(Object.assign({
      monitor: function (m) { m.addEventListener('downloadprogress', function (e) { if (e.loaded < 1) wait(); }); },
    }, PAIR[to]));
    try {
      return await inTime(translators[to].then(function (t) { return t.translate(text); }), 60000);
    } catch (err) {
      translators[to] = null;
      throw err;
    }
  }
  function target(from) {
    return from === 'roman' ? (inBangla() ? 'bn' : 'en') : from === 'bn' ? 'en' : 'bn';
  }
  function googleUrl(text, to) {
    return 'https://translate.google.com/?' + new URLSearchParams({ sl: 'auto', tl: to, text: text, op: 'translate' });
  }
  function translateControl(id, from, link) {
    var data = ' class="text-slate-700 dark:text-slate-200" data-review="' + esc(id) + '" data-from="' + from + '">';
    return link ? '<a target="_blank" rel="noopener" href="' + esc(googleUrl(written[id], target(from))) + '"' + data + 'Open in Google Translate</a>'
      : '<button type="button"' + data + SEE[target(from)] + '</button>';
  }
  function languageBar(r) {
    var from = languageOf(r.comment);
    if (!from) return '';
    written[r.id] = r.comment;
    return '<p class="review-tongue text-slate-500 dark:text-slate-400"><span>' + WRITTEN[from] + '</span>' +
      translateControl(r.id, from, from === 'roman' || !can[target(from)]) + '</p>';
  }
  async function toggleTranslation(event) {
    var b = event.target.closest('.review-tongue button');
    if (!b || b.disabled) return;
    var id = b.dataset.review;
    var from = b.dataset.from;
    var to = target(from);
    var card = b.closest('article');
    var quote = card.querySelector('.review-text');
    function show(words, lang, on) {
      quote.textContent = '\u201C' + words + '\u201D';
      quote.lang = lang;
      card.classList.toggle('is-translated', on);
      b.setAttribute('aria-pressed', String(on));
      b.textContent = on ? 'See the original' : SEE[to];
      b.previousElementSibling.textContent = on ? 'Translated by your browser' : WRITTEN[from];
    }
    stopStrip(true); // the moving cards wait while someone reads
    if (b.getAttribute('aria-pressed') === 'true') return show(written[id], from, false);
    b.disabled = true;
    b.textContent = 'Translating…';
    quote.setAttribute('aria-live', 'polite');
    try {
      var words = await translation(written[id], to, function () { b.textContent = 'Getting the language, first time only…'; });
      b.disabled = false;
      show(words, to, true);
    } catch (_) {
      can[to] = false; // from now on, links
      var bar = b.parentElement;
      $('reviewsGrid').querySelectorAll('.review-tongue button[data-from="' + from + '"]:not([aria-pressed="true"])').forEach(function (x) {
        var tab = x.tabIndex;
        x.insertAdjacentHTML('afterend', translateControl(x.dataset.review, from, true));
        x.nextElementSibling.tabIndex = tab;
        x.remove();
      });
      if (!bar.closest('[aria-hidden]')) bar.querySelector('a').focus({ preventScroll: true });
    }
  }

  // Without a picture of their own choice: the writer's profile picture, or the first letter of the name.
  function face(r) {
    var letters = global.ZSA.auth && global.ZSA.auth.initials ? global.ZSA.auth.initials(r.student_name) : String(r.student_name || '').slice(0, 1);
    var avatar = String(r.avatar || '').replace(/=s\d+-c$/, '=s400-c'); // Google keeps larger sizes under the same address
    return '<span class="review-face" aria-hidden="true"><span data-no-i18n>' + esc(Array.from(letters)[0] || '') + '</span>' +
      (avatar ? '<img src="' + esc(avatar) + '" alt="" referrerpolicy="no-referrer" onerror="this.remove()">' : '') + '</span>';
  }

  function hasPhoto(r) {
    return Array.isArray(r.photo) ? r.photo.length > 0 : Boolean(r.photo);
  }

  // The average of every rating shown, whether for the academy or for one course.
  // ponytail: the database gives at most 1000 rows at a time; beyond that, count in an SQL function.
  function showAverage(all) {
    var summary = $('reviewsSummary');
    var rated = all.filter(function (r) { return r.rating; });
    var avg = rated.reduce(function (acc, r) { return acc + Number(r.rating); }, 0) / (rated.length || 1);
    summary.innerHTML = !rated.length ? '<span>No ratings yet</span>'
      : '<span class="text-4xl font-heading font-bold text-slate-900 dark:text-white">' + avg.toFixed(1) + ' / 5</span>' +
        '<span class="flex items-center gap-1 text-lg" aria-hidden="true">' + renderStars(avg) + '</span>' +
        '<span>Average of ' + rated.length + (rated.length === 1 ? ' rating' : ' ratings') + '</span>';
    if (all.length) summary.insertAdjacentHTML('beforeend', '<span>' + all.length + (all.length === 1 ? ' Review' : ' Reviews') + '</span>');
  }

  async function loadApprovedReviews() {
    var grid = $('reviewsGrid');
    if (!grid) return;

    var cfg = global.ZSA_SUPABASE_CONFIG;
    if (!cfg || !cfg.url || !cfg.publishableKey) return;

    try {
      await checked;
      var rows = await database('course_reviews?is_approved=eq.true&select=id,student_name,affiliation,course_title,scope,rating,comment,district,upazila,is_featured,created_at,avatar,photo:course_review_photos(review_id)&order=is_featured.desc,created_at.desc&limit=300');
      showAverage(rows.length < 300 ? rows : await database('course_reviews?is_approved=eq.true&select=rating&limit=1000'));
      if (!rows.length) {
        setMoving(grid, false);
        $('reviewsAll').hidden = true;
        grid.innerHTML =
          '<div class="col-span-full rounded-3xl border border-dashed border-slate-300 dark:border-white/15 bg-white/55 dark:bg-slate-800/45 p-8 text-center">' +
          '<p class="font-semibold text-slate-700 dark:text-slate-200">No learner reviews yet.</p>' +
          '<p class="text-sm text-slate-500 dark:text-slate-400 mt-1">Completed a ZSA program or workshop? Be the first to rate your experience.</p>' +
          '</div>';
        return;
      }

      cards = rows.filter(function (r) { return r.comment || hasPhoto(r); });
      if (cards.some(function (r) { return r.district; })) await loadPlaces();
      showCards(); // none with words or a picture: the total above tells the ratings
    } catch (_) {
      $('reviewsSummary').textContent = ''; // not loaded, so nothing is claimed
    } finally {
      markMine();
    }
  }

  // The moving strip with the newest, or every review in a grid.
  var cards = [];
  var everything = false;
  function showCards() {
    var grid = $('reviewsGrid');
    $('reviewsAll').hidden = cards.length < 3;
    $('reviewsAll').textContent = everything ? 'Show fewer' : 'See all reviews';
    $('reviewsAll').setAttribute('aria-expanded', String(everything));
    setMoving(grid, false);
    grid.innerHTML = '';
    (everything ? cards : cards.slice(0, 12)).forEach(function (r) {
      var card = document.createElement('article');
      card.dataset.id = r.id;
      shown[r.id] = r;
      card.className = 'min-w-0 rounded-3xl border border-slate-200/80 dark:border-white/10 bg-white/80 dark:bg-slate-800/75 backdrop-blur-xl shadow-lg shadow-slate-900/5 overflow-hidden flex';
      var about = r.scope === 'overall' ? 'The academy as a whole' : r.course_title;
      var bangla = placeText(r, true);
      card.innerHTML =
        (hasPhoto(r) ? '<button type="button" class="review-pic" aria-label="Enlarge the picture" data-photo="' + esc(r.id) + '"><img alt=""></button>' : face(r)) +
        '<div class="min-w-0 flex-1 flex flex-col justify-between p-5 sm:p-6"><div>' +
        '<div class="flex flex-wrap items-center justify-between gap-2 mb-3">' +
        (r.rating ? '<div class="flex items-center gap-1 text-sm" role="img" aria-label="Rated ' + esc(r.rating) + ' out of 5">' + renderStars(r.rating) + '</div>' : '') +
        (r.is_featured ? '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-sky-500/15 text-sky-700 dark:text-sky-300">Featured</span>' : '') +
        '</div>' +
        (r.comment ? '<blockquote data-no-i18n lang="' + (languageOf(r.comment) === 'en' ? 'en' : 'bn') + '" class="review-text text-base leading-relaxed text-slate-700 dark:text-slate-200">&ldquo;' + esc(r.comment) + '&rdquo;</blockquote>' + languageBar(r) : '') +
        '</div>' +
        '<div class="mt-6 border-t border-slate-200 dark:border-white/10 pt-4"><div class="review-who min-w-0">' +
        '<p class="font-bold text-slate-900 dark:text-white">' + esc(r.student_name) + '</p>' +
        (about ? '<p class="mt-0.5 text-sm text-primary">' + esc(about) + '</p>' : '') +
        (r.affiliation ? '<p class="mt-0.5 text-xs text-slate-500 dark:text-slate-400">' + esc(r.affiliation) + '</p>' : '') +
        (bangla ? '<p class="mt-0.5 text-xs text-slate-500 dark:text-slate-400" data-zsa-html-bn="' + esc(bangla) + '">' + esc(placeText(r, false)) + '</p>' : '') +
        '</div></div></div>';
      grid.appendChild(card);
    });
    setMoving(grid, !everything && cards.length > 2);
    loadPictures(grid);
    if (!$('reviewsStrip').classList.contains('is-moving')) grid.querySelectorAll('.review-text').forEach(openLong);
  }
  // A long review opens on request.
  function openLong(quote) {
    if (quote.scrollHeight <= quote.clientHeight + 2) return;
    quote.insertAdjacentHTML('afterend', '<button type="button" class="review-whole text-slate-700 dark:text-slate-200" aria-expanded="false">Read it all</button>');
    var b = quote.nextElementSibling;
    b.addEventListener('click', function () {
      var on = quote.closest('article').classList.toggle('is-open');
      b.setAttribute('aria-expanded', String(on));
      b.textContent = on ? 'Close it again' : 'Read it all';
    });
  }

  function init() {
    var btn = $('writeReviewBtn');
    if (btn) btn.addEventListener('click', openModal);
    if ($('reviewsGrid')) $('reviewsGrid').addEventListener('click', function (e) {
      var edit = e.target.closest('[data-edit]');
      if (edit) openModal(edit.dataset.edit); else toggleTranslation(e);
    });
    if ($('reviewsStrip')) watchStrip();
    global.addEventListener('zsa-auth-changed', syncMine);
    syncMine();
    global.addEventListener('zsa-lang-change', function () { // Bangla in English letters goes into the reader's language
      document.querySelectorAll('.review-tongue a[data-from="roman"]').forEach(function (a) { a.href = googleUrl(written[a.dataset.review], target('roman')); });
    });
    loadApprovedReviews();
  }

  global.ZSA = global.ZSA || {};
  global.ZSA.reviews = { openModal: openModal, loadApprovedReviews: loadApprovedReviews };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})(typeof window !== 'undefined' ? window : globalThis);
