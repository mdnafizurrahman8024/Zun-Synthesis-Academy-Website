(function (global) {
  'use strict';

  var selectedRating = 5;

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
      btn.className = star <= val
        ? 'text-2xl text-amber-400 hover:scale-110 transition-transform'
        : 'text-2xl text-slate-300 dark:text-slate-600 hover:scale-110 transition-transform';
    });
    var label = $('zsaReviewRatingLabel');
    if (label) label.textContent = val + ' / 5';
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
      '<p class="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mb-5">Your review will appear on the homepage once approved by our team.</p>' +
      '<div id="zsaReviewFormMsg" class="hidden text-sm rounded-xl px-3.5 py-2.5 mb-4" role="status"></div>' +
      '<form id="zsaReviewForm" class="space-y-4">' +
      '<div>' +
      '<label class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Rating</label>' +
      '<div class="flex items-center gap-2">' +
      [1, 2, 3, 4, 5].map(function (n) {
        return '<button type="button" data-review-star="' + n + '" aria-label="Rate ' + n + ' star"><i class="fas fa-star"></i></button>';
      }).join('') +
      '<span id="zsaReviewRatingLabel" class="ml-2 text-xs font-semibold text-slate-600 dark:text-slate-300">5 / 5</span>' +
      '</div></div>' +
      '<div><label for="zsaReviewCourse" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Course / Program *</label>' +
      '<input id="zsaReviewCourse" type="text" required maxlength="160" placeholder="e.g. Next Generation Sequencing" class="w-full rounded-xl px-3.5 py-2.5 text-sm bg-slate-50 dark:bg-dark-900/60 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white"></div>' +
      '<div><label for="zsaReviewAffiliation" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Role / Institution (optional)</label>' +
      '<input id="zsaReviewAffiliation" type="text" maxlength="160" placeholder="e.g. DVM Student, University of Rajshahi" class="w-full rounded-xl px-3.5 py-2.5 text-sm bg-slate-50 dark:bg-dark-900/60 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white"></div>' +
      '<div><label for="zsaReviewComment" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Your Feedback *</label>' +
      '<textarea id="zsaReviewComment" rows="3" required minlength="10" maxlength="1000" placeholder="Share how this program helped your learning or research..." class="w-full rounded-xl px-3.5 py-2.5 text-sm bg-slate-50 dark:bg-dark-900/60 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white"></textarea></div>' +
      '<button id="zsaReviewSubmitBtn" type="submit" class="w-full py-3 rounded-xl bg-gradient-to-r from-primary to-secondary text-white font-bold text-sm hover:opacity-95 disabled:opacity-60">Submit Feedback</button>' +
      '</form></div>';
    document.body.appendChild(modal);

    $('zsaReviewCloseBtn').addEventListener('click', closeModal);
    modal.addEventListener('click', function (e) { if (e.target === modal) closeModal(); });
    modal.querySelectorAll('[data-review-star]').forEach(function (btn) {
      btn.addEventListener('click', function () { updateModalStars(Number(btn.dataset.reviewStar)); });
    });
    $('zsaReviewForm').addEventListener('submit', handleSubmit);
    updateModalStars(5);
    return modal;
  }

  function closeModal() {
    var m = $('zsaReviewSubmitModal');
    if (m) {
      m.classList.add('hidden');
      m.classList.remove('flex');
    }
  }

  function openModal() {
    var session = global.ZSA && global.ZSA.auth && global.ZSA.auth.getSession();
    if (!session || !session.user) {
      if (global.ZSA && global.ZSA.auth) {
        global.ZSA.auth.openAuthModal('login');
      }
      return;
    }
    var modal = ensureModal();
    var msg = $('zsaReviewFormMsg');
    if (msg) msg.classList.add('hidden');
    var profile = global.ZSA.auth.getProfile && global.ZSA.auth.getProfile();
    if (profile && profile.institution && !$('zsaReviewAffiliation').value) {
      $('zsaReviewAffiliation').value = profile.institution;
    }
    updateModalStars(5);
    modal.classList.remove('hidden');
    modal.classList.add('flex');
  }

  async function handleSubmit(event) {
    event.preventDefault();
    var msg = $('zsaReviewFormMsg');
    var btn = $('zsaReviewSubmitBtn');
    var course = $('zsaReviewCourse').value.trim();
    var aff = $('zsaReviewAffiliation').value.trim();
    var comment = $('zsaReviewComment').value.trim();

    if (!course || comment.length < 10) {
      msg.textContent = 'Please enter a course name and at least 10 characters of feedback.';
      msg.className = 'text-sm rounded-xl px-3.5 py-2.5 mb-4 bg-red-50 dark:bg-red-500/10 text-red-600 dark:text-red-300 border border-red-200 dark:border-red-500/20';
      return;
    }

    btn.disabled = true;
    btn.textContent = 'Submitting…';
    try {
      var session = global.ZSA.auth.getSession();
      var profile = (global.ZSA.auth.getProfile && global.ZSA.auth.getProfile()) || {};
      var client = await global.ZSA.auth.getClient();
      var res = await client.from('course_reviews').insert({
        user_id: session.user.id,
        student_name: profile.full_name || (session.user.user_metadata && session.user.user_metadata.full_name) || session.user.email.split('@')[0],
        affiliation: aff,
        course_title: course,
        rating: selectedRating,
        comment: comment,
        is_approved: false,
      });
      if (res.error) throw res.error;
      $('zsaReviewForm').reset();
      updateModalStars(5);
      msg.textContent = 'Thank you! Your feedback has been submitted for review.';
      msg.className = 'text-sm rounded-xl px-3.5 py-2.5 mb-4 bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/20';
    } catch (err) {
      msg.textContent = (err && err.message) || 'Could not submit feedback right now.';
      msg.className = 'text-sm rounded-xl px-3.5 py-2.5 mb-4 bg-red-50 dark:bg-red-500/10 text-red-600 dark:text-red-300 border border-red-200 dark:border-red-500/20';
    } finally {
      btn.disabled = false;
      btn.textContent = 'Submit Feedback';
    }
  }

  async function loadApprovedReviews() {
    var grid = $('reviewsGrid');
    var summary = $('reviewsSummary');
    if (!grid) return;

    var cfg = global.ZSA_SUPABASE_CONFIG;
    if (!cfg || !cfg.url || !cfg.publishableKey) return;

    try {
      var resp = await fetch(
        cfg.url.replace(/\/+$/, '') + '/rest/v1/course_reviews?is_approved=eq.true&select=student_name,affiliation,course_title,rating,comment,is_featured,created_at&order=is_featured.desc,created_at.desc&limit=12',
        { headers: { apikey: cfg.publishableKey } }
      );
      if (!resp.ok) throw new Error('fetch failed');
      var rows = await resp.json();
      if (!Array.isArray(rows) || rows.length === 0) {
        if (summary) summary.textContent = '0 Reviews';
        grid.innerHTML =
          '<div class="col-span-full rounded-3xl border border-dashed border-slate-300 dark:border-white/15 bg-white/55 dark:bg-slate-800/45 p-8 text-center">' +
          '<p class="font-semibold text-slate-700 dark:text-slate-200">No learner reviews yet.</p>' +
          '<p class="text-sm text-slate-500 dark:text-slate-400 mt-1">Completed a ZSA program or workshop? Be the first to rate your experience.</p>' +
          '</div>';
        return;
      }

      var avg = rows.reduce(function (acc, r) { return acc + Number(r.rating || 0); }, 0) / rows.length;
      if (summary) summary.textContent = avg.toFixed(1) + ' / 5 · ' + rows.length + (rows.length === 1 ? ' Review' : ' Reviews');

      grid.innerHTML = '';
      rows.forEach(function (r) {
        var card = document.createElement('article');
        card.className = 'min-w-0 rounded-3xl border border-slate-200/80 dark:border-white/10 bg-white/80 dark:bg-slate-800/75 backdrop-blur-xl p-6 sm:p-7 shadow-lg shadow-slate-900/5 flex flex-col justify-between';
        card.innerHTML =
          '<div>' +
          '<div class="flex flex-wrap items-center justify-between gap-2 mb-3">' +
          '<div class="flex items-center gap-1 text-sm" aria-label="Rated ' + esc(r.rating) + ' out of 5">' + renderStars(r.rating) + '</div>' +
          (r.is_featured ? '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-sky-500/15 text-sky-700 dark:text-sky-300">Featured</span>' : '') +
          '</div>' +
          '<blockquote class="text-base leading-relaxed text-slate-700 dark:text-slate-200">&ldquo;' + esc(r.comment) + '&rdquo;</blockquote>' +
          '</div>' +
          '<div class="mt-6 border-t border-slate-200 dark:border-white/10 pt-4">' +
          '<p class="font-bold text-slate-900 dark:text-white">' + esc(r.student_name) + '</p>' +
          '<p class="mt-0.5 text-sm text-primary">' + esc(r.course_title) + '</p>' +
          (r.affiliation ? '<p class="mt-0.5 text-xs text-slate-500 dark:text-slate-400">' + esc(r.affiliation) + '</p>' : '') +
          '</div>';
        grid.appendChild(card);
      });
    } catch (_) {
      if (summary) summary.textContent = '0 Reviews';
    }
  }

  async function loadActivePartners() {
    var grid = $('partnersGrid');
    if (!grid) return;
    var cfg = global.ZSA_SUPABASE_CONFIG;
    if (!cfg || !cfg.url || !cfg.publishableKey) return;
    try {
      var resp = await fetch(
        cfg.url.replace(/\/+$/, '') + '/rest/v1/partners?is_active=eq.true&select=name,partner_type,logo_url,website_url,description&order=display_order.asc,created_at.desc',
        { headers: { apikey: cfg.publishableKey } }
      );
      if (!resp.ok) return;
      var rows = await resp.json();
      if (!Array.isArray(rows) || !rows.length) return;
      grid.innerHTML = '';
      rows.forEach(function (p) {
        var safeUrl = /^(https:\/\/|\/(?!\/))/.test(p.website_url || '') ? p.website_url : '';
        var el = document.createElement(safeUrl ? 'a' : 'div');
        if (safeUrl) {
          el.href = safeUrl;
          el.target = '_blank';
          el.rel = 'noopener noreferrer';
        }
        el.className = 'flex flex-col items-center gap-2 rounded-2xl border border-slate-200/80 dark:border-white/10 bg-white/80 dark:bg-slate-800/80 px-5 py-4 min-w-[140px] hover:border-primary transition-colors';
        el.innerHTML =
          (p.logo_url ? '<img src="' + esc(p.logo_url) + '" alt="' + esc(p.name) + '" class="h-12 w-auto max-w-[140px] object-contain">' : '') +
          '<span class="text-sm font-bold text-slate-900 dark:text-white">' + esc(p.name) + '</span>' +
          (p.partner_type ? '<span class="text-[11px] text-slate-500 dark:text-slate-400">' + esc(p.partner_type) + '</span>' : '');
        grid.appendChild(el);
      });
    } catch (_) {}
  }

  function init() {
    var btn = $('writeReviewBtn');
    if (btn) btn.addEventListener('click', openModal);
    loadApprovedReviews();
    loadActivePartners();
  }

  global.ZSA = global.ZSA || {};
  global.ZSA.reviews = { openModal: openModal, loadApprovedReviews: loadApprovedReviews };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})(typeof window !== 'undefined' ? window : globalThis);
