(function (global) {
  'use strict';

  var cachedPrograms = [];
  var cachedSettings = null;
  var activeProgram = null;
  var currentRefCode = '';
  var activeCheckoutTab = 'pay'; // 'pay' | 'waiver'
  var countdownTimer = null;
  var modalCountdownTimer = null;

  function formatDateRange(start, end) {
    if (!start && !end) return '';
    var fmt = function (v) {
      var d = new Date(String(v).length <= 10 ? v + 'T00:00:00' : v);
      if (isNaN(d.getTime())) return String(v);
      return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    };
    if (start && end) return fmt(start) + ' – ' + fmt(end);
    return start ? 'Starts ' + fmt(start) : 'Ends ' + fmt(end);
  }

  function isExpired(iso) {
    if (!iso) return false;
    var t = new Date(iso).getTime();
    return !isNaN(t) && t <= Date.now();
  }

  function formatCountdownParts(targetIso) {
    var diff = new Date(targetIso).getTime() - Date.now();
    if (isNaN(diff) || diff <= 0) return null;
    var sec = Math.floor(diff / 1000);
    var days = Math.floor(sec / 86400);
    sec %= 86400;
    var hrs = Math.floor(sec / 3600);
    sec %= 3600;
    var mins = Math.floor(sec / 60);
    sec %= 60;
    var pad = function (n) { return String(n).padStart(2, '0'); };
    return { d: pad(days), h: pad(hrs), m: pad(mins), s: pad(sec) };
  }

  function buildScheduleSummaryHtml(prog, compact) {
    var dateRange = formatDateRange(prog.start_date, prog.end_date);
    var dtLine = [prog.class_days, prog.class_time].filter(Boolean).join(' · ');
    var notes = String(prog.schedule_notes || '').trim();
    if (!dateRange && !dtLine && !notes && !prog.schedule_text) return '';
    var lines = [];
    if (dateRange) {
      lines.push('<div class="flex items-center gap-1.5"><i class="far fa-calendar text-primary shrink-0" aria-hidden="true"></i><span>' + escapeHtml(dateRange) + '</span></div>');
    } else if (prog.schedule_text) {
      lines.push('<div class="flex items-center gap-1.5"><i class="far fa-calendar text-primary shrink-0" aria-hidden="true"></i><span>' + escapeHtml(prog.schedule_text) + '</span></div>');
    }
    if (dtLine) {
      lines.push('<div class="flex items-center gap-1.5"><i class="far fa-clock text-primary shrink-0" aria-hidden="true"></i><span>' + escapeHtml(dtLine) + '</span></div>');
    }
    if (notes) {
      lines.push('<div class="flex items-center gap-1.5 text-slate-500 dark:text-slate-400"><i class="fas fa-video text-primary/80 shrink-0" aria-hidden="true"></i><span>' + escapeHtml(notes) + '</span></div>');
    }
    return '<div class="' + (compact ? 'mt-3 text-[11.5px] space-y-1 text-slate-600 dark:text-slate-300' : 'rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50/70 dark:bg-slate-800/50 p-3.5 text-xs space-y-1.5 text-slate-700 dark:text-slate-200') + '">' + lines.join('') + '</div>';
  }

  function buildCountdownBlockHtml(prog, compact) {
    var items = [];
    if (prog.enrollment_deadline) {
      items.push({ kind: 'enroll', label: 'Enrollment Closes In:', closedText: 'Enrollment Closed', iso: prog.enrollment_deadline, cls: 'text-teal-700 dark:text-teal-300' });
    }
    if (prog.waiver_deadline) {
      items.push({ kind: 'waiver', label: 'Waiver / Scholarship Closes In:', closedText: 'Waiver Closed', iso: prog.waiver_deadline, cls: 'text-sky-700 dark:text-sky-300' });
    }
    if (prog.offer_deadline) {
      items.push({ kind: 'offer', label: (prog.offer_label ? prog.offer_label + ' — Ends In:' : 'Offer Ends In:'), closedText: '', iso: prog.offer_deadline, cls: 'text-amber-700 dark:text-amber-300' });
    }
    if (!items.length) return '';
    return '<div class="' + (compact ? 'mt-2.5 space-y-1.5' : 'space-y-2') + '">' + items.map(function (it) {
      return '<div data-countdown-row data-countdown-kind="' + it.kind + '" data-countdown-target="' + escapeHtml(it.iso) + '" data-countdown-closed="' + escapeHtml(it.closedText) + '" class="rounded-xl border border-slate-200/80 dark:border-white/10 bg-slate-50/80 dark:bg-slate-800/60 px-2.5 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">' +
        '<span class="font-semibold ' + it.cls + '">' + escapeHtml(it.label) + '</span>' +
        '<span data-countdown-clock class="font-mono font-bold text-slate-900 dark:text-white tracking-wide"></span>' +
        '</div>';
    }).join('') + '</div>';
  }

  function updateCountdownNodes(root) {
    (root || document).querySelectorAll('[data-countdown-row]').forEach(function (row) {
      var target = row.dataset.countdownTarget;
      var kind = row.dataset.countdownKind;
      var closedText = row.dataset.countdownClosed || '';
      var clock = row.querySelector('[data-countdown-clock]');
      var parts = formatCountdownParts(target);
      if (!parts) {
        if (kind === 'offer') {
          row.classList.add('hidden');
          return;
        }
        row.classList.remove('hidden');
        if (clock) {
          clock.textContent = closedText || 'Closed';
          clock.className = 'text-[11px] font-bold text-red-600 dark:text-red-400';
        }
        return;
      }
      if (clock) {
        clock.className = 'inline-flex items-center gap-1 font-mono font-bold text-[11px] text-slate-900 dark:text-white';
        clock.innerHTML =
          '<span class="px-1.5 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10">' + parts.d + 'd</span>:' +
          '<span class="px-1.5 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10">' + parts.h + 'h</span>:' +
          '<span class="px-1.5 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10">' + parts.m + 'm</span>:' +
          '<span class="px-1.5 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10">' + parts.s + 's</span>';
      }
    });
  }

  function startCardCountdowns() {
    if (countdownTimer) clearInterval(countdownTimer);
    updateCountdownNodes(document);
    countdownTimer = setInterval(function () { updateCountdownNodes(document); }, 1000);
  }

  var DEFAULT_CHARGE_NOTICE =
    'Please add any applicable Send Money / transfer charge on top of the program fee so the full program fee is received. Payments missing the transfer charge or sent with an incomplete amount may be delayed or rejected during verification.';

  var SLUG_BY_TITLE = {
    'Biological Sciences': 'biological-sciences',
    'Bioinformatics & Data': 'bioinformatics-data',
    'Programming & Tech': 'programming-tech',
    'AI-Powered Research & Vibe Coding': 'ai-research-vibe-coding',
    'IELTS Preparation': 'ielts-preparation',
    'Scholarship Guidance': 'scholarship-guidance',
    'Training & Workshops': 'training-workshops',
    'Free Seminar': 'free-seminar',
    'Custom Training': 'custom-training',
  };

  function $(id) {
    return document.getElementById(id);
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatBdt(amount) {
    var num = Number(amount || 0);
    return 'BDT ' + num.toLocaleString('en-US', { maximumFractionDigits: 2 });
  }

  function makeReferenceCode(programCode) {
    var prefix = String(programCode || 'ZSA').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) || 'ZSA';
    var chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    var suffix = '';
    var arr = new Uint8Array(6);
    if (window.crypto && window.crypto.getRandomValues) {
      window.crypto.getRandomValues(arr);
      for (var i = 0; i < arr.length; i++) suffix += chars[arr[i] % chars.length];
    } else {
      for (var j = 0; j < 6; j++) suffix += chars[Math.floor(Math.random() * chars.length)];
    }
    return prefix + '-' + suffix;
  }

  async function copyText(text, btn) {
    try {
      await navigator.clipboard.writeText(text);
    } catch (_) {
      var ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    if (btn) {
      var orig = btn.textContent;
      btn.textContent = 'Copied';
      setTimeout(function () { btn.textContent = orig; }, 1400);
    }
  }

  async function getAuthClient() {
    if (global.ZSA && global.ZSA.auth && typeof global.ZSA.auth.getClient === 'function') {
      return global.ZSA.auth.getClient();
    }
    throw new Error('Authentication client is unavailable.');
  }

  async function loadPrograms() {
    var cfg = global.ZSA_SUPABASE_CONFIG;
    if (!cfg || !cfg.url || !cfg.publishableKey) return [];
    try {
      var resp = await fetch(
        cfg.url.replace(/\/+$/, '') + '/rest/v1/programs?is_active=eq.true&order=created_at.asc',
        { headers: { apikey: cfg.publishableKey } }
      );
      if (!resp.ok) return [];
      var data = await resp.json();
      if (Array.isArray(data)) {
        cachedPrograms = data;
        return data;
      }
    } catch (_) {}
    return [];
  }

  async function loadPaymentSettings() {
    var cfg = global.ZSA_SUPABASE_CONFIG;
    if (!cfg || !cfg.url || !cfg.publishableKey) return null;
    try {
      var resp = await fetch(
        cfg.url.replace(/\/+$/, '') + '/rest/v1/payment_settings?id=eq.1&limit=1',
        { headers: { apikey: cfg.publishableKey } }
      );
      if (!resp.ok) return null;
      var rows = await resp.json();
      cachedSettings = (Array.isArray(rows) && rows[0]) || null;
      return cachedSettings;
    } catch (_) {}
    return null;
  }

  function findProgramBySlug(slug) {
    return cachedPrograms.find(function (p) { return p.slug === slug || p.id === slug; }) || null;
  }

  function ensureModal() {
    if ($('zsaCheckoutModal')) return $('zsaCheckoutModal');

    var modal = document.createElement('div');
    modal.id = 'zsaCheckoutModal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', 'zsaCheckoutTitle');
    modal.className = 'fixed inset-0 z-[140] hidden items-center justify-center bg-black/65 backdrop-blur-sm p-3 sm:p-5 overflow-y-auto';

    modal.innerHTML =
      '<div class="relative w-full max-w-2xl my-auto rounded-3xl border border-slate-200/80 dark:border-white/10 bg-white/95 dark:bg-slate-900/95 backdrop-blur-xl shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">' +
      // Header
      '<div class="flex items-start justify-between gap-4 px-5 sm:px-7 pt-5 pb-4 border-b border-slate-200/80 dark:border-white/10 shrink-0">' +
      '<div class="min-w-0">' +
      '<p id="zsaCheckoutTierKicker" class="text-[11px] font-bold tracking-[0.16em] uppercase text-primary mb-1">Program Enrollment</p>' +
      '<h3 id="zsaCheckoutTitle" class="text-xl sm:text-2xl font-heading font-bold text-slate-900 dark:text-white leading-snug">Program</h3>' +
      '<p id="zsaCheckoutFeeLine" class="text-sm font-semibold text-slate-600 dark:text-slate-300 mt-0.5"></p>' +
      '</div>' +
      '<button id="zsaCheckoutClose" type="button" aria-label="Close checkout" class="w-9 h-9 shrink-0 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-200 hover:text-red-500 transition-colors"><i class="fas fa-times"></i></button>' +
      '</div>' +

      // Body (scrollable)
      '<div class="px-5 sm:px-7 py-5 overflow-y-auto space-y-5">' +
      '<div id="zsaCheckoutCoverBox" class="hidden rounded-2xl overflow-hidden border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-slate-900"></div>' +
      '<div id="zsaCheckoutDetailsBox" class="hidden rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50/70 dark:bg-slate-800/50 p-4 text-xs sm:text-sm text-slate-700 dark:text-slate-200 leading-relaxed space-y-2"></div>' +
      '<div id="zsaCheckoutScheduleBox" class="space-y-2 empty:hidden"></div>' +
      '<div id="zsaCheckoutMsg" class="hidden text-sm rounded-xl px-4 py-3" role="status" aria-live="polite"></div>' +

      // Free program quick panel
      '<div id="zsaFreePanel" class="hidden space-y-4">' +
      '<p class="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">This is a free ZSA program. Register directly on our website to track it inside <strong>My Enrollments</strong>.</p>' +
      '<div class="grid grid-cols-1 sm:grid-cols-2 gap-3">' +
      '<div><label for="zsaFreeName" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Full Name</label><input id="zsaFreeName" type="text" required class="w-full rounded-xl px-3.5 py-2.5 text-sm bg-slate-50 dark:bg-dark-900/60 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white"></div>' +
      '<div><label for="zsaFreePhone" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Phone (optional)</label><input id="zsaFreePhone" type="tel" class="w-full rounded-xl px-3.5 py-2.5 text-sm bg-slate-50 dark:bg-dark-900/60 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white" placeholder="+880 1XXX-XXXXXX"></div>' +
      '</div>' +
      '<button id="zsaFreeSubmitBtn" type="button" class="w-full py-3 rounded-xl bg-gradient-to-r from-primary to-secondary text-white font-bold text-sm hover:opacity-95 transition-opacity disabled:opacity-60">Register Directly on Website</button>' +
      '<a id="zsaFreeGoogleFormBtn" href="#" target="_blank" rel="noopener noreferrer" class="hidden w-full py-2.5 rounded-xl border border-slate-300 dark:border-white/15 text-slate-800 dark:text-slate-100 font-semibold text-sm text-center hover:border-primary transition-colors"><i class="fas fa-arrow-up-right-from-square mr-2 text-xs"></i>Register via Google Form</a>' +
      '</div>' +

      // Paid program 2-tab wrapper
      '<div id="zsaPaidPanel" class="hidden space-y-5">' +
      '<div class="grid grid-cols-2 gap-2 p-1 rounded-2xl bg-slate-100 dark:bg-slate-800/80" role="tablist">' +
      '<button type="button" data-checkout-tab="pay" class="py-2 px-3 rounded-xl text-xs sm:text-sm font-semibold transition-colors">Pay via MFS / Bank</button>' +
      '<button type="button" data-checkout-tab="waiver" class="py-2 px-3 rounded-xl text-xs sm:text-sm font-semibold transition-colors">Apply for Waiver</button>' +
      '</div>' +

      // Tab 1: Manual MFS / Bank + TrxID
      '<form id="zsaPayForm" class="space-y-4">' +
      // Reference code box
      '<div class="rounded-2xl border border-teal-200/80 dark:border-teal-400/20 bg-teal-50/70 dark:bg-teal-500/10 p-4 flex flex-wrap items-center justify-between gap-3">' +
      '<div>' +
      '<p class="text-[11px] font-bold uppercase tracking-wider text-teal-800 dark:text-teal-300">Payment Reference Code</p>' +
      '<p id="zsaRefCodeDisplay" class="font-mono text-lg font-bold text-slate-900 dark:text-white mt-0.5"></p>' +
      '<p class="text-xs text-slate-600 dark:text-slate-300 mt-0.5">Paste this code into your bKash / Nagad / Rocket Reference field.</p>' +
      '</div>' +
      '<button id="zsaCopyRefBtn" type="button" class="px-3.5 py-2 rounded-xl bg-white dark:bg-slate-800 border border-teal-300 dark:border-teal-400/30 text-xs font-semibold text-teal-800 dark:text-teal-200 hover:bg-teal-100 dark:hover:bg-teal-500/20 transition-colors">Copy</button>' +
      '</div>' +

      // Transfer charge notice banner
      '<div id="zsaChargeNotice" class="rounded-2xl border border-amber-300 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-500/10 px-4 py-3 text-xs sm:text-sm text-amber-900 dark:text-amber-200 leading-relaxed flex gap-2.5">' +
      '<i class="fas fa-circle-info mt-0.5 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true"></i>' +
      '<span id="zsaChargeNoticeText"></span>' +
      '</div>' +

      // Payment accounts list (from public.payment_settings)
      '<div id="zsaPaymentMethodsList" class="space-y-2"></div>' +

      // Submission fields
      '<div class="grid grid-cols-1 sm:grid-cols-2 gap-3">' +
      '<div><label for="zsaPayMethod" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Payment Method *</label>' +
      '<select id="zsaPayMethod" required class="w-full rounded-xl px-3.5 py-2.5 text-sm bg-slate-50 dark:bg-dark-900/60 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white">' +
      '<option value="bkash">bKash</option><option value="nagad">Nagad</option><option value="rocket">Rocket</option><option value="bank">Bank Transfer</option>' +
      '</select></div>' +
      '<div><label for="zsaSenderNumber" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Sender Number / Account *</label>' +
      '<input id="zsaSenderNumber" type="text" required maxlength="60" placeholder="e.g. 01XXXXXXXXX" class="w-full rounded-xl px-3.5 py-2.5 text-sm bg-slate-50 dark:bg-dark-900/60 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white"></div>' +
      '<div><label for="zsaTrxId" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Transaction ID (TrxID) *</label>' +
      '<input id="zsaTrxId" type="text" required maxlength="80" placeholder="e.g. BL74K92X1Q" class="w-full rounded-xl px-3.5 py-2.5 text-sm font-mono uppercase bg-slate-50 dark:bg-dark-900/60 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white"></div>' +
      '<div><label for="zsaAmountSent" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Amount Sent (BDT) *</label>' +
      '<input id="zsaAmountSent" type="number" min="0" step="0.01" required class="w-full rounded-xl px-3.5 py-2.5 text-sm bg-slate-50 dark:bg-dark-900/60 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white">' +
      '<p id="zsaAmountWarn" class="hidden text-[11px] text-amber-700 dark:text-amber-300 mt-1"></p></div>' +
      '</div>' +
      '<div><label for="zsaRefNote" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Reference / Note (optional)</label>' +
      '<input id="zsaRefNote" type="text" maxlength="200" class="w-full rounded-xl px-3.5 py-2.5 text-sm bg-slate-50 dark:bg-dark-900/60 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white"></div>' +
      '<label class="flex items-start gap-2.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">' +
      '<input id="zsaChargeAck" type="checkbox" required class="mt-0.5 rounded border-slate-300 text-primary focus:ring-primary">' +
      '<span>I have sent the full program fee plus any applicable transfer charge.</span></label>' +
      '<button id="zsaPaySubmitBtn" type="submit" class="w-full py-3 rounded-xl bg-gradient-to-r from-primary to-secondary text-white font-bold text-sm hover:opacity-95 transition-opacity disabled:opacity-60">Submit Payment for Verification</button>' +
      '</form>' +

      // Tab 2: Full Scholarship / Fee Waiver Application
      '<form id="zsaWaiverForm" class="hidden space-y-4">' +
      '<div class="grid grid-cols-1 sm:grid-cols-2 gap-3">' +
      '<div><label for="zsaWaiverName" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Full Name *</label><input id="zsaWaiverName" type="text" required minlength="2" maxlength="120" class="w-full rounded-xl px-3.5 py-2.5 text-sm bg-slate-50 dark:bg-dark-900/60 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white"></div>' +
      '<div><label for="zsaWaiverEmail" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Email</label><input id="zsaWaiverEmail" type="email" disabled class="w-full rounded-xl px-3.5 py-2.5 text-sm bg-slate-100 dark:bg-dark-900/30 border border-slate-200 dark:border-white/10 text-slate-500 cursor-not-allowed"></div>' +
      '<div><label for="zsaWaiverPhone" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Phone Number</label><input id="zsaWaiverPhone" type="tel" maxlength="40" class="w-full rounded-xl px-3.5 py-2.5 text-sm bg-slate-50 dark:bg-dark-900/60 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white"></div>' +
      '<div><label for="zsaWaiverInstitution" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Institution / Organization *</label><input id="zsaWaiverInstitution" type="text" required maxlength="160" placeholder="e.g. University of Rajshahi" class="w-full rounded-xl px-3.5 py-2.5 text-sm bg-slate-50 dark:bg-dark-900/60 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white"></div>' +
      '<div><label for="zsaWaiverStatus" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Academic Status *</label>' +
      '<select id="zsaWaiverStatus" required class="w-full rounded-xl px-3.5 py-2.5 text-sm bg-slate-50 dark:bg-dark-900/60 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white">' +
      '<option value="">Select status</option><option>Undergraduate</option><option>Graduate / Masters</option><option>PhD / Researcher</option><option>Faculty</option><option>Working Professional</option><option>Other</option>' +
      '</select></div>' +
      '<div><label for="zsaWaiverType" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Waiver Requested *</label>' +
      '<select id="zsaWaiverType" required class="w-full rounded-xl px-3.5 py-2.5 text-sm bg-slate-50 dark:bg-dark-900/60 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white">' +
      '<option value="full">Full Waiver</option><option value="partial">Partial Waiver</option>' +
      '</select></div>' +
      '</div>' +
      '<div><div class="flex justify-between items-center mb-1"><label for="zsaWaiverReason" class="text-xs font-semibold text-slate-700 dark:text-slate-300">Why do you need this fee waiver? *</label><span id="zsaReasonCounter" class="text-[11px] text-slate-500">0 / 30 min</span></div>' +
      '<textarea id="zsaWaiverReason" rows="3" required minlength="30" maxlength="2000" placeholder="Briefly describe your financial need or circumstances..." class="w-full rounded-xl px-3.5 py-2.5 text-sm bg-slate-50 dark:bg-dark-900/60 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white"></textarea></div>' +
      '<div><label for="zsaWaiverMotivation" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">How will you use the skills from this program? *</label>' +
      '<textarea id="zsaWaiverMotivation" rows="3" required minlength="15" maxlength="2000" placeholder="Share how you plan to apply these skills in your research, studies, or career..." class="w-full rounded-xl px-3.5 py-2.5 text-sm bg-slate-50 dark:bg-dark-900/60 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white"></textarea></div>' +
      '<div><label for="zsaWaiverDocUrl" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Supporting Document URL (optional)</label>' +
      '<input id="zsaWaiverDocUrl" type="url" placeholder="https://drive.google.com/..." class="w-full rounded-xl px-3.5 py-2.5 text-sm bg-slate-50 dark:bg-dark-900/60 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white">' +
      '<p class="text-[11px] text-slate-500 dark:text-slate-400 mt-1">Must start with <code>https://</code>. For Google Drive links, set sharing to &ldquo;Anyone with the link can view&rdquo;.</p></div>' +
      '<label class="flex items-start gap-2.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">' +
      '<input id="zsaWaiverDecl" type="checkbox" required class="mt-0.5 rounded border-slate-300 text-primary focus:ring-primary">' +
      '<span>I confirm that the information provided is accurate and understand that waiver approval is subject to review by ZSA.</span></label>' +
      '<button id="zsaWaiverSubmitBtn" type="submit" class="w-full py-3 rounded-xl bg-gradient-to-r from-primary to-secondary text-white font-bold text-sm hover:opacity-95 transition-opacity disabled:opacity-60">Submit Waiver Application</button>' +
      '</form>' +
      '</div>' +
      '</div></div>';

    document.body.appendChild(modal);

    $('zsaCheckoutClose').addEventListener('click', closeModal);
    modal.addEventListener('click', function (e) { if (e.target === modal) closeModal(); });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !modal.classList.contains('hidden')) closeModal();
    });

    $('zsaCopyRefBtn').addEventListener('click', function () {
      copyText(currentRefCode, $('zsaCopyRefBtn'));
    });

    modal.querySelectorAll('[data-checkout-tab]').forEach(function (btn) {
      btn.addEventListener('click', function () { setCheckoutTab(btn.dataset.checkoutTab); });
    });

    $('zsaAmountSent').addEventListener('input', function () {
      var warn = $('zsaAmountWarn');
      var amt = Number($('zsaAmountSent').value || 0);
      var fee = Number((activeProgram && activeProgram.fee_bdt) || 0);
      if (fee > 0 && amt > 0 && amt < fee) {
        warn.textContent = 'Entered amount is less than the program fee (' + formatBdt(fee) + ').';
        warn.classList.remove('hidden');
      } else {
        warn.classList.add('hidden');
      }
    });

    $('zsaTrxId').addEventListener('blur', function () {
      $('zsaTrxId').value = $('zsaTrxId').value.trim().toUpperCase();
    });

    $('zsaWaiverReason').addEventListener('input', function () {
      var len = $('zsaWaiverReason').value.trim().length;
      var counter = $('zsaReasonCounter');
      counter.textContent = len + ' / 30 min';
      counter.className = len >= 30 ? 'text-[11px] text-emerald-600 dark:text-emerald-400 font-semibold' : 'text-[11px] text-slate-500';
    });

    $('zsaFreeSubmitBtn').addEventListener('click', handleFreeEnroll);
    $('zsaPayForm').addEventListener('submit', handlePaidSubmit);
    $('zsaWaiverForm').addEventListener('submit', handleWaiverSubmit);

    return modal;
  }

  function showMessage(text, isError) {
    var el = $('zsaCheckoutMsg');
    if (!el) return;
    if (!text) {
      el.classList.add('hidden');
      el.textContent = '';
      return;
    }
    el.textContent = text;
    el.className = 'text-sm rounded-xl px-4 py-3 ' + (isError
      ? 'bg-red-50 dark:bg-red-500/10 text-red-600 dark:text-red-300 border border-red-200 dark:border-red-500/20'
      : 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/20');
  }

  function setCheckoutTab(tab) {
    activeCheckoutTab = tab;
    var isPay = tab === 'pay';
    $('zsaPayForm').classList.toggle('hidden', !isPay);
    $('zsaWaiverForm').classList.toggle('hidden', isPay);
    document.querySelectorAll('[data-checkout-tab]').forEach(function (btn) {
      var active = btn.dataset.checkoutTab === tab;
      btn.className = active
        ? 'py-2 px-3 rounded-xl text-xs sm:text-sm font-semibold bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
        : 'py-2 px-3 rounded-xl text-xs sm:text-sm font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white';
    });
    showMessage('');
  }

  function renderPaymentMethods(settings) {
    var container = $('zsaPaymentMethodsList');
    if (!container) return;
    var items = [];
    if (settings) {
      if (settings.bkash_number) items.push({ key: 'bkash', name: 'bKash', label: settings.bkash_label || 'Personal — Send Money', val: settings.bkash_number });
      if (settings.nagad_number) items.push({ key: 'nagad', name: 'Nagad', label: settings.nagad_label || 'Personal — Send Money', val: settings.nagad_number });
      if (settings.rocket_number) items.push({ key: 'rocket', name: 'Rocket', label: settings.rocket_label || 'Personal — Send Money', val: settings.rocket_number });
      if (settings.bank_details) items.push({ key: 'bank', name: 'Bank Transfer', label: 'Bank Account Details', val: settings.bank_details });
    }
    if (!items.length) {
      container.innerHTML =
        '<div class="rounded-2xl border border-dashed border-slate-300 dark:border-white/15 bg-slate-50/70 dark:bg-slate-800/40 px-4 py-3 text-xs sm:text-sm text-slate-600 dark:text-slate-300">' +
        'Payment details will be updated soon &mdash; please contact us to enroll, or apply for a scholarship waiver.' +
        '</div>';
      return;
    }
    container.innerHTML = '';
    items.forEach(function (item) {
      var card = document.createElement('div');
      card.className = 'rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50/80 dark:bg-slate-800/60 px-4 py-3 flex flex-wrap items-center justify-between gap-2';
      var left = document.createElement('div');
      left.className = 'min-w-0';
      left.innerHTML =
        '<p class="text-xs font-bold text-slate-900 dark:text-white">' + escapeHtml(item.name) +
        ' <span class="font-normal text-slate-500 dark:text-slate-400">· ' + escapeHtml(item.label) + '</span></p>' +
        '<p class="font-mono text-sm font-semibold text-primary mt-0.5 break-all">' + escapeHtml(item.val) + '</p>';
      var copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'px-3 py-1.5 rounded-lg border border-slate-300 dark:border-white/15 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-primary shrink-0';
      copyBtn.textContent = 'Copy Number';
      copyBtn.addEventListener('click', function () { copyText(item.val, copyBtn); });
      card.append(left, copyBtn);
      container.appendChild(card);
    });
  }

  function closeModal() {
    if (modalCountdownTimer) {
      clearInterval(modalCountdownTimer);
      modalCountdownTimer = null;
    }
    var modal = $('zsaCheckoutModal');
    if (modal) {
      modal.classList.add('hidden');
      modal.classList.remove('flex');
    }
  }

  async function openForProgram(program, defaultTab) {
    var session = global.ZSA && global.ZSA.auth && global.ZSA.auth.getSession();
    if (!session || !session.user) {
      if (global.ZSA && global.ZSA.auth) {
        global.ZSA.auth.openAuthModal('login');
        var msg = $('studentAuthMessage');
        if (msg) {
          msg.textContent = 'Please log in or create an account to enroll in ' + (program.title || 'this program') + '.';
          msg.className = 'text-sm rounded-lg px-3 py-2 bg-amber-50 dark:bg-amber-500/10 text-amber-800 dark:text-amber-200 border border-amber-200 dark:border-amber-500/20 mb-4';
        }
      }
      return;
    }

    var profile = (global.ZSA.auth.getProfile && global.ZSA.auth.getProfile()) || {};
    activeProgram = program;
    var isFree = String(program.tier || 'free').toLowerCase() === 'free';
    var enrollClosed = isExpired(program.enrollment_deadline);
    var waiverClosed = isExpired(program.waiver_deadline);
    var offerActive = Boolean(program.offer_deadline && !isExpired(program.offer_deadline) && program.offer_label);
    ensureModal();
    showMessage('');

    $('zsaCheckoutTitle').textContent = program.title || 'Program';
    $('zsaCheckoutTierKicker').textContent = isFree ? 'Free Program Enrollment' : 'Paid Program Checkout';
    $('zsaCheckoutFeeLine').textContent = isFree
      ? 'Free · Instant enrollment'
      : 'Program Fee: ' + formatBdt(program.fee_bdt) + (offerActive ? ' · ' + program.offer_label : '');

    var coverBox = $('zsaCheckoutCoverBox');
    if (coverBox) {
      if (program.cover_image_url && /^https?:\/\//i.test(program.cover_image_url)) {
        coverBox.innerHTML = '<img src="' + escapeHtml(program.cover_image_url) + '" alt="' + escapeHtml(program.title || 'Program cover') + '" class="block" style="width:100%;height:auto;max-height:280px;object-fit:contain;">';
        coverBox.classList.remove('hidden');
      } else {
        coverBox.innerHTML = '';
        coverBox.classList.add('hidden');
      }
    }

    var detailsBox = $('zsaCheckoutDetailsBox');
    if (detailsBox) {
      var fullSummary = String(program.short_summary || '').trim();
      var fullDesc = String(program.description || '').trim();
      var hlLines = String(program.highlights || '').split('\n').map(function (l) { return l.trim(); }).filter(Boolean);
      if (fullSummary || fullDesc || hlLines.length) {
        var dHtml = '';
        if (fullSummary) dHtml += '<p class="font-medium text-slate-800 dark:text-slate-100">' + escapeHtml(fullSummary) + '</p>';
        if (fullDesc && fullDesc !== fullSummary) dHtml += '<p class="whitespace-pre-line text-slate-600 dark:text-slate-300">' + escapeHtml(fullDesc) + '</p>';
        if (hlLines.length) {
          dHtml += '<ul class="list-disc pl-5 space-y-1 text-slate-600 dark:text-slate-300">' +
            hlLines.map(function (line) { return '<li>' + escapeHtml(line.replace(/^[-*•]\s*/, '')) + '</li>'; }).join('') +
            '</ul>';
        }
        detailsBox.innerHTML = dHtml;
        detailsBox.classList.remove('hidden');
      } else {
        detailsBox.innerHTML = '';
        detailsBox.classList.add('hidden');
      }
    }

    var freeGoogleBtn = $('zsaFreeGoogleFormBtn');
    if (freeGoogleBtn) {
      var extUrl = String(program.external_form_url || '').trim();
      if (isFree && /^https?:\/\//i.test(extUrl)) {
        freeGoogleBtn.href = extUrl;
        freeGoogleBtn.classList.remove('hidden');
      } else {
        freeGoogleBtn.classList.add('hidden');
      }
    }

    var schedBox = $('zsaCheckoutScheduleBox');
    if (schedBox) {
      schedBox.innerHTML = buildScheduleSummaryHtml(program, false) + buildCountdownBlockHtml(program, false);
      updateCountdownNodes(schedBox);
      if (modalCountdownTimer) clearInterval(modalCountdownTimer);
      if (schedBox.querySelector('[data-countdown-row]')) {
        modalCountdownTimer = setInterval(function () { updateCountdownNodes(schedBox); }, 1000);
      }
    }

    $('zsaFreePanel').classList.toggle('hidden', !isFree);
    $('zsaPaidPanel').classList.toggle('hidden', isFree);

    var freeBtn = $('zsaFreeSubmitBtn');
    if (freeBtn) {
      freeBtn.disabled = enrollClosed;
      freeBtn.textContent = enrollClosed ? 'Enrollment Closed' : 'Confirm Free Enrollment';
    }
    var payBtn = $('zsaPaySubmitBtn');
    if (payBtn) {
      payBtn.disabled = enrollClosed;
      payBtn.textContent = enrollClosed ? 'Enrollment Closed' : 'Submit Payment for Verification';
    }
    var waiverBtn = $('zsaWaiverSubmitBtn');
    if (waiverBtn) {
      waiverBtn.disabled = waiverClosed;
      waiverBtn.textContent = waiverClosed ? 'Waiver Closed' : 'Submit Waiver Application';
    }
    var waiverTabBtn = document.querySelector('[data-checkout-tab="waiver"]');
    if (waiverTabBtn) {
      waiverTabBtn.textContent = waiverClosed ? 'Waiver Closed' : 'Apply for Waiver';
    }

    if (isFree) {
      $('zsaFreeName').value = profile.full_name || (session.user.user_metadata && session.user.user_metadata.full_name) || '';
      $('zsaFreePhone').value = profile.phone || '';
    } else {
      currentRefCode = makeReferenceCode(program.program_code);
      $('zsaRefCodeDisplay').textContent = currentRefCode;
      $('zsaRefNote').value = currentRefCode;
      $('zsaAmountSent').value = Number(program.fee_bdt || 0) > 0 ? String(program.fee_bdt) : '';
      $('zsaAmountWarn').classList.add('hidden');
      $('zsaChargeAck').checked = false;

      $('zsaWaiverName').value = profile.full_name || '';
      $('zsaWaiverEmail').value = session.user.email || '';
      $('zsaWaiverPhone').value = profile.phone || '';
      $('zsaWaiverInstitution').value = profile.institution || '';
      $('zsaWaiverReason').value = '';
      $('zsaWaiverMotivation').value = '';
      $('zsaWaiverDocUrl').value = '';
      $('zsaWaiverDecl').checked = false;
      $('zsaReasonCounter').textContent = '0 / 30 min';

      var settings = cachedSettings || (await loadPaymentSettings());
      $('zsaChargeNoticeText').textContent = (settings && settings.charge_notice) || DEFAULT_CHARGE_NOTICE;
      renderPaymentMethods(settings);
      setCheckoutTab(defaultTab === 'waiver' ? 'waiver' : 'pay');
    }

    var modal = $('zsaCheckoutModal');
    modal.classList.remove('hidden');
    modal.classList.add('flex');
  }

  async function handleFreeEnroll() {
    if (!activeProgram) return;
    var btn = $('zsaFreeSubmitBtn');
    var name = $('zsaFreeName').value.trim();
    var phone = $('zsaFreePhone').value.trim();
    btn.disabled = true;
    btn.textContent = 'Enrolling…';
    showMessage('');
    try {
      var client = await getAuthClient();
      var res = await client.rpc('enroll_free_program', {
        p_program_id: activeProgram.slug || activeProgram.id,
        p_student_name: name,
        p_student_phone: phone,
      });
      if (res.error) throw res.error;
      var row = res.data;
      showMessage('Approved / Enrolled! Reference Code: ' + (row && row.reference_code ? row.reference_code : 'Confirmed') + '. View it anytime in My Enrollments.', false);

      // Non-blocking hook for Part 2 confirmation email (ignore 404/unavailable cleanly).
      try {
        var session = global.ZSA.auth.getSession();
        if (session && session.access_token && row && row.id) {
          fetch('/api/payments/notify-free-enrollment', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: 'Bearer ' + session.access_token,
            },
            body: JSON.stringify({ payment_id: row.id }),
          }).catch(function () {});
        }
      } catch (_) {}
    } catch (err) {
      showMessage((err && err.message) || 'Could not complete enrollment.', true);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Confirm Free Enrollment';
    }
  }

  async function handlePaidSubmit(event) {
    event.preventDefault();
    if (!activeProgram) return;
    var session = global.ZSA.auth.getSession();
    var profile = (global.ZSA.auth.getProfile && global.ZSA.auth.getProfile()) || {};
    var trxId = $('zsaTrxId').value.trim().toUpperCase();
    var sender = $('zsaSenderNumber').value.trim();
    var amount = Number($('zsaAmountSent').value || 0);
    var method = $('zsaPayMethod').value;
    var refNote = $('zsaRefNote').value.trim();
    var ack = $('zsaChargeAck').checked;

    if (!sender || !trxId) return showMessage('Please enter your sender number and Transaction ID (TrxID).', true);
    if (!ack) return showMessage('Please confirm that you included the full fee plus any applicable transfer charge.', true);

    var btn = $('zsaPaySubmitBtn');
    btn.disabled = true;
    btn.textContent = 'Submitting…';
    showMessage('');
    try {
      var client = await getAuthClient();
      var res = await client.from('payments').insert({
        user_id: session.user.id,
        student_name: profile.full_name || (session.user.user_metadata && session.user.user_metadata.full_name) || session.user.email,
        student_email: session.user.email,
        student_phone: profile.phone || null,
        program_id: activeProgram.slug || activeProgram.id,
        program_title: activeProgram.title,
        program_tier: 'paid',
        program_fee_bdt: Number(activeProgram.fee_bdt || 0),
        payment_method: method,
        sender_number: sender,
        trx_id: trxId,
        amount_bdt: amount,
        charge_acknowledged: ack,
        reference_code: currentRefCode,
        reference_note: refNote || currentRefCode,
        status: 'pending',
      });
      if (res.error) {
        if (res.error.code === '23505' || /idx_payments_unique_trx|duplicate key/i.test(res.error.message || '')) {
          throw new Error('This Transaction ID (TrxID) has already been submitted for this payment method. Please check your TrxID.');
        }
        throw res.error;
      }
      showMessage('Payment submitted for verification (Ref: ' + currentRefCode + '). You will receive an email at ' + session.user.email + ' once reviewed.', false);
      $('zsaPayForm').reset();
    } catch (err) {
      showMessage((err && err.message) || 'Could not submit payment.', true);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Submit Payment for Verification';
    }
  }

  async function handleWaiverSubmit(event) {
    event.preventDefault();
    if (!activeProgram) return;
    var session = global.ZSA.auth.getSession();
    var fullName = $('zsaWaiverName').value.trim();
    var phone = $('zsaWaiverPhone').value.trim();
    var institution = $('zsaWaiverInstitution').value.trim();
    var academicStatus = $('zsaWaiverStatus').value;
    var waiverType = $('zsaWaiverType').value;
    var reason = $('zsaWaiverReason').value.trim();
    var motivation = $('zsaWaiverMotivation').value.trim();
    var docUrl = $('zsaWaiverDocUrl').value.trim();
    var decl = $('zsaWaiverDecl').checked;

    if (reason.length < 30) return showMessage('Please explain why you need this waiver (at least 30 characters).', true);
    if (motivation.length < 15) return showMessage('Please describe how you will use the skills from this program.', true);
    if (docUrl && !/^https:\/\/\S+/i.test(docUrl)) return showMessage('Supporting document URL must start with https://', true);
    if (!decl) return showMessage('Please confirm the honesty declaration checkbox.', true);

    var btn = $('zsaWaiverSubmitBtn');
    btn.disabled = true;
    btn.textContent = 'Submitting…';
    showMessage('');
    try {
      var client = await getAuthClient();
      var res = await client.from('payments').insert({
        user_id: session.user.id,
        student_name: fullName,
        student_email: session.user.email,
        student_phone: phone || null,
        program_id: activeProgram.slug || activeProgram.id,
        program_title: activeProgram.title,
        program_tier: 'paid',
        program_fee_bdt: Number(activeProgram.fee_bdt || 0),
        payment_method: 'waiver',
        amount_bdt: 0,
        charge_acknowledged: false,
        reference_code: currentRefCode,
        waiver_type: waiverType,
        institution: institution,
        academic_status: academicStatus,
        waiver_reason: reason,
        waiver_motivation: motivation,
        supporting_doc_url: docUrl || null,
        waiver_declaration: decl,
        status: 'pending',
      });
      if (res.error) throw res.error;
      showMessage('Application submitted for review. You will receive an email at ' + session.user.email + ' once reviewed.', false);
      $('zsaWaiverForm').reset();
      $('zsaReasonCounter').textContent = '0 / 30 min';
    } catch (err) {
      showMessage((err && err.message) || 'Could not submit waiver application.', true);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Submit Waiver Application';
    }
  }

  async function getMyEnrollments() {
    var session = global.ZSA && global.ZSA.auth && global.ZSA.auth.getSession();
    if (!session || !session.user) return [];
    var client = await getAuthClient();
    var res = await client
      .from('payments')
      .select('id, program_id, program_title, program_tier, program_fee_bdt, payment_method, sender_number, trx_id, amount_bdt, reference_code, waiver_type, institution, academic_status, waiver_reason, waiver_motivation, supporting_doc_url, status, approved_waiver_type, admin_note, reviewed_at, access_expires_at, created_at')
      .eq('user_id', session.user.id)
      .order('created_at', { ascending: false });
    if (res.error) throw res.error;
    return res.data || [];
  }

  var CORE_TRACK_SLUGS = {
    'biological-sciences': 'Biological Sciences',
    'bioinformatics-data': 'Bioinformatics & Data',
    'programming-tech': 'Programming & Tech',
    'ai-research-vibe-coding': 'AI-Powered Research & Coding',
    'ielts-preparation': 'IELTS Preparation',
    'scholarship-guidance': 'Scholarship & Guidance',
    'training-workshops': 'Free Seminars & Workshops',
    'free-seminar': 'Free Seminar',
    'custom-training': 'Custom Training',
  };
  var activeCategoryFilter = '';
  var activeLifecycleFilter = 'all'; // 'all' | 'current' | 'coming_soon' | 'previous'

  function getProgramLifecycle(prog) {
    var today = new Date();
    today.setHours(0, 0, 0, 0);
    if (prog.end_date) {
      var endD = new Date(String(prog.end_date).slice(0, 10) + 'T23:59:59');
      if (!isNaN(endD.getTime()) && endD.getTime() < today.getTime()) return 'previous';
    }
    var hasOpenDeadline = Boolean(prog.enrollment_deadline && !isExpired(prog.enrollment_deadline));
    if (hasOpenDeadline) return 'current';
    if (prog.start_date) {
      var startD = new Date(String(prog.start_date).slice(0, 10) + 'T00:00:00');
      if (!isNaN(startD.getTime()) && startD.getTime() > today.getTime()) return 'coming_soon';
    }
    return 'current';
  }

  function isRealProgram(prog) {
    return Boolean(prog && prog.slug && !Object.prototype.hasOwnProperty.call(CORE_TRACK_SLUGS, prog.slug));
  }

  var CORE_TRACK_GROUPS = {
    'Molecular Biology & Bioinformatics': ['molecular biology & bioinformatics', 'biological sciences', 'bioinformatics & data'],
    'Research Methodology & Data Analysis': ['research methodology & data analysis', 'bioinformatics & data'],
    'AI & Programming': ['ai & programming', 'programming & tech', 'ai-powered research & coding', 'ai-powered research & vibe coding'],
    'IELTS & Higher Studies': ['ielts & higher studies', 'ielts preparation', 'scholarship & guidance', 'scholarship guidance'],
    'Free Seminar': ['free seminar', 'free_seminar', 'free seminars & workshops'],
    'Free Seminars & Workshops': ['free seminar', 'free_seminar', 'free seminars & workshops', 'workshop', 'training & workshops'],
  };

  function normalizeCategoryName(cat) {
    var raw = String(cat || '').trim().toLowerCase();
    if (raw === 'biological sciences') return 'Biological Sciences';
    if (raw === 'bioinformatics & data') return 'Bioinformatics & Data';
    if (raw === 'molecular biology & bioinformatics') return 'Molecular Biology & Bioinformatics';
    if (raw === 'research methodology & data analysis') return 'Research Methodology & Data Analysis';
    if (raw === 'programming & tech') return 'Programming & Tech';
    if (raw === 'ai & programming') return 'AI & Programming';
    if (raw === 'ai-powered research & coding' || raw === 'ai-powered research & vibe coding') return 'AI-Powered Research & Coding';
    if (raw === 'scholarship & guidance' || raw === 'scholarship guidance') return 'Scholarship & Guidance';
    if (raw === 'ielts & higher studies') return 'IELTS & Higher Studies';
    if (raw === 'free seminar' || raw === 'free_seminar') return 'Free Seminar';
    if (raw === 'free seminars & workshops' || raw === 'workshop' || raw === 'training & workshops') return 'Free Seminars & Workshops';
    if (raw === 'ielts preparation') return 'IELTS Preparation';
    if (raw === 'custom training') return 'Custom Training';
    return String(cat || '').trim();
  }

  function getRealPrograms(categoryLabel) {
    var list = cachedPrograms.filter(isRealProgram);
    if (!categoryLabel) return list;
    var group = CORE_TRACK_GROUPS[categoryLabel];
    if (Array.isArray(group)) {
      return list.filter(function (p) {
        return group.indexOf(String(p.category || '').trim().toLowerCase()) !== -1 ||
               group.indexOf(normalizeCategoryName(p.category).toLowerCase()) !== -1;
      });
    }
    var target = normalizeCategoryName(categoryLabel);
    return list.filter(function (p) { return normalizeCategoryName(p.category) === target; });
  }

  function buildProgramCard(prog, opts) {
    var inModal = Boolean(opts && opts.inModal);
    var isFree = String(prog.tier || 'free').toLowerCase() === 'free';
    var enrollClosed = isExpired(prog.enrollment_deadline);
    var offerActive = Boolean(prog.offer_deadline && !isExpired(prog.offer_deadline) && prog.offer_label);
    var catLabel = normalizeCategoryName(prog.category);

    var card = document.createElement('article');
    card.className = 'rounded-2xl border border-slate-200/80 dark:border-white/10 bg-white/90 dark:bg-slate-800/80 backdrop-blur-md p-5 sm:p-6 shadow-md flex flex-col justify-between gap-4';

    var top = document.createElement('div');
    top.className = 'space-y-3';
    if (prog.cover_image_url && /^https?:\/\//i.test(prog.cover_image_url)) {
      var imgWrap = document.createElement('div');
      imgWrap.className = 'rounded-xl overflow-hidden border border-slate-200/70 dark:border-white/10 bg-slate-50 dark:bg-slate-900 flex items-center justify-center';
      var img = document.createElement('img');
      img.src = prog.cover_image_url;
      img.alt = prog.title || 'Program cover';
      img.loading = 'lazy';
      img.className = 'block';
      img.style.width = '100%';
      img.style.height = 'auto';
      img.style.maxHeight = inModal ? '240px' : '220px';
      img.style.objectFit = 'contain';
      imgWrap.appendChild(img);
      top.appendChild(imgWrap);
    }

    var pills = document.createElement('div');
    pills.className = 'flex flex-wrap items-center gap-1.5';
    if (catLabel && !/^(course|paid_course)$/i.test(catLabel)) {
      var cp = document.createElement('span');
      cp.className = 'inline-flex items-center px-2.5 py-0.5 rounded-full bg-slate-100 dark:bg-slate-700/80 text-slate-700 dark:text-slate-200 text-[10px] font-semibold';
      cp.textContent = catLabel;
      pills.appendChild(cp);
    }
    var tierPill = document.createElement('span');
    tierPill.className = isFree
      ? 'inline-flex items-center px-2.5 py-0.5 rounded-full bg-teal-500/15 text-teal-800 dark:text-teal-300 text-[10.5px] font-bold uppercase'
      : 'inline-flex items-center px-2.5 py-0.5 rounded-full bg-amber-500/15 text-amber-800 dark:text-amber-300 text-[10.5px] font-bold uppercase';
    tierPill.textContent = isFree ? 'FREE' : formatBdt(prog.fee_bdt);
    pills.appendChild(tierPill);

    if (prog.course_mode === 'recorded' || prog.course_mode === 'hybrid') {
      var mp = document.createElement('span');
      mp.className = 'inline-flex items-center px-2 py-0.5 rounded-full bg-primary/15 text-primary text-[10px] font-bold uppercase';
      mp.textContent = prog.course_mode === 'recorded' ? 'Recorded' : 'Hybrid';
      pills.appendChild(mp);
    }
    if (offerActive) {
      var op = document.createElement('span');
      op.className = 'inline-flex items-center px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-700 dark:text-rose-300 text-[10px] font-bold uppercase';
      op.textContent = prog.offer_label;
      pills.appendChild(op);
    }
    top.appendChild(pills);

    var h4 = document.createElement('h4');
    h4.className = 'text-lg font-heading font-bold text-slate-900 dark:text-white leading-snug';
    h4.textContent = prog.title || 'Program';
    top.appendChild(h4);

    var descText = String(prog.short_summary || prog.description || '').trim();
    var extraDesc = String(prog.description || '').trim();
    var hlLines = String(prog.highlights || '').split('\n').map(function (l) { return l.trim(); }).filter(Boolean);
    if (descText) {
      var descWrap = document.createElement('div');
      descWrap.className = 'space-y-1.5';
      var dp = document.createElement('p');
      dp.className = 'text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed whitespace-pre-line ' + (!inModal && descText.length > 130 ? 'line-clamp-3' : '');
      dp.textContent = descText;
      descWrap.appendChild(dp);

      if (inModal) {
        if (extraDesc && extraDesc !== descText) {
          var fullD = document.createElement('p');
          fullD.className = 'text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed whitespace-pre-line';
          fullD.textContent = extraDesc;
          descWrap.appendChild(fullD);
        }
        if (hlLines.length) {
          var ul = document.createElement('ul');
          ul.className = 'list-disc pl-5 space-y-1 text-xs text-slate-600 dark:text-slate-300';
          hlLines.forEach(function (line) {
            var li = document.createElement('li');
            li.textContent = line.replace(/^[-*•]\s*/, '');
            ul.appendChild(li);
          });
          descWrap.appendChild(ul);
        }
      } else {
        var hasMore = descText.length > 130 || (extraDesc && extraDesc !== descText);
        if (hasMore) {
          var fullExtraEl = null;
          if (extraDesc && extraDesc !== descText) {
            fullExtraEl = document.createElement('p');
            fullExtraEl.className = 'hidden text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed whitespace-pre-line pt-1';
            fullExtraEl.textContent = extraDesc;
            descWrap.appendChild(fullExtraEl);
          }
          var moreBtn = document.createElement('button');
          moreBtn.type = 'button';
          moreBtn.className = 'text-xs font-semibold text-primary hover:underline inline-flex items-center gap-1';
          moreBtn.textContent = 'Read More / Details';
          moreBtn.addEventListener('click', function () {
            var expanded = moreBtn.dataset.expanded === '1';
            moreBtn.dataset.expanded = expanded ? '0' : '1';
            dp.classList.toggle('line-clamp-3', expanded && descText.length > 130);
            if (fullExtraEl) fullExtraEl.classList.toggle('hidden', expanded);
            moreBtn.textContent = expanded ? 'Read More / Details' : 'Show Less';
          });
          descWrap.appendChild(moreBtn);
        }
      }
      top.appendChild(descWrap);
    }

    var schedHtml = buildScheduleSummaryHtml(prog, true) + buildCountdownBlockHtml(prog, true);
    if (schedHtml) {
      var sw = document.createElement('div');
      sw.innerHTML = schedHtml;
      top.appendChild(sw);
    }

    var footer = document.createElement('div');
    footer.className = 'pt-3 border-t border-slate-200/80 dark:border-white/10 flex flex-wrap items-center justify-between gap-2';
    var codeSpan = document.createElement('span');
    codeSpan.className = 'text-[11px] font-mono text-slate-500';
    codeSpan.textContent = prog.program_code || '';

    var btns = document.createElement('div');
    btns.className = 'flex flex-wrap items-center gap-1.5';
    if ((prog.course_mode === 'recorded' || prog.course_mode === 'hybrid') && global.ZSA && global.ZSA.coursePlayer) {
      var prevBtn = document.createElement('button');
      prevBtn.type = 'button';
      prevBtn.className = 'px-3 py-1.5 rounded-full border border-slate-300 dark:border-white/15 text-xs font-semibold hover:border-primary';
      prevBtn.textContent = 'Preview';
      prevBtn.addEventListener('click', function () {
        closeCategoryModal();
        global.ZSA.coursePlayer.openCourse(prog, null);
      });
      btns.appendChild(prevBtn);
    }
    var actBtn = document.createElement('button');
    actBtn.type = 'button';
    actBtn.disabled = enrollClosed;
    actBtn.className = enrollClosed
      ? 'px-4 py-1.5 rounded-full bg-slate-200 dark:bg-slate-700 text-slate-500 text-xs font-semibold'
      : 'px-4 py-1.5 rounded-full bg-gradient-to-r from-primary to-secondary text-white text-xs font-bold hover:opacity-95 transition-opacity';
    actBtn.textContent = enrollClosed ? 'Closed' : (isFree ? 'Register Free' : 'Enroll Now');
    actBtn.addEventListener('click', function () {
      closeCategoryModal();
      openForProgram(prog, 'pay');
    });
    btns.appendChild(actBtn);

    footer.append(codeSpan, btns);
    card.append(top, footer);
    return card;
  }

  var activeCatModalLabel = '';
  var activeCatModalTab = 'current';
  var catModalTimer = null;

  function closeCategoryModal() {
    if (catModalTimer) {
      clearInterval(catModalTimer);
      catModalTimer = null;
    }
    var m = $('zsaCategoryModal');
    if (m) {
      m.classList.add('hidden');
      m.classList.remove('flex');
      document.body.classList.remove('overflow-hidden');
    }
  }

  function ensureCategoryModal() {
    if ($('zsaCategoryModal')) return $('zsaCategoryModal');
    var modal = document.createElement('div');
    modal.id = 'zsaCategoryModal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', 'zsaCatModalTitle');
    modal.className = 'fixed inset-0 z-[135] hidden items-center justify-center bg-black/65 backdrop-blur-sm p-3 sm:p-5 overflow-y-auto';
    modal.innerHTML =
      '<div class="relative w-full max-w-4xl my-auto rounded-3xl border border-slate-200/80 dark:border-white/10 bg-white/95 dark:bg-slate-900/95 backdrop-blur-xl shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">' +
      '<div class="flex items-start justify-between gap-4 px-5 sm:px-7 pt-5 pb-4 border-b border-slate-200/80 dark:border-white/10 shrink-0">' +
      '<div class="min-w-0">' +
      '<p class="text-[11px] font-bold tracking-[0.16em] uppercase text-primary mb-1">Program Category</p>' +
      '<h3 id="zsaCatModalTitle" class="text-xl sm:text-2xl font-heading font-bold text-slate-900 dark:text-white leading-snug">Programs</h3>' +
      '<p id="zsaCatModalSub" class="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-0.5"></p>' +
      '</div>' +
      '<button id="zsaCatModalClose" type="button" aria-label="Close category modal" class="w-9 h-9 shrink-0 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-200 hover:text-red-500 transition-colors"><i class="fas fa-times"></i></button>' +
      '</div>' +
      '<div class="px-5 sm:px-7 pt-4 shrink-0 flex flex-wrap gap-2" role="tablist" aria-label="Category program status">' +
      '<button type="button" data-cat-modal-tab="current" class="px-4 py-1.5 rounded-full text-xs font-bold bg-primary text-white border border-primary">Current (0)</button>' +
      '<button type="button" data-cat-modal-tab="coming_soon" class="px-4 py-1.5 rounded-full text-xs font-semibold border border-slate-300 dark:border-white/15">Coming Soon (0)</button>' +
      '<button type="button" data-cat-modal-tab="previous" class="px-4 py-1.5 rounded-full text-xs font-semibold border border-slate-300 dark:border-white/15">Previous (0)</button>' +
      '</div>' +
      '<div id="zsaCatModalGrid" class="p-5 sm:p-7 overflow-y-auto grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-5"></div>' +
      '</div>';
    document.body.appendChild(modal);

    $('zsaCatModalClose').addEventListener('click', closeCategoryModal);
    modal.addEventListener('click', function (e) { if (e.target === modal) closeCategoryModal(); });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !modal.classList.contains('hidden')) closeCategoryModal();
    });
    modal.querySelectorAll('[data-cat-modal-tab]').forEach(function (tab) {
      tab.addEventListener('click', function () {
        activeCatModalTab = tab.dataset.catModalTab;
        renderCategoryModalContent();
      });
    });
    return modal;
  }

  function renderCategoryModalContent() {
    var modal = ensureCategoryModal();
    var grid = $('zsaCatModalGrid');
    var catList = getRealPrograms(activeCatModalLabel);
    var counts = { current: 0, coming_soon: 0, previous: 0 };
    catList.forEach(function (p) {
      var lc = getProgramLifecycle(p);
      counts[lc] = (counts[lc] || 0) + 1;
    });

    var labels = { current: 'Current', coming_soon: 'Coming Soon', previous: 'Previous' };
    modal.querySelectorAll('[data-cat-modal-tab]').forEach(function (tab) {
      var k = tab.dataset.catModalTab;
      tab.textContent = labels[k] + ' (' + (counts[k] || 0) + ')';
      tab.className = k === activeCatModalTab
        ? 'px-4 py-1.5 rounded-full text-xs font-bold bg-primary text-white border border-primary'
        : 'px-4 py-1.5 rounded-full text-xs font-semibold border border-slate-300 dark:border-white/15 text-slate-700 dark:text-slate-300 hover:border-primary';
    });

    var filtered = catList.filter(function (p) { return getProgramLifecycle(p) === activeCatModalTab; });
    grid.innerHTML = '';
    if (!filtered.length) {
      grid.innerHTML =
        '<div class="col-span-full rounded-3xl border border-dashed border-slate-300 dark:border-white/15 bg-slate-50/70 dark:bg-slate-800/45 p-8 text-center">' +
        '<p class="font-semibold text-slate-700 dark:text-slate-200">No ' + escapeHtml(labels[activeCatModalTab].toLowerCase()) + ' programs in ' + escapeHtml(activeCatModalLabel) + ' yet.</p>' +
        '<p class="text-xs text-slate-500 dark:text-slate-400 mt-1">Switch tabs above or check back soon for upcoming cohorts.</p>' +
        '</div>';
      return;
    }
    filtered.forEach(function (prog) {
      grid.appendChild(buildProgramCard(prog, { inModal: true }));
    });
    updateCountdownNodes(grid);
    if (catModalTimer) clearInterval(catModalTimer);
    if (grid.querySelector('[data-countdown-row]')) {
      catModalTimer = setInterval(function () { updateCountdownNodes(grid); }, 1000);
    }
  }

  function openCategoryModal(catLabel, initialTab) {
    activeCatModalLabel = catLabel || 'Programs';
    var catList = getRealPrograms(activeCatModalLabel);
    var hasCurrent = catList.some(function (p) { return getProgramLifecycle(p) === 'current'; });
    var hasSoon = catList.some(function (p) { return getProgramLifecycle(p) === 'coming_soon'; });
    activeCatModalTab = initialTab || (hasCurrent ? 'current' : hasSoon ? 'coming_soon' : 'current');

    var modal = ensureCategoryModal();
    $('zsaCatModalTitle').textContent = activeCatModalLabel;
    $('zsaCatModalSub').textContent = catList.length === 0
      ? 'No published programs in this category yet.'
      : catList.length + ' published program' + (catList.length === 1 ? '' : 's') + ' available to explore.';
    renderCategoryModalContent();
    modal.classList.remove('hidden');
    modal.classList.add('flex');
    document.body.classList.add('overflow-hidden');
  }

  function openCategoryModalBySlug(slug) {
    var cat = CORE_TRACK_SLUGS[slug] || '';
    openCategoryModal(cat || 'Programs');
  }

  function renderActiveProgramsShowcase(categoryFilter, lifecycleFilter) {
    if (categoryFilter !== undefined) activeCategoryFilter = categoryFilter || '';
    if (lifecycleFilter !== undefined) activeLifecycleFilter = lifecycleFilter || 'all';
    var grid = $('activeProgramsGrid');
    var chip = $('activeCategoryChip');
    var showAllBtn = $('activeShowAllBtn');
    var subtitle = $('activeShowcaseSubtitle');
    if (!grid) return;

    var catList = getRealPrograms(activeCategoryFilter);
    var counts = { all: catList.length, current: 0, coming_soon: 0, previous: 0 };
    catList.forEach(function (p) {
      var lc = getProgramLifecycle(p);
      counts[lc] = (counts[lc] || 0) + 1;
    });

    var labels = { all: 'All', current: 'Current', coming_soon: 'Coming Soon', previous: 'Previous' };
    document.querySelectorAll('[data-lifecycle-tab]').forEach(function (tab) {
      var k = tab.dataset.lifecycleTab;
      tab.textContent = labels[k] + ' (' + (counts[k] || 0) + ')';
      tab.className = k === activeLifecycleFilter
        ? 'px-4 py-1.5 rounded-full text-xs font-bold bg-primary text-white border border-primary'
        : 'px-4 py-1.5 rounded-full text-xs font-semibold border border-slate-300 dark:border-white/15 text-slate-700 dark:text-slate-300 hover:border-primary';
    });

    var list = activeLifecycleFilter === 'all'
      ? catList
      : catList.filter(function (p) { return getProgramLifecycle(p) === activeLifecycleFilter; });

    if (chip) {
      if (activeCategoryFilter) {
        chip.textContent = activeCategoryFilter;
        chip.classList.remove('hidden');
      } else {
        chip.classList.add('hidden');
      }
    }
    if (showAllBtn) showAllBtn.classList.toggle('hidden', !activeCategoryFilter);
    if (subtitle) {
      subtitle.textContent = activeCategoryFilter
        ? 'Showing ' + labels[activeLifecycleFilter].toLowerCase() + ' programs under ' + activeCategoryFilter + '.'
        : 'Browse current, coming soon, and previous programs published from our academy registry.';
    }

    grid.innerHTML = '';
    if (!list.length) {
      var emptyMsg = activeLifecycleFilter === 'coming_soon'
        ? 'No upcoming programs scheduled' + (activeCategoryFilter ? ' in ' + activeCategoryFilter : '') + ' yet.'
        : activeLifecycleFilter === 'previous'
          ? 'No previous completed programs' + (activeCategoryFilter ? ' in ' + activeCategoryFilter : '') + ' yet.'
          : activeCategoryFilter
            ? 'No active programs in ' + activeCategoryFilter + ' yet.'
            : 'No live courses published yet.';
      grid.innerHTML =
        '<div class="col-span-full rounded-3xl border border-dashed border-slate-300 dark:border-white/15 bg-white/55 dark:bg-slate-800/45 p-8 text-center">' +
        '<p class="font-semibold text-slate-700 dark:text-slate-200">' + escapeHtml(emptyMsg) + '</p>' +
        '<p class="text-xs text-slate-500 dark:text-slate-400 mt-1">Switch tabs above or check back soon for new cohorts.</p>' +
        '</div>';
      return;
    }

    list.forEach(function (prog) {
      grid.appendChild(buildProgramCard(prog, { inModal: false }));
    });
    startCardCountdowns();
  }

  function filterShowcaseBySlug(slug) {
    openCategoryModalBySlug(slug);
  }

  function enhanceProgramCards() {
    var grid = $('programGrid');
    if (!grid) return;
    Array.prototype.forEach.call(grid.children, function (card) {
      var titleEl = card.querySelector('h3');
      if (!titleEl || card.querySelector('[data-zsa-enroll-bar]')) return;
      var title = titleEl.textContent.trim();
      var slug = card.dataset.programSlug || SLUG_BY_TITLE[title];
      if (!slug) return;
      var catLabel = CORE_TRACK_SLUGS[slug] || title;
      var matching = getRealPrograms(catLabel);
      var count = matching.length;
      var isSeminar = slug === 'free-seminar';

      var bar = document.createElement('div');
      bar.dataset.zsaEnrollBar = '1';
      bar.className = 'mt-5 pt-4 border-t border-slate-200/80 dark:border-white/10 flex flex-wrap items-center justify-between gap-2';

      var badge = document.createElement('span');
      if (count === 0) {
        badge.className = 'inline-flex items-center px-2.5 py-0.5 rounded-full bg-slate-200/80 dark:bg-slate-700/80 text-slate-600 dark:text-slate-300 text-[11px] font-semibold';
        badge.textContent = 'Coming Soon';
      } else {
        badge.className = 'inline-flex items-center px-2.5 py-0.5 rounded-full bg-teal-500/15 text-teal-800 dark:text-teal-300 text-[11px] font-bold';
        badge.textContent = isSeminar
          ? (count === 1 ? '1 Seminar Available' : count + ' Seminars')
          : (count === 1 ? '1 Course Available' : count + ' Programs Available');
      }

      var viewBtn = document.createElement('button');
      viewBtn.type = 'button';
      viewBtn.className = count > 0
        ? 'px-3.5 py-1.5 rounded-full bg-gradient-to-r from-primary to-secondary text-white text-xs font-semibold hover:opacity-95 transition-opacity'
        : 'px-3.5 py-1.5 rounded-full border border-slate-300 dark:border-white/15 text-slate-600 dark:text-slate-300 text-xs font-semibold hover:border-primary';
      viewBtn.textContent = count > 0 ? 'View Programs →' : 'Explore';
      viewBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        openCategoryModalBySlug(slug);
      });

      bar.append(badge, viewBtn);
      card.appendChild(bar);
    });
    renderActiveProgramsShowcase('', 'all');
    var showAllBtn = $('activeShowAllBtn');
    if (showAllBtn && !showAllBtn.dataset.bound) {
      showAllBtn.dataset.bound = '1';
      showAllBtn.addEventListener('click', function () { renderActiveProgramsShowcase('', 'all'); });
    }
    document.querySelectorAll('[data-lifecycle-tab]').forEach(function (tab) {
      if (tab.dataset.bound) return;
      tab.dataset.bound = '1';
      tab.addEventListener('click', function () {
        renderActiveProgramsShowcase(undefined, tab.dataset.lifecycleTab);
      });
    });
  }

  async function init() {
    await Promise.all([loadPrograms(), loadPaymentSettings()]);
    enhanceProgramCards();
  }

  global.ZSA = global.ZSA || {};
  global.ZSA.checkout = {
    openForProgram: openForProgram,
    openCategoryModal: openCategoryModal,
    openCategoryModalBySlug: openCategoryModalBySlug,
    getMyEnrollments: getMyEnrollments,
    loadPrograms: loadPrograms,
    loadPaymentSettings: loadPaymentSettings,
    filterShowcaseBySlug: filterShowcaseBySlug,
    renderActiveProgramsShowcase: renderActiveProgramsShowcase,
    formatBdt: formatBdt,
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})(typeof window !== 'undefined' ? window : globalThis);
