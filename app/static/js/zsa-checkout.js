(function (global) {
  'use strict';

  var cachedPrograms = [];
  var cachedSettings = null;
  var activeProgram = null;
  var currentRefCode = '';
  var activeCheckoutTab = 'pay'; // 'pay' | 'waiver'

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
      '<div id="zsaCheckoutMsg" class="hidden text-sm rounded-xl px-4 py-3" role="status" aria-live="polite"></div>' +

      // Free program quick panel
      '<div id="zsaFreePanel" class="hidden space-y-4">' +
      '<p class="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">This is a free ZSA program. Click below to enroll instantly and add it to your Dashboard under <strong>My Enrollments</strong>.</p>' +
      '<div class="grid grid-cols-1 sm:grid-cols-2 gap-3">' +
      '<div><label for="zsaFreeName" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Full Name</label><input id="zsaFreeName" type="text" required class="w-full rounded-xl px-3.5 py-2.5 text-sm bg-slate-50 dark:bg-dark-900/60 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white"></div>' +
      '<div><label for="zsaFreePhone" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Phone (optional)</label><input id="zsaFreePhone" type="tel" class="w-full rounded-xl px-3.5 py-2.5 text-sm bg-slate-50 dark:bg-dark-900/60 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white" placeholder="+880 1XXX-XXXXXX"></div>' +
      '</div>' +
      '<button id="zsaFreeSubmitBtn" type="button" class="w-full py-3 rounded-xl bg-gradient-to-r from-primary to-secondary text-white font-bold text-sm hover:opacity-95 transition-opacity disabled:opacity-60">Confirm Free Enrollment</button>' +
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
    ensureModal();
    showMessage('');

    $('zsaCheckoutTitle').textContent = program.title || 'Program';
    $('zsaCheckoutTierKicker').textContent = isFree ? 'Free Program Enrollment' : 'Paid Program Checkout';
    $('zsaCheckoutFeeLine').textContent = isFree
      ? 'Free · Instant enrollment'
      : 'Program Fee: ' + formatBdt(program.fee_bdt) + (program.schedule_text ? ' · ' + program.schedule_text : '');

    $('zsaFreePanel').classList.toggle('hidden', !isFree);
    $('zsaPaidPanel').classList.toggle('hidden', isFree);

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
      .select('id, program_id, program_title, program_tier, program_fee_bdt, payment_method, sender_number, trx_id, amount_bdt, reference_code, waiver_type, institution, academic_status, waiver_reason, waiver_motivation, supporting_doc_url, status, approved_waiver_type, admin_note, created_at')
      .eq('user_id', session.user.id)
      .order('created_at', { ascending: false });
    if (res.error) throw res.error;
    return res.data || [];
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
      var prog = findProgramBySlug(slug) || {
        slug: slug,
        program_code: slug.slice(0, 3).toUpperCase(),
        title: title,
        tier: 'free',
        fee_bdt: 0,
      };
      var isFree = String(prog.tier || 'free').toLowerCase() === 'free';
      var bar = document.createElement('div');
      bar.dataset.zsaEnrollBar = '1';
      bar.className = 'mt-5 pt-4 border-t border-slate-200/80 dark:border-white/10 flex flex-wrap items-center justify-between gap-2';

      var badge = document.createElement('span');
      badge.className = isFree
        ? 'inline-flex items-center px-2.5 py-0.5 rounded-full bg-teal-500/15 text-teal-800 dark:text-teal-300 text-[11px] font-bold uppercase tracking-wide'
        : 'inline-flex items-center px-2.5 py-0.5 rounded-full bg-amber-500/15 text-amber-800 dark:text-amber-300 text-[11px] font-bold uppercase tracking-wide';
      badge.textContent = isFree ? 'Free' : 'Paid · ' + formatBdt(prog.fee_bdt);

      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'px-4 py-1.5 rounded-full bg-gradient-to-r from-primary to-secondary text-white text-xs font-semibold hover:opacity-95 transition-opacity';
      btn.textContent = isFree ? 'Enroll Free' : 'Enroll / Pay';
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        openForProgram(prog, 'pay');
      });

      bar.append(badge, btn);
      card.appendChild(bar);
    });
  }

  async function init() {
    await Promise.all([loadPrograms(), loadPaymentSettings()]);
    enhanceProgramCards();
  }

  global.ZSA = global.ZSA || {};
  global.ZSA.checkout = {
    openForProgram: openForProgram,
    getMyEnrollments: getMyEnrollments,
    loadPrograms: loadPrograms,
    loadPaymentSettings: loadPaymentSettings,
    formatBdt: formatBdt,
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})(typeof window !== 'undefined' ? window : globalThis);
