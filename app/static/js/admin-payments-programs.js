(function () {
  'use strict';

  var activeTab = 'payments';
  var paymentFilter = 'all';
  var allPayments = [];
  var allPrograms = [];
  var allPartners = [];
  var allSignatories = [];
  var allReviews = [];
  var allLogs = [];
  var reviewFilter = 'all';
  var activeAttendeeProg = null;
  var mergedAttendees = [];
  var baseAttendeeRecords = {};
  var attendanceSessionsByProg = {};
  var manualEligibilityByProg = {};
  var attendeeProgressMap = {};
  var attendeeActiveModulesCount = 0;
  var attendeeSourceFilter = 'all';
  var activeModulesProg = null;
  var currentModules = [];
  var activeProgressProg = null;
  var currentLearnerProgress = [];
  var currentSession = null;
  var reviewRow = null;
  var launchProgram = null;
  var launchStopRequested = false;
  var LAUNCH_CHUNK_SIZE = 12;
  var CERT_CSV_COLUMNS = [
    'student_name',
    'student_email',
    'student_phone',
    'course_title',
    'course_description',
    'issue_date',
    'program_tier',
    'certificate_type',
    'is_scholarship_waiver',
  ];

  var MFS_REJECT_PRESETS = [
    'Incomplete amount — transfer charge missing',
    'Transaction ID could not be verified',
  ];
  var WAIVER_REJECT_PRESETS = [
    'Limited waiver seats available for this batch',
    'More supporting information needed',
  ];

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

  function fmtBdt(amount) {
    var n = Number(amount || 0);
    return 'BDT ' + n.toLocaleString('en-US', { maximumFractionDigits: 2 });
  }

  function fmtDate(iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  }

  function fmtDateTime(iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    return d.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  function showToast(el, text, kind) {
    if (!el) return;
    el.textContent = text;
    el.className = 'text-sm rounded-xl px-4 py-2.5 ' + (
      kind === 'error'
        ? 'bg-red-50 dark:bg-red-500/10 text-red-600 dark:text-red-300 border border-red-200 dark:border-red-500/20'
        : kind === 'success'
          ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/20'
          : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-white/10'
    );
    el.classList.remove('hidden');
  }

  function hideEl(el) {
    if (el) el.classList.add('hidden');
  }

  async function getSupabaseAndSession() {
    if (!window.ZSA_ADMIN_SB) throw new Error('Admin Supabase module is still loading.');
    var client = await window.ZSA_ADMIN_SB.loadClient();
    var res = await client.auth.getSession();
    var session = res.data && res.data.session;
    if (!session || !session.user) {
      currentSession = null;
      throw new Error('Connect your Supabase Admin account above first.');
    }
    var ok = await window.ZSA_ADMIN_SB.verifyAdminRole(client, session.user);
    if (!ok) {
      currentSession = null;
      throw new Error('This Supabase account does not have admin privileges.');
    }
    currentSession = session;
    return { client: client, session: session };
  }

  function setConnectedBanner(session) {
    var banner = $('zsaHubConnStatus');
    var body = $('zsaHubBody');
    if (!banner || !body) return;
    if (session && session.user) {
      banner.textContent = 'Supabase Admin connected: ' + session.user.email;
      banner.className = 'text-xs font-semibold text-emerald-600 dark:text-emerald-400';
      body.classList.remove('opacity-60');
    } else {
      banner.textContent = 'Click "Connect Supabase admin" above to manage payments, programs, and emails.';
      banner.className = 'text-xs text-slate-500';
      body.classList.add('opacity-60');
    }
  }

  var PROGRAM_CATEGORIES = [
    'Molecular Biology & Bioinformatics',
    'Research Methodology & Data Analysis',
    'AI & Programming',
    'IELTS & Higher Studies',
    'Biological Sciences',
    'Bioinformatics & Data',
    'Programming & Tech',
    'AI-Powered Research & Coding',
    'Scholarship & Guidance',
    'IELTS Preparation',
    'Training & Workshops',
    'Free Seminar',
    'Custom Training',
  ];

  function switchTab(tab) {
    activeTab = tab;
    ['payments', 'programs', 'news', 'signatories', 'partners', 'reviews', 'community', 'settings', 'logs'].forEach(function (name) {
      var panel = $('zsaTabPanel_' + name);
      var btn = $('zsaTabBtn_' + name);
      if (panel) panel.classList.toggle('hidden', name !== tab);
      if (btn) {
        btn.className = name === tab
          ? 'px-4 py-2 rounded-full text-sm font-bold bg-navy dark:bg-white text-white dark:text-dark-900 shadow-sm'
          : 'px-4 py-2 rounded-full text-sm font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/10';
      }
    });
    if (currentSession) {
      if (tab === 'payments') loadPayments();
      if (tab === 'programs') loadPrograms();
      if (tab === 'news') loadAnnouncements();
      if (tab === 'signatories') loadSignatories();
      if (tab === 'partners') loadPartners();
      if (tab === 'reviews') loadReviews();
      if (tab === 'community') loadCommunityModeration();
      if (tab === 'settings') loadPaymentSettings();
      if (tab === 'logs') loadEmailLogs();
    }
  }

  async function apiAdminFetch(path, options) {
    var ctx = await getSupabaseAndSession();
    var headers = Object.assign({
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + ctx.session.access_token,
    }, (options && options.headers) || {});
    var resp = await fetch(path, Object.assign({}, options, { headers: headers }));
    var data = await resp.json().catch(function () { return {}; });
    if (!resp.ok) throw new Error(data.detail || 'Request failed (' + resp.status + ').');
    return data;
  }

  // ---------------------------------------------------------------------------
  // Tab 1: Payments, Enrollments & Waiver Review
  // ---------------------------------------------------------------------------
  async function loadPayments() {
    var msg = $('zsaPayAdminMsg');
    hideEl(msg);
    try {
      var ctx = await getSupabaseAndSession();
      var res = await ctx.client
        .from('payments')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(500);
      if (res.error) throw res.error;
      allPayments = res.data || [];
      renderPayments();
    } catch (err) {
      showToast(msg, err.message || 'Could not load payments.', 'error');
    }
  }

  function filteredPayments() {
    var q = ($('zsaPaySearch')?.value || '').trim().toLowerCase();
    return allPayments.filter(function (row) {
      if (paymentFilter === 'pending' && row.status !== 'pending') return false;
      if (paymentFilter === 'waiver' && row.payment_method !== 'waiver') return false;
      if (paymentFilter === 'approved' && row.status !== 'approved') return false;
      if (paymentFilter === 'rejected' && row.status !== 'rejected') return false;
      if (q) {
        var hay = [
          row.student_name,
          row.student_email,
          row.student_phone,
          row.trx_id,
          row.reference_code,
          row.program_title,
        ].join(' ').toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });
  }

  function renderPayments() {
    var tbody = $('zsaPaymentsTableBody');
    var empty = $('zsaPaymentsEmpty');
    if (!tbody) return;
    var list = filteredPayments();
    tbody.replaceChildren();
    if (empty) empty.classList.toggle('hidden', list.length > 0);

    list.forEach(function (row) {
      var tr = document.createElement('tr');
      tr.className = 'border-t border-slate-200 dark:border-white/10 align-top';

      var methodBadge = row.payment_method === 'free'
        ? '<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-teal-100 text-teal-800">FREE</span>'
        : row.payment_method === 'waiver'
          ? '<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800">WAIVER</span>'
          : '<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-sky-100 text-sky-800">MFS · ' + esc(String(row.payment_method || '').toUpperCase()) + '</span>';

      var statusBadge = row.status === 'approved'
        ? '<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-700">Approved</span>'
        : row.status === 'rejected'
          ? '<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-red-100 text-red-700">Rejected</span>'
          : '<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800">Pending</span>';

      var emailBadge = row.notification_sent
        ? '<span class="text-xs font-semibold text-emerald-600" title="' + esc(fmtDateTime(row.notification_sent_at)) + '">Sent</span>'
        : row.notification_error
          ? '<span class="text-xs font-semibold text-red-600" title="' + esc(row.notification_error) + '">Failed</span>'
          : '<span class="text-xs text-slate-400">Not sent</span>';

      var waiverSuffix = row.payment_method === 'waiver' && row.approved_waiver_type
        ? '<div class="text-[11px] text-amber-700 dark:text-amber-300 mt-0.5">' + esc(row.approved_waiver_type === 'full' ? 'Full Waiver' : 'Partial Waiver') + '</div>'
        : '';

      tr.innerHTML =
        '<td class="px-3 py-3"><div class="font-semibold text-slate-900 dark:text-white">' + esc(row.student_name) + '</div><div class="text-xs text-slate-500">' + esc(row.student_email) + '</div>' + (row.student_phone ? '<div class="text-xs text-slate-400">' + esc(row.student_phone) + '</div>' : '') + '</td>' +
        '<td class="px-3 py-3"><div class="font-medium">' + esc(row.program_title) + '</div><div class="text-[11px] text-slate-500 uppercase">' + esc(row.program_tier) + '</div></td>' +
        '<td class="px-3 py-3 whitespace-nowrap">' + methodBadge + waiverSuffix + '</td>' +
        '<td class="px-3 py-3 whitespace-nowrap text-xs"><div>Fee: ' + esc(fmtBdt(row.program_fee_bdt)) + '</div><div class="font-semibold">Sent: ' + esc(fmtBdt(row.amount_bdt)) + '</div></td>' +
        '<td class="px-3 py-3 text-center text-xs">' + (row.charge_acknowledged ? '<span class="text-emerald-600 font-bold">Yes</span>' : '<span class="text-slate-400">—</span>') + '</td>' +
        '<td class="px-3 py-3 font-mono text-xs whitespace-nowrap"><div>' + esc(row.reference_code || '—') + '</div>' + (row.trx_id ? '<div class="text-primary font-bold">' + esc(row.trx_id) + '</div>' : '') + '</td>' +
        '<td class="px-3 py-3 whitespace-nowrap">' + statusBadge + '</td>' +
        '<td class="px-3 py-3 whitespace-nowrap">' + emailBadge + '</td>' +
        '<td class="px-3 py-3 text-xs text-slate-500 whitespace-nowrap">' + esc(fmtDate(row.created_at)) + '</td>' +
        '<td class="px-3 py-3 whitespace-nowrap"><div class="flex flex-wrap gap-1.5" data-pay-actions></div></td>';

      var actions = tr.querySelector('[data-pay-actions]');
      if (row.payment_method === 'waiver') {
        var revBtn = document.createElement('button');
        revBtn.type = 'button';
        revBtn.className = 'px-2.5 py-1 rounded-lg bg-amber-600 text-white text-xs font-semibold hover:opacity-90';
        revBtn.textContent = 'Review Application';
        revBtn.addEventListener('click', function () { openReviewModal(row); });
        actions.appendChild(revBtn);
      } else if (row.status === 'pending') {
        var appBtn = document.createElement('button');
        appBtn.type = 'button';
        appBtn.className = 'px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:opacity-90';
        appBtn.textContent = 'Approve & Email';
        appBtn.addEventListener('click', function () { openReviewModal(row, 'approved'); });

        var rejBtn = document.createElement('button');
        rejBtn.type = 'button';
        rejBtn.className = 'px-2.5 py-1 rounded-lg bg-red-600 text-white text-xs font-semibold hover:opacity-90';
        rejBtn.textContent = 'Reject & Email';
        rejBtn.addEventListener('click', function () { openReviewModal(row, 'rejected'); });

        actions.append(appBtn, rejBtn);
      }

      if (row.status !== 'pending' && !row.notification_sent) {
        var retryBtn = document.createElement('button');
        retryBtn.type = 'button';
        retryBtn.className = 'px-2.5 py-1 rounded-lg border border-primary text-primary text-xs font-semibold hover:bg-primary/10';
        retryBtn.textContent = 'Retry Email';
        retryBtn.addEventListener('click', function () { retryPaymentEmail(row, retryBtn); });
        actions.appendChild(retryBtn);
      }

      tbody.appendChild(tr);
    });
  }

  async function retryPaymentEmail(row, btn) {
    var msg = $('zsaPayAdminMsg');
    btn.disabled = true;
    btn.textContent = 'Sending…';
    try {
      var res = await apiAdminFetch('/api/payments/notify', {
        method: 'POST',
        body: JSON.stringify({ payment_id: row.id }),
      });
      if (res.sent) {
        showToast(msg, 'Email sent to ' + row.student_email + ' (' + res.event_type + ').', 'success');
      } else {
        showToast(msg, 'Email failed: ' + (res.error || 'Unknown error'), 'error');
      }
      await loadPayments();
    } catch (err) {
      showToast(msg, err.message || 'Retry failed.', 'error');
      btn.disabled = false;
      btn.textContent = 'Retry Email';
    }
  }

  function openReviewModal(row, presetMode) {
    reviewRow = row;
    var modal = $('zsaReviewModal');
    var isWaiver = row.payment_method === 'waiver';
    $('zsaRevTitle').textContent = isWaiver ? 'Waiver Application Review' : 'Payment Verification Review';
    $('zsaRevSubtitle').textContent = row.student_name + ' · ' + row.program_title;
    $('zsaRevWaiverBlock').classList.toggle('hidden', !isWaiver);
    $('zsaRevWaiverTypeWrap').classList.toggle('hidden', !isWaiver);
    $('zsaRevMsg').classList.add('hidden');
    $('zsaRevNote').value = row.admin_note || '';

    var summary = $('zsaRevSummary');
    summary.innerHTML =
      '<div><strong>Student:</strong> ' + esc(row.student_name) + ' (' + esc(row.student_email) + ')</div>' +
      (row.student_phone ? '<div><strong>Phone:</strong> ' + esc(row.student_phone) + '</div>' : '') +
      '<div><strong>Program:</strong> ' + esc(row.program_title) + ' (' + esc(fmtBdt(row.program_fee_bdt)) + ')</div>' +
      '<div><strong>Method:</strong> ' + esc(String(row.payment_method || '').toUpperCase()) + (row.trx_id ? ' · TrxID: <code class="font-mono font-bold">' + esc(row.trx_id) + '</code>' : '') + '</div>' +
      '<div><strong>Ref Code:</strong> <code class="font-mono">' + esc(row.reference_code || '—') + '</code> · <strong>Amount Sent:</strong> ' + esc(fmtBdt(row.amount_bdt)) + '</div>';

    if (isWaiver) {
      $('zsaRevApprovedType').value = row.approved_waiver_type || row.waiver_type || 'full';
      var docHtml = row.supporting_doc_url && /^https:\/\//i.test(row.supporting_doc_url)
        ? '<a href="' + esc(row.supporting_doc_url) + '" target="_blank" rel="noopener noreferrer" class="text-primary underline break-all">' + esc(row.supporting_doc_url) + '</a>'
        : '<span class="text-slate-400">None provided</span>';
      $('zsaRevWaiverBlock').innerHTML =
        '<div class="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">' +
        '<div><strong>Institution:</strong> ' + esc(row.institution || '—') + '</div>' +
        '<div><strong>Academic Status:</strong> ' + esc(row.academic_status || '—') + '</div>' +
        '<div><strong>Requested Type:</strong> ' + esc(row.waiver_type === 'partial' ? 'Partial Waiver' : 'Full Waiver') + '</div>' +
        '<div><strong>Declaration:</strong> ' + (row.waiver_declaration ? 'Confirmed' : 'No') + '</div>' +
        '</div>' +
        '<div class="text-xs mt-2"><strong>Why do they need this waiver?</strong><p class="mt-1 whitespace-pre-wrap text-slate-700 dark:text-slate-300">' + esc(row.waiver_reason || '—') + '</p></div>' +
        '<div class="text-xs mt-2"><strong>How will they use the skills?</strong><p class="mt-1 whitespace-pre-wrap text-slate-700 dark:text-slate-300">' + esc(row.waiver_motivation || '—') + '</p></div>' +
        '<div class="text-xs mt-2"><strong>Supporting Document:</strong> ' + docHtml + '</div>';
    }

    var presetWrap = $('zsaRevPresets');
    presetWrap.replaceChildren();
    var presets = isWaiver ? WAIVER_REJECT_PRESETS : MFS_REJECT_PRESETS;
    presets.forEach(function (text) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'px-2.5 py-1 rounded-full border border-slate-300 dark:border-white/15 text-[11px] hover:border-red-400';
      b.textContent = text;
      b.addEventListener('click', function () { $('zsaRevNote').value = text; });
      presetWrap.appendChild(b);
    });

    if (presetMode === 'rejected') $('zsaRevNote').focus();
    modal.classList.remove('hidden');
    modal.classList.add('flex');
  }

  async function decideReview(decision) {
    if (!reviewRow) return;
    var msg = $('zsaRevMsg');
    var appBtn = $('zsaRevApproveBtn');
    var rejBtn = $('zsaRevRejectBtn');
    appBtn.disabled = true;
    rejBtn.disabled = true;

    try {
      var ctx = await getSupabaseAndSession();
      var note = $('zsaRevNote').value.trim();
      var patch = {
        status: decision,
        admin_note: note || null,
        reviewed_at: new Date().toISOString(),
        reviewed_by: ctx.session.user.id,
      };
      if (reviewRow.payment_method === 'waiver') {
        patch.approved_waiver_type = decision === 'approved' ? $('zsaRevApprovedType').value : null;
      }

      var upRes = await ctx.client.from('payments').update(patch).eq('id', reviewRow.id);
      if (upRes.error) throw upRes.error;

      var mailRes = await apiAdminFetch('/api/payments/notify', {
        method: 'POST',
        body: JSON.stringify({ payment_id: reviewRow.id }),
      });

      var summaryText = 'Saved as ' + decision.toUpperCase() + '. ';
      if (mailRes.sent) {
        summaryText += 'Notification email sent to ' + reviewRow.student_email + '.';
        showToast($('zsaPayAdminMsg'), summaryText, 'success');
      } else {
        summaryText += 'Warning: email failed (' + (mailRes.error || 'SMTP error') + '). You can click Retry Email.';
        showToast($('zsaPayAdminMsg'), summaryText, 'error');
      }

      $('zsaReviewModal').classList.add('hidden');
      $('zsaReviewModal').classList.remove('flex');
      await loadPayments();
    } catch (err) {
      showToast(msg, err.message || 'Could not save decision.', 'error');
    } finally {
      appBtn.disabled = false;
      rejBtn.disabled = false;
    }
  }

  function exportApprovedCsv() {
    var msg = $('zsaPayAdminMsg');
    var approved = allPayments.filter(function (r) { return r.status === 'approved'; });
    if (!approved.length) {
      return showToast(msg, 'No approved enrollments found to export.', 'error');
    }
    var today = new Date().toISOString().slice(0, 10);
    var rows = approved.map(function (r) {
      var isPaid = r.program_tier === 'paid';
      return {
        student_name: r.student_name,
        student_email: r.student_email || '',
        student_phone: r.student_phone || '',
        course_title: r.program_title,
        course_description: '',
        issue_date: today,
        program_tier: isPaid ? 'paid' : 'free',
        certificate_type: isPaid ? 'completion' : 'participation',
        is_scholarship_waiver: r.payment_method === 'waiver' ? 'true' : 'false',
      };
    });
    window.ZSA_ADMIN_SB.downloadCsv('ZSA-Approved-Enrollments-Certificates.csv', CERT_CSV_COLUMNS, rows);
    showToast(msg, 'Exported ' + rows.length + ' approved enrollment(s) to CSV for Bulk Certificate Issuance.', 'success');
  }

  // ---------------------------------------------------------------------------
  // Tab 2: Programs & Launch Broadcast
  // ---------------------------------------------------------------------------
  async function loadPrograms() {
    var msg = $('zsaProgAdminMsg');
    hideEl(msg);
    try {
      var ctx = await getSupabaseAndSession();
      var res = await ctx.client.from('programs').select('*').order('created_at', { ascending: false });
      if (res.error) throw res.error;
      allPrograms = res.data || [];
      renderPrograms();
    } catch (err) {
      showToast(msg, err.message || 'Could not load programs.', 'error');
    }
  }

  var WEEK_DAYS = ['Sat', 'Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri'];

  function isoToDatetimeLocal(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    var pad = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
      'T' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  function datetimeLocalToIso(val) {
    var s = String(val || '').trim();
    if (!s) return null;
    var d = new Date(s);
    if (isNaN(d.getTime())) return null;
    return d.toISOString();
  }

  function fmtDateRange(start, end) {
    if (!start && !end) return '';
    var fmt = function (v) {
      var d = new Date(String(v).length <= 10 ? v + 'T00:00:00' : v);
      if (isNaN(d.getTime())) return String(v);
      return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    };
    if (start && end) return fmt(start) + ' – ' + fmt(end);
    return start ? 'Starts ' + fmt(start) : 'Ends ' + fmt(end);
  }

  function deadlineStatusChip(iso, label) {
    if (!iso) return '';
    var diff = new Date(iso).getTime() - Date.now();
    if (isNaN(diff)) return '';
    if (diff <= 0) {
      return '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-red-100 text-red-700">' + esc(label) + ': Closed</span>';
    }
    if (diff <= 72 * 3600 * 1000) {
      return '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800">' + esc(label) + ': Ending Soon</span>';
    }
    return '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-700">' + esc(label) + ': Active</span>';
  }

  function syncClassDayChipsFromInput() {
    var raw = ($('zsaProgClassDays')?.value || '').toLowerCase();
    document.querySelectorAll('[data-class-day]').forEach(function (btn) {
      var day = btn.dataset.classDay;
      var active = new RegExp('\\b' + day.toLowerCase() + '\\b').test(raw);
      btn.className = active
        ? 'px-2.5 py-1 rounded-full text-[11px] font-bold bg-primary text-white border border-primary'
        : 'px-2.5 py-1 rounded-full text-[11px] font-semibold border border-slate-300 dark:border-white/15 text-slate-600 dark:text-slate-300 hover:border-primary';
    });
  }

  var LEGACY_TRACK_SLUGS = {
    'biological-sciences': 1, 'bioinformatics-data': 1, 'programming-tech': 1,
    'ai-research-vibe-coding': 1, 'ielts-preparation': 1, 'scholarship-guidance': 1,
    'training-workshops': 1, 'free-seminar': 1, 'custom-training': 1,
  };

  function renderPrograms() {
    var wrap = $('zsaProgramsList');
    if (!wrap) return;
    wrap.replaceChildren();
    if (!allPrograms.length) {
      wrap.innerHTML = '<p class="text-sm text-slate-500 py-4">No programs yet. Click "New Program" to create one.</p>';
      return;
    }

    var realProgs = allPrograms.filter(function (p) { return !LEGACY_TRACK_SLUGS[p.slug]; });
    var legacyProgs = allPrograms.filter(function (p) { return Boolean(LEGACY_TRACK_SLUGS[p.slug]); });

    var countHdr = document.createElement('p');
    countHdr.className = 'text-xs font-semibold text-slate-500 pb-1';
    countHdr.textContent = realProgs.length + ' published course/seminar' + (realProgs.length === 1 ? '' : 's') +
      (legacyProgs.length ? ' · ' + legacyProgs.length + ' legacy category track row(s) hidden below' : '');
    wrap.appendChild(countHdr);

    if (!realProgs.length) {
      var emptyNote = document.createElement('p');
      emptyNote.className = 'text-sm text-slate-500 py-3 rounded-2xl border border-dashed border-slate-300 dark:border-white/15 text-center';
      emptyNote.textContent = 'No live courses or seminars yet. Click "New Program" to create one (choose Training & Workshops, Free Seminar, Programming & Tech, etc.).';
      wrap.appendChild(emptyNote);
    }

    var legacyBox = null;
    if (legacyProgs.length) {
      legacyBox = document.createElement('details');
      legacyBox.className = 'mt-4 rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50/50 dark:bg-dark-900/30 p-3';
      legacyBox.innerHTML = '<summary class="cursor-pointer text-xs font-bold text-slate-600 dark:text-slate-300 select-none">Legacy Category Track Rows (' + legacyProgs.length + ') &mdash; Optional</summary><div data-legacy-list class="space-y-3 mt-3"></div>';
    }
    var legacyList = legacyBox ? legacyBox.querySelector('[data-legacy-list]') : null;

    realProgs.concat(legacyProgs).forEach(function (prog) {
      var card = document.createElement('article');
      card.className = 'rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50/70 dark:bg-dark-900/50 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4';

      var statusChip = prog.is_active
        ? '<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-700">Active</span>'
        : '<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-slate-200 text-slate-600">Draft</span>';
      var tierChip = prog.tier === 'paid'
        ? '<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800">PAID · ' + esc(fmtBdt(prog.fee_bdt)) + '</span>'
        : '<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-teal-100 text-teal-800">FREE</span>';
      var modeChip = prog.course_mode === 'recorded'
        ? '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-sky-100 text-sky-800">RECORDED' + (Number(prog.access_duration_days) > 0 ? ' · ' + prog.access_duration_days + 'd' : ' · Lifetime') + '</span>'
        : prog.course_mode === 'hybrid'
          ? '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-100 text-indigo-800">HYBRID</span>'
          : '';
      var launchStatus = prog.launch_notified
        ? 'Sent on ' + esc(fmtDate(prog.launch_notified_at))
        : 'Not sent';
      var dateRange = fmtDateRange(prog.start_date, prog.end_date);
      var schedBadgeParts = [dateRange, prog.class_days || ''].filter(Boolean);
      var schedBadge = schedBadgeParts.length
        ? '<span class="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-200/80 dark:bg-slate-700 text-slate-700 dark:text-slate-200"><i class="far fa-calendar mr-1"></i>' + esc(schedBadgeParts.join(' · ')) + '</span>'
        : '';
      var dlChips = [
        deadlineStatusChip(prog.enrollment_deadline, 'Enroll'),
        deadlineStatusChip(prog.waiver_deadline, 'Waiver'),
        deadlineStatusChip(prog.offer_deadline, 'Offer'),
      ].filter(Boolean).join(' ');

      var info = document.createElement('div');
      info.className = 'min-w-0 space-y-1';
      info.innerHTML =
        '<div class="flex flex-wrap items-center gap-2">' + statusChip + tierChip + modeChip + schedBadge +
        '<span class="text-xs font-mono text-slate-500">' + esc(prog.program_code || '') + ' / ' + esc(prog.slug) + '</span></div>' +
        '<h4 class="font-bold text-base text-slate-900 dark:text-white">' + esc(prog.title) + '</h4>' +
        (dlChips ? '<div class="flex flex-wrap gap-1.5 pt-0.5">' + dlChips + '</div>' : '') +
        '<p class="text-xs text-slate-500">Launch Email: <strong>' + launchStatus + '</strong>' + (prog.class_time ? ' · ' + esc(prog.class_time) : (prog.schedule_text ? ' · ' + esc(prog.schedule_text) : '')) + '</p>';

      var btns = document.createElement('div');
      btns.className = 'flex flex-wrap gap-2 shrink-0';

      var modBtn = document.createElement('button');
      modBtn.type = 'button';
      modBtn.className = 'px-3 py-1.5 rounded-full border border-sky-400 text-sky-700 dark:text-sky-300 text-xs font-semibold hover:bg-sky-50 dark:hover:bg-sky-500/10';
      modBtn.textContent = 'Manage Lessons';
      modBtn.addEventListener('click', function () { openModulesModal(prog); });
      btns.appendChild(modBtn);

      var progBtn = document.createElement('button');
      progBtn.type = 'button';
      progBtn.className = 'px-3 py-1.5 rounded-full border border-emerald-400 text-emerald-700 dark:text-emerald-300 text-xs font-semibold hover:bg-emerald-50 dark:hover:bg-emerald-500/10';
      progBtn.textContent = 'Learner Progress';
      progBtn.addEventListener('click', function () { openProgressModal(prog); });
      btns.appendChild(progBtn);

      var attBtn = document.createElement('button');
      attBtn.type = 'button';
      attBtn.className = 'px-3 py-1.5 rounded-full border border-teal-400 text-teal-700 dark:text-teal-300 text-xs font-semibold hover:bg-teal-50 dark:hover:bg-teal-500/10';
      attBtn.textContent = 'Attendees & CSV';
      attBtn.addEventListener('click', function () { openAttendeesModal(prog); });
      btns.appendChild(attBtn);

      var editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'px-3 py-1.5 rounded-full border border-slate-300 dark:border-white/15 text-xs font-semibold hover:border-primary';
      editBtn.textContent = 'Edit';
      editBtn.addEventListener('click', function () { openProgramModal(prog); });
      btns.appendChild(editBtn);

      var delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'px-3 py-1.5 rounded-full bg-red-50 dark:bg-red-500/10 text-red-600 dark:text-red-300 text-xs font-semibold hover:bg-red-100 dark:hover:bg-red-500/20';
      delBtn.textContent = 'Delete';
      delBtn.addEventListener('click', function () { deleteProgram(prog); });
      btns.appendChild(delBtn);

      if (prog.is_active) {
        var testBtn = document.createElement('button');
        testBtn.type = 'button';
        testBtn.className = 'px-3 py-1.5 rounded-full border border-sky-300 dark:border-sky-500/40 text-sky-700 dark:text-sky-300 text-xs font-semibold hover:bg-sky-50 dark:hover:bg-sky-500/10';
        testBtn.textContent = 'Send Test Email to Me';
        testBtn.addEventListener('click', function () { sendTestLaunchEmail(prog, testBtn); });

        var launchBtn = document.createElement('button');
        launchBtn.type = 'button';
        launchBtn.className = 'px-3.5 py-1.5 rounded-full bg-gradient-to-r from-navy to-zsaTeal text-white text-xs font-bold hover:opacity-95';
        launchBtn.textContent = prog.launch_notified ? 'Retry Failed / Send Remaining' : 'Launch & Notify All Accounts';
        launchBtn.addEventListener('click', function () { openLaunchModal(prog); });

        btns.append(testBtn, launchBtn);
      }

      card.append(info, btns);
      if (LEGACY_TRACK_SLUGS[prog.slug] && legacyList) {
        legacyList.appendChild(card);
      } else {
        wrap.appendChild(card);
      }
    });
    if (legacyBox) wrap.appendChild(legacyBox);
  }

  async function deleteProgram(prog) {
    if (!confirm('Delete program "' + prog.title + '"? Existing enrollment/certificate history will remain intact.')) return;
    var msg = $('zsaProgAdminMsg');
    try {
      var ctx = await getSupabaseAndSession();
      var res = await ctx.client.from('programs').delete().eq('id', prog.id);
      if (res.error) throw res.error;
      showToast(msg, 'Deleted program: ' + prog.title, 'success');
      await loadPrograms();
    } catch (err) {
      showToast(msg, err.message || 'Could not delete program.', 'error');
    }
  }

  function openProgramModal(prog) {
    var modal = $('zsaProgramModal');
    hideEl($('zsaProgModalMsg'));
    $('zsaProgModalTitle').textContent = prog ? 'Edit Program' : 'Create New Program';
    $('zsaProgId').value = prog ? prog.id : '';
    $('zsaProgTitle').value = prog ? prog.title : '';
    $('zsaProgSlug').value = prog ? prog.slug : '';
    $('zsaProgCode').value = prog ? prog.program_code : '';
    $('zsaProgTier').value = prog ? prog.tier : 'free';
    $('zsaProgFee').value = prog ? prog.fee_bdt : 0;
    $('zsaProgCourseMode').value = prog ? (prog.course_mode || 'live') : 'live';
    $('zsaProgAccessDays').value = prog && prog.access_duration_days ? String(prog.access_duration_days) : '';
    $('zsaProgAutoCert').checked = prog ? prog.auto_unlock_certificate !== false : true;
    $('zsaProgSchedule').value = prog ? (prog.schedule_text || '') : '';
    var curCat = prog ? (prog.category || 'Training & Workshops') : 'Programming & Tech';
    if (PROGRAM_CATEGORIES.indexOf(curCat) === -1) curCat = 'Training & Workshops';
    $('zsaProgCategory').value = curCat;
    $('zsaProgShortSummary').value = prog ? (prog.short_summary || '') : '';
    $('zsaProgCoverUrl').value = prog ? (prog.cover_image_url || '') : '';
    $('zsaProgExternalForm').value = prog ? (prog.external_form_url || '') : '';
    var coverPrev = $('zsaProgCoverPreview');
    if (coverPrev) {
      if (prog && prog.cover_image_url) {
        coverPrev.innerHTML = '<img src="' + esc(prog.cover_image_url) + '" alt="Cover preview" class="w-full h-28 object-cover rounded-xl">';
        coverPrev.classList.remove('hidden');
      } else {
        coverPrev.innerHTML = '';
        coverPrev.classList.add('hidden');
      }
    }
    var coverSt = $('zsaProgCoverStatus');
    if (coverSt) coverSt.textContent = '';
    $('zsaProgStartDate').value = prog ? (prog.start_date || '') : '';
    $('zsaProgEndDate').value = prog ? (prog.end_date || '') : '';
    $('zsaProgClassDays').value = prog ? (prog.class_days || '') : '';
    $('zsaProgClassTime').value = prog ? (prog.class_time || '') : '';
    $('zsaProgEnrollDeadline').value = prog ? isoToDatetimeLocal(prog.enrollment_deadline) : '';
    $('zsaProgWaiverDeadline').value = prog ? isoToDatetimeLocal(prog.waiver_deadline) : '';
    $('zsaProgOfferDeadline').value = prog ? isoToDatetimeLocal(prog.offer_deadline) : '';
    $('zsaProgOfferLabel').value = prog ? (prog.offer_label || '') : '';
    $('zsaProgScheduleNotes').value = prog ? (prog.schedule_notes || '') : '';
    syncClassDayChipsFromInput();
    $('zsaProgDesc').value = prog ? (prog.description || '') : '';
    $('zsaProgHighlights').value = prog ? (prog.highlights || '') : '';
    $('zsaProgCta').value = prog ? (prog.cta_url || '') : '';
    RECORD_FIELDS.forEach(function (f) { $(f[0]).value = prog && prog[f[1]] != null ? prog[f[1]] : ''; });
    $('zsaProgRecord').disabled = !recordReady();
    $('zsaProgRecordNote').textContent = recordReady()
      ? 'Leave empty what you do not know: it is not shown. Visitors see the numbers once the program is over. For a seminar run with PraniMedix, numbers written in the PraniMedix panel are shown first.'
      : 'Run supabase/programs_record_upgrade.sql once in the Supabase SQL editor to switch this on.';
    $('zsaProgActive').checked = prog ? Boolean(prog.is_active) : true;
    $('zsaProgNotify').checked = prog ? Boolean(prog.launch_notify_enabled) : true;
    if ($('zsaProgPublishNews')) $('zsaProgPublishNews').checked = !prog;
    modal.classList.remove('hidden');
    modal.classList.add('flex');
  }

  // [input, column] of the record kept after a program. The columns come with programs_record_upgrade.sql.
  var RECORD_FIELDS = [['zsaProgRecRegistered', 'record_registered'], ['zsaProgRecAttended', 'record_attended'], ['zsaProgRecCertificates', 'record_certificates'], ['zsaProgRecNote', 'record_note']];
  function recordReady() { return allPrograms.some(function (p) { return 'record_attended' in p; }); }

  async function saveProgramForm(e) {
    e.preventDefault();
    var msg = $('zsaProgModalMsg');
    hideEl(msg);
    var id = $('zsaProgId').value.trim();
    var isNew = !id;
    var payload = {
      title: $('zsaProgTitle').value.trim(),
      slug: $('zsaProgSlug').value.trim().toLowerCase(),
      program_code: $('zsaProgCode').value.trim().toUpperCase() || 'ZSA',
      tier: $('zsaProgTier').value,
      fee_bdt: Number($('zsaProgFee').value || 0),
      course_mode: $('zsaProgCourseMode').value || 'live',
      access_duration_days: $('zsaProgAccessDays').value.trim() ? Math.max(1, parseInt($('zsaProgAccessDays').value.trim(), 10) || 1) : null,
      auto_unlock_certificate: $('zsaProgAutoCert').checked,
      schedule_text: $('zsaProgSchedule').value.trim(),
      category: $('zsaProgCategory').value || 'course',
      short_summary: $('zsaProgShortSummary').value.trim() || null,
      cover_image_url: $('zsaProgCoverUrl').value.trim() || null,
      external_form_url: $('zsaProgExternalForm').value.trim() || null,
      start_date: $('zsaProgStartDate').value.trim() || null,
      end_date: $('zsaProgEndDate').value.trim() || null,
      class_days: $('zsaProgClassDays').value.trim() || null,
      class_time: $('zsaProgClassTime').value.trim() || null,
      enrollment_deadline: datetimeLocalToIso($('zsaProgEnrollDeadline').value),
      waiver_deadline: datetimeLocalToIso($('zsaProgWaiverDeadline').value),
      offer_deadline: datetimeLocalToIso($('zsaProgOfferDeadline').value),
      offer_label: $('zsaProgOfferLabel').value.trim() || null,
      schedule_notes: $('zsaProgScheduleNotes').value.trim() || null,
      description: $('zsaProgDesc').value.trim(),
      highlights: $('zsaProgHighlights').value.trim(),
      cta_url: $('zsaProgCta').value.trim(),
      is_active: $('zsaProgActive').checked,
      launch_notify_enabled: $('zsaProgNotify').checked,
    };
    if (recordReady()) {
      RECORD_FIELDS.forEach(function (f) { var v = $(f[0]).value.trim(); payload[f[1]] = f[1] === 'record_note' ? v : v === '' ? null : Number(v); });
      if (payload.record_attended !== null && payload.record_certificates > payload.record_attended) return showToast(msg, 'There cannot be more certificates than people who attended.', 'error');
    }
    if (!payload.title || !payload.slug) {
      return showToast(msg, 'Title and slug are required.', 'error');
    }
    if (payload.start_date && payload.end_date && payload.end_date < payload.start_date) {
      return showToast(msg, 'End date cannot be earlier than start date.', 'error');
    }
    try {
      var ctx = await getSupabaseAndSession();
      var res = isNew
        ? await ctx.client.from('programs').insert(payload).select('*').single()
        : await ctx.client.from('programs').update(payload).eq('id', id).select('*').single();
      if (res.error) throw res.error;
      var saved = res.data;

      if ($('zsaProgPublishNews') && $('zsaProgPublishNews').checked && saved.is_active) {
        var nowMonth = new Date().toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
        await ctx.client.from('announcements').insert({
          badge: saved.tier === 'paid' ? 'NEW' : 'SEMINAR',
          title: saved.title + (saved.tier === 'paid' ? ' — Enrollment Open (' + fmtBdt(saved.fee_bdt) + ')' : ' — Free Registration Open'),
          link_url: '#activeProgramsShowcase',
          date_label: nowMonth,
          is_active: true,
          display_order: 0,
        });
      }

      $('zsaProgramModal').classList.add('hidden');
      $('zsaProgramModal').classList.remove('flex');
      await loadPrograms();
      showToast($('zsaProgAdminMsg'), 'Saved program: ' + saved.title, 'success');

      if (isNew && saved.is_active && saved.launch_notify_enabled) {
        openLaunchModal(saved, true);
      }
    } catch (err) {
      showToast(msg, err.message || 'Could not save program.', 'error');
    }
  }

  async function sendTestLaunchEmail(prog, btn) {
    var msg = $('zsaProgAdminMsg');
    var orig = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Sending…';
    try {
      var res = await apiAdminFetch('/api/programs/announce-launch', {
        method: 'POST',
        body: JSON.stringify({
          program_id: prog.id,
          audience: 'admin_test',
          dry_run: false,
        }),
      });
      if (res.sent > 0) {
        showToast(msg, 'Test email sent to your admin inbox for "' + prog.title + '".', 'success');
      } else {
        showToast(msg, 'Test email failed: ' + ((res.failures && res.failures[0] && res.failures[0].error) || 'SMTP error'), 'error');
      }
    } catch (err) {
      showToast(msg, err.message || 'Test send failed.', 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = orig;
    }
  }

  async function openLaunchModal(prog, isNewPrompt) {
    launchProgram = prog;
    var modal = $('zsaLaunchModal');
    $('zsaLaunchTitle').textContent = isNewPrompt ? 'Notify Subscribed Accounts?' : 'Launch & Broadcast Announcement';
    $('zsaLaunchProgName').textContent = prog.title + ' (' + (prog.tier === 'paid' ? fmtBdt(prog.fee_bdt) : 'FREE') + ')';
    $('zsaLaunchSubject').value = 'New Program Launch: ' + prog.title + ' — Zun Synthesis Academy';
    $('zsaLaunchIntro').value = '';
    $('zsaLaunchAudience').value = 'all_accounts';
    $('zsaLaunchResults').classList.add('hidden');
    $('zsaLaunchStats').textContent = 'Checking eligible audience…';
    $('zsaLaunchWarning').classList.add('hidden');
    modal.classList.remove('hidden');
    modal.classList.add('flex');
    await checkLaunchDryRun();
  }

  async function checkLaunchDryRun() {
    if (!launchProgram) return;
    var stats = $('zsaLaunchStats');
    var warn = $('zsaLaunchWarning');
    stats.textContent = 'Calculating eligible recipients…';
    warn.classList.add('hidden');
    try {
      var res = await apiAdminFetch('/api/programs/announce-launch', {
        method: 'POST',
        body: JSON.stringify({
          program_id: launchProgram.id,
          audience: $('zsaLaunchAudience').value,
          dry_run: true,
          custom_subject: $('zsaLaunchSubject').value.trim(),
          custom_intro: $('zsaLaunchIntro').value.trim(),
        }),
      });
      stats.textContent =
        'Eligible: ' + res.eligible_total +
        ' · Already Sent (skipped): ' + res.already_sent_skipped +
        ' · Will Send Now: ' + res.attempted +
        (res.remaining > 0 ? ' · Remaining for Next Batch: ' + res.remaining : '');
      if (res.warning) {
        warn.textContent = res.warning;
        warn.classList.remove('hidden');
      }
    } catch (err) {
      stats.textContent = err.message || 'Could not compute audience count.';
    }
  }

  async function executeLaunchBroadcast(audienceOverride) {
    if (!launchProgram) return;
    var audience = audienceOverride || $('zsaLaunchAudience').value;
    var resultsBox = $('zsaLaunchResults');
    var sendBtn = $('zsaLaunchSendBtn');
    var testBtn = $('zsaLaunchTestBtn');
    var stopBtn = $('zsaLaunchStopBtn');
    if (audience !== 'admin_test') {
      if (!confirm('Send launch emails for "' + launchProgram.title + '" to audience: ' + audience + ' in safe chunks of ' + LAUNCH_CHUNK_SIZE + '?')) return;
    }
    launchStopRequested = false;
    sendBtn.disabled = true;
    testBtn.disabled = true;
    if (stopBtn) stopBtn.classList.toggle('hidden', audience === 'admin_test');
    resultsBox.className = 'text-xs rounded-xl p-3 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 space-y-2';
    resultsBox.classList.remove('hidden');

    var totalSent = 0;
    var totalFailed = 0;
    var totalSkipped = 0;
    var eligibleTotal = 0;
    var remaining = 1;
    var batchNum = 0;
    var allFailures = [];
    var subject = $('zsaLaunchSubject').value.trim();
    var intro = $('zsaLaunchIntro').value.trim();

    function renderProgress(done) {
      var target = Math.max(eligibleTotal - totalSkipped, totalSent + totalFailed, 1);
      var pct = Math.min(100, Math.round(((totalSent + totalFailed) / target) * 100));
      resultsBox.innerHTML =
        '<div class="flex items-center justify-between font-semibold"><span>' +
        (done ? 'Completed' : launchStopRequested ? 'Paused / Stopped' : 'Sending batch ' + batchNum + '…') +
        '</span><span>Sent ' + totalSent + ' of ' + target + '</span></div>' +
        '<div class="h-2 w-full rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden"><div class="h-full bg-teal-600 transition-all duration-200" style="width:' + pct + '%"></div></div>' +
        '<div>Sent: <strong>' + totalSent + '</strong> · Failed: <strong>' + totalFailed + '</strong> · Skipped: <strong>' + totalSkipped + '</strong> · Remaining: <strong>' + Math.max(0, remaining) + '</strong></div>' +
        (allFailures.length ? '<div class="font-mono text-red-600 dark:text-red-300">' + allFailures.slice(0, 5).map(function (f) { return esc(f.email + ': ' + f.error); }).join('<br>') + '</div>' : '');
    }

    try {
      while (remaining > 0 && !launchStopRequested) {
        batchNum += 1;
        renderProgress(false);
        var res = await apiAdminFetch('/api/programs/announce-launch', {
          method: 'POST',
          body: JSON.stringify({
            program_id: launchProgram.id,
            audience: audience,
            dry_run: false,
            chunk_size: LAUNCH_CHUNK_SIZE,
            custom_subject: subject,
            custom_intro: intro,
          }),
        });
        if (batchNum === 1) {
          eligibleTotal = res.eligible_total || 0;
          totalSkipped = res.already_sent_skipped || 0;
        }
        totalSent += res.sent || 0;
        totalFailed += res.failed || 0;
        remaining = res.remaining || 0;
        if (Array.isArray(res.failures) && res.failures.length) {
          allFailures = allFailures.concat(res.failures);
        }
        if (audience === 'admin_test' || (res.attempted || 0) === 0 || (res.sent === 0 && res.failed > 0)) {
          break;
        }
        renderProgress(false);
      }
      resultsBox.className = 'text-xs rounded-xl p-3 space-y-2 ' + (
        totalFailed > 0 || launchStopRequested
          ? 'bg-amber-50 dark:bg-amber-500/10 text-amber-900 dark:text-amber-200 border border-amber-200'
          : 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-800 dark:text-emerald-200 border border-emerald-200'
      );
      renderProgress(!launchStopRequested);
      if (audience !== 'admin_test') await loadPrograms();
    } catch (err) {
      resultsBox.className = 'text-xs rounded-xl p-3 bg-red-50 dark:bg-red-500/10 text-red-700 dark:text-red-300 border border-red-200';
      resultsBox.textContent = err.message || 'Broadcast failed.';
    } finally {
      if (stopBtn) stopBtn.classList.add('hidden');
      sendBtn.disabled = false;
      testBtn.disabled = false;
    }
  }

  // ---------------------------------------------------------------------------
  // Program Attendees Modal (Multi-Session CSV/XLSX + Website Progress Merge)
  // ---------------------------------------------------------------------------
  async function loadXlsxForAttendees() {
    if (window.XLSX) return window.XLSX;
    if (window.__zsaXlsxPromise) return window.__zsaXlsxPromise;
    window.__zsaXlsxPromise = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js';
      s.async = true;
      s.onload = function () { resolve(window.XLSX); };
      s.onerror = function () {
        window.__zsaXlsxPromise = null;
        reject(new Error('Could not load Excel parser (SheetJS).'));
      };
      document.head.appendChild(s);
    });
    return window.__zsaXlsxPromise;
  }

  function parseCsvText(text) {
    var src = String(text || '').replace(/^\uFEFF/, '');
    var rows = [];
    var row = [];
    var cell = '';
    var inQuotes = false;
    for (var i = 0; i < src.length; i++) {
      var ch = src[i];
      var next = src[i + 1];
      if (inQuotes) {
        if (ch === '"' && next === '"') {
          cell += '"';
          i++;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          cell += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(cell);
        cell = '';
      } else if (ch === '\r' && next === '\n') {
        row.push(cell);
        rows.push(row);
        row = [];
        cell = '';
        i++;
      } else if (ch === '\n' || ch === '\r') {
        row.push(cell);
        rows.push(row);
        row = [];
        cell = '';
      } else {
        cell += ch;
      }
    }
    if (cell.length || row.length) {
      row.push(cell);
      rows.push(row);
    }
    if (!rows.length) return [];
    var headers = rows[0].map(function (h) { return String(h || '').trim(); });
    var out = [];
    for (var r = 1; r < rows.length; r++) {
      var cols = rows[r];
      if (!cols || !cols.some(function (v) { return String(v || '').trim() !== ''; })) continue;
      var obj = {};
      for (var c = 0; c < headers.length; c++) {
        var key = headers[c] || ('col_' + c);
        obj[key] = cols[c] != null ? String(cols[c]).trim() : '';
      }
      out.push(obj);
    }
    return out;
  }

  async function parseAttendanceFile(file) {
    var name = String(file.name || '').toLowerCase();
    if (/\.csv$/.test(name)) {
      return parseCsvText(await file.text());
    }
    if (/\.(xlsx|xls)$/.test(name)) {
      var xlsx = await loadXlsxForAttendees();
      var wb = xlsx.read(await file.arrayBuffer(), { type: 'array' });
      var sheet = wb.Sheets[wb.SheetNames[0]];
      return xlsx.utils.sheet_to_json(sheet, { defval: '', raw: false, blankrows: false });
    }
    throw new Error('Unsupported file type: ' + file.name + '. Please select .csv or .xlsx files.');
  }

  function getProgSessions(progId) {
    if (!attendanceSessionsByProg[progId]) attendanceSessionsByProg[progId] = [];
    return attendanceSessionsByProg[progId];
  }

  function getProgOverrides(progId) {
    if (!manualEligibilityByProg[progId]) manualEligibilityByProg[progId] = {};
    return manualEligibilityByProg[progId];
  }

  function getMinAttendanceThreshold() {
    var inp = $('zsaAttMinPct');
    var v = inp ? Number(inp.value) : 80;
    if (isNaN(v)) return 80;
    return Math.min(100, Math.max(0, Math.round(v)));
  }

  function cleanLabelFromFilename(filename) {
    return String(filename || 'Session')
      .replace(/\.[^.]+$/, '')
      .replace(/[_-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim() || 'Session';
  }

  function renderSessionChips() {
    var wrap = $('zsaAttSessionChips');
    if (!wrap || !activeAttendeeProg) return;
    var sessions = getProgSessions(activeAttendeeProg.id);
    wrap.replaceChildren();
    if (!sessions.length) {
      wrap.innerHTML = '<span class="text-[11px] text-slate-500">No session attendance files uploaded yet. Upload one or more <code>.csv</code> / <code>.xlsx</code> files (e.g., Day 1, Day 2, Day 3).</span>';
      return;
    }
    sessions.forEach(function (sess, idx) {
      var chip = document.createElement('span');
      chip.className = 'inline-flex items-center gap-1.5 rounded-full bg-primary/10 text-primary border border-primary/25 px-3 py-1 text-[11px] font-semibold';
      chip.appendChild(document.createTextNode(sess.label + ' (' + sess.count + ' rows)'));
      var rm = document.createElement('button');
      rm.type = 'button';
      rm.setAttribute('aria-label', 'Remove session ' + sess.label);
      rm.className = 'ml-0.5 hover:text-red-500 font-bold leading-none';
      rm.textContent = '×';
      rm.addEventListener('click', function () {
        sessions.splice(idx, 1);
        rebuildMergedAttendees();
        renderSessionChips();
        renderMergedAttendees();
      });
      chip.appendChild(rm);
      wrap.appendChild(chip);
    });
  }

  async function openAttendeesModal(prog) {
    activeAttendeeProg = prog;
    attendeeSourceFilter = 'all';
    $('zsaAttProgTitle').textContent = prog.title;
    $('zsaAttMsg').classList.add('hidden');
    $('zsaAttSearch').value = '';
    $('zsaAttSourceFilter').value = 'all';
    if ($('zsaAttSessionLabel')) $('zsaAttSessionLabel').value = '';
    $('zsaAttendeesModal').classList.remove('hidden');
    $('zsaAttendeesModal').classList.add('flex');
    renderSessionChips();
    await loadMergedAttendees();
  }

  async function loadMergedAttendees() {
    if (!activeAttendeeProg) return;
    var msg = $('zsaAttMsg');
    try {
      var ctx = await getSupabaseAndSession();
      var progSlug = activeAttendeeProg.slug;
      var progId = activeAttendeeProg.id;
      var [payRes, formRes, modRes, progRes] = await Promise.all([
        ctx.client
          .from('payments')
          .select('user_id, student_name, student_email, student_phone, institution, status, created_at')
          .or('program_id.eq.' + progSlug + ',program_id.eq.' + progId),
        ctx.client
          .from('program_attendees')
          .select('student_name, student_email, student_phone, institution, status, source, registered_at')
          .or('program_id.eq.' + progSlug + ',program_id.eq.' + progId),
        ctx.client
          .from('course_modules')
          .select('id')
          .eq('program_id', progId)
          .eq('is_active', true),
        ctx.client
          .from('course_progress')
          .select('user_id, module_id, is_completed')
          .eq('program_id', progId),
      ]);
      if (payRes.error) throw payRes.error;
      if (formRes.error) throw formRes.error;

      var activeModuleIds = {};
      ((modRes && modRes.data) || []).forEach(function (m) { activeModuleIds[m.id] = true; });
      attendeeActiveModulesCount = Object.keys(activeModuleIds).length;

      var doneByUserId = {};
      ((progRes && progRes.data) || []).forEach(function (r) {
        if (r.is_completed && activeModuleIds[r.module_id]) {
          doneByUserId[r.user_id] = (doneByUserId[r.user_id] || 0) + 1;
        }
      });

      baseAttendeeRecords = {};
      attendeeProgressMap = {};
      (payRes.data || []).forEach(function (r) {
        var key = String(r.student_email || '').trim().toLowerCase();
        if (!key) return;
        var doneCount = r.user_id ? (doneByUserId[r.user_id] || 0) : 0;
        var pct = attendeeActiveModulesCount > 0 ? Math.min(100, Math.round((doneCount / attendeeActiveModulesCount) * 100)) : 0;
        attendeeProgressMap[key] = Math.max(attendeeProgressMap[key] || 0, pct);
        baseAttendeeRecords[key] = {
          user_id: r.user_id || null,
          student_name: r.student_name || '',
          student_email: key,
          student_phone: r.student_phone || '',
          institution: r.institution || '',
          program_title: activeAttendeeProg.title,
          registration_source: 'Website',
          status: r.status || 'approved',
          registered_at: r.created_at || '',
        };
      });
      (formRes.data || []).forEach(function (r) {
        var key = String(r.student_email || '').trim().toLowerCase();
        if (!key) return;
        if (baseAttendeeRecords[key]) {
          if (baseAttendeeRecords[key].registration_source.indexOf('Google Form') === -1) {
            baseAttendeeRecords[key].registration_source = 'Website + Google Form';
          }
          if (!baseAttendeeRecords[key].student_phone && r.student_phone) baseAttendeeRecords[key].student_phone = r.student_phone;
          if (!baseAttendeeRecords[key].institution && r.institution) baseAttendeeRecords[key].institution = r.institution;
          if (!baseAttendeeRecords[key].student_name && r.student_name) baseAttendeeRecords[key].student_name = r.student_name;
        } else {
          baseAttendeeRecords[key] = {
            user_id: null,
            student_name: r.student_name || '',
            student_email: key,
            student_phone: r.student_phone || '',
            institution: r.institution || '',
            program_title: activeAttendeeProg.title,
            registration_source: 'Google Form',
            status: r.status || 'registered',
            registered_at: r.registered_at || '',
          };
        }
      });

      rebuildMergedAttendees();
      renderSessionChips();
      renderMergedAttendees();
    } catch (err) {
      showToast(msg, err.message || 'Could not load attendees.', 'error');
    }
  }

  function rebuildMergedAttendees() {
    if (!activeAttendeeProg) {
      mergedAttendees = [];
      return;
    }
    var sessions = getProgSessions(activeAttendeeProg.id);
    var totalSessions = sessions.length;
    var overrides = getProgOverrides(activeAttendeeProg.id);
    var minThreshold = getMinAttendanceThreshold();

    var byEmail = {};
    Object.keys(baseAttendeeRecords).forEach(function (email) {
      byEmail[email] = Object.assign({}, baseAttendeeRecords[email], {
        sessions_attended: 0,
        total_sessions: totalSessions,
        attendance_percent: 0,
        website_progress_percent: attendeeProgressMap[email] || 0,
        certificate_eligible: false,
        eligibility_reason: '',
      });
    });

    sessions.forEach(function (sess) {
      Object.keys(sess.rowsByEmail).forEach(function (email) {
        var row = sess.rowsByEmail[email];
        if (!byEmail[email]) {
          byEmail[email] = {
            user_id: null,
            student_name: row.student_name || email.split('@')[0],
            student_email: email,
            student_phone: row.student_phone || '',
            institution: row.institution || '',
            program_title: activeAttendeeProg.title,
            registration_source: 'Attendance Sheet',
            status: 'attended',
            registered_at: '',
            sessions_attended: 0,
            total_sessions: totalSessions,
            attendance_percent: 0,
            website_progress_percent: attendeeProgressMap[email] || 0,
            certificate_eligible: false,
            eligibility_reason: '',
          };
        } else {
          if (!byEmail[email].student_name && row.student_name) byEmail[email].student_name = row.student_name;
          if (!byEmail[email].student_phone && row.student_phone) byEmail[email].student_phone = row.student_phone;
          if (!byEmail[email].institution && row.institution) byEmail[email].institution = row.institution;
        }
        byEmail[email].sessions_attended += 1;
      });
    });

    mergedAttendees = Object.keys(byEmail).map(function (email) {
      var rec = byEmail[email];
      rec.total_sessions = totalSessions;
      rec.attendance_percent = totalSessions > 0
        ? Math.min(100, Math.round((rec.sessions_attended / totalSessions) * 100))
        : 0;
      rec.website_progress_percent = attendeeProgressMap[email] || 0;

      var meetsAttendance = totalSessions > 0 && rec.attendance_percent >= minThreshold;
      var meetsLms = attendeeActiveModulesCount > 0 && rec.website_progress_percent === 100;
      if (Object.prototype.hasOwnProperty.call(overrides, email)) {
        rec.certificate_eligible = Boolean(overrides[email]);
        rec.eligibility_reason = 'Manual';
      } else if (meetsAttendance && meetsLms) {
        rec.certificate_eligible = true;
        rec.eligibility_reason = 'Attendance + LMS';
      } else if (meetsAttendance) {
        rec.certificate_eligible = true;
        rec.eligibility_reason = 'Attendance';
      } else if (meetsLms) {
        rec.certificate_eligible = true;
        rec.eligibility_reason = '100% LMS';
      } else {
        rec.certificate_eligible = false;
        rec.eligibility_reason = '';
      }
      return rec;
    });
  }

  function renderMergedAttendees() {
    var tbody = $('zsaAttTableBody');
    var countEl = $('zsaAttCount');
    var eligCountEl = $('zsaAttEligibleCount');
    var q = ($('zsaAttSearch').value || '').trim().toLowerCase();
    var src = $('zsaAttSourceFilter').value || 'all';

    var eligibleTotal = mergedAttendees.filter(function (r) { return r.certificate_eligible; }).length;
    if (eligCountEl) eligCountEl.textContent = eligibleTotal + ' eligible';

    var list = mergedAttendees.filter(function (r) {
      var s = r.registration_source || '';
      if (src === 'website' && s.indexOf('Website') === -1) return false;
      if (src === 'google_form' && s.indexOf('Google Form') === -1) return false;
      if (src === 'eligible' && !r.certificate_eligible) return false;
      if (q) {
        var hay = [r.student_name, r.student_email, r.student_phone, r.institution].join(' ').toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });
    if (countEl) countEl.textContent = list.length + ' of ' + mergedAttendees.length + ' learner(s)';
    tbody.replaceChildren();
    if (!list.length) {
      tbody.innerHTML = '<tr><td colspan="5" class="px-3 py-5 text-center text-slate-500 text-xs">No attendees matching this filter.</td></tr>';
      return;
    }
    var overrides = activeAttendeeProg ? getProgOverrides(activeAttendeeProg.id) : {};
    list.forEach(function (r) {
      var tr = document.createElement('tr');
      tr.className = 'border-t border-slate-200 dark:border-white/10 text-xs';
      var srcClass = r.registration_source === 'Website + Google Form'
        ? 'bg-indigo-100 text-indigo-800'
        : r.registration_source === 'Website'
          ? 'bg-teal-100 text-teal-800'
          : r.registration_source === 'Attendance Sheet'
            ? 'bg-sky-100 text-sky-800'
            : 'bg-amber-100 text-amber-800';
      var sessHtml = r.total_sessions > 0
        ? '<span class="font-mono font-bold">' + r.sessions_attended + ' / ' + r.total_sessions + '</span> <span class="text-slate-500">· ' + r.attendance_percent + '%</span>'
        : '<span class="text-slate-400">—</span>';
      var lmsHtml = attendeeActiveModulesCount > 0
        ? '<div class="flex items-center gap-2 min-w-[96px]"><div class="flex-1 h-1.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden"><div class="h-full bg-teal-600" style="width:' + r.website_progress_percent + '%"></div></div><span class="font-mono font-bold">' + r.website_progress_percent + '%</span></div>'
        : '<span class="text-slate-400">—</span>';

      tr.innerHTML =
        '<td class="px-3 py-2"><p class="font-semibold text-slate-900 dark:text-white">' + esc(r.student_name) + '</p><p class="text-[11px] text-slate-500">' + esc(r.student_email) + (r.student_phone ? ' · ' + esc(r.student_phone) : '') + '</p>' + (r.institution ? '<p class="text-[10px] text-slate-400">' + esc(r.institution) + '</p>' : '') + '</td>' +
        '<td class="px-3 py-2 whitespace-nowrap"><span class="px-2 py-0.5 rounded-full text-[10px] font-bold ' + srcClass + '">' + esc(r.registration_source) + '</span></td>' +
        '<td class="px-3 py-2 whitespace-nowrap">' + sessHtml + '</td>' +
        '<td class="px-3 py-2 whitespace-nowrap">' + lmsHtml + '</td>';

      var tdElig = document.createElement('td');
      tdElig.className = 'px-3 py-2 whitespace-nowrap';
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.title = 'Click to manually toggle certificate eligibility';
      btn.className = r.certificate_eligible
        ? 'px-2.5 py-1 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 hover:bg-emerald-200 transition-colors'
        : 'px-2.5 py-1 rounded-full text-[10px] font-bold bg-slate-200 text-slate-600 dark:bg-slate-700 dark:text-slate-300 hover:bg-slate-300 transition-colors';
      btn.textContent = r.certificate_eligible ? 'Eligible' : 'Not Eligible';
      btn.addEventListener('click', function () {
        overrides[r.student_email] = !r.certificate_eligible;
        rebuildMergedAttendees();
        renderMergedAttendees();
      });
      tdElig.appendChild(btn);
      if (r.eligibility_reason) {
        var rsn = document.createElement('span');
        rsn.className = 'block text-[9.5px] text-slate-500 mt-0.5';
        rsn.textContent = r.eligibility_reason;
        tdElig.appendChild(rsn);
      }
      tr.appendChild(tdElig);
      tbody.appendChild(tr);
    });
  }

  function findCol(row, patterns) {
    var keys = Object.keys(row);
    for (var i = 0; i < patterns.length; i++) {
      for (var j = 0; j < keys.length; j++) {
        if (patterns[i].test(keys[j].trim())) return String(row[keys[j]] == null ? '' : row[keys[j]]).trim();
      }
    }
    return '';
  }

  async function handleAttendanceFilesImport(fileList) {
    if (!fileList || !fileList.length || !activeAttendeeProg) return;
    var msg = $('zsaAttMsg');
    var labelInp = $('zsaAttSessionLabel');
    var customBase = labelInp ? labelInp.value.trim() : '';
    var files = Array.prototype.slice.call(fileList);
    var sessions = getProgSessions(activeAttendeeProg.id);
    var persistPayloadByEmail = {};
    var importedSessions = 0;
    var totalUniqueRows = 0;

    try {
      for (var i = 0; i < files.length; i++) {
        var file = files[i];
        var rows = await parseAttendanceFile(file);
        if (!rows.length) continue;

        var rowsByEmail = {};
        rows.forEach(function (r) {
          var email = findCol(r, [/^email$/i, /e-?mail/i]).toLowerCase();
          if (!email || email.indexOf('@') === -1) return;
          var name = findCol(r, [/^full\s*name$/i, /^name$/i, /student\s*name/i, /your\s*name/i, /participant/i]);
          var phone = findCol(r, [/phone/i, /whatsapp/i, /mobile/i, /contact/i]);
          var inst = findCol(r, [/institution/i, /university/i, /organization/i, /college/i, /affiliation/i]);
          if (!rowsByEmail[email]) {
            rowsByEmail[email] = {
              student_name: name || email.split('@')[0],
              student_email: email,
              student_phone: phone,
              institution: inst,
            };
          } else {
            if (!rowsByEmail[email].student_name && name) rowsByEmail[email].student_name = name;
            if (!rowsByEmail[email].student_phone && phone) rowsByEmail[email].student_phone = phone;
            if (!rowsByEmail[email].institution && inst) rowsByEmail[email].institution = inst;
          }
          persistPayloadByEmail[email] = {
            program_id: activeAttendeeProg.slug,
            program_title: activeAttendeeProg.title,
            student_name: rowsByEmail[email].student_name,
            student_email: email,
            student_phone: rowsByEmail[email].student_phone,
            institution: rowsByEmail[email].institution,
            source: 'google_form',
            status: 'registered',
          };
        });

        var count = Object.keys(rowsByEmail).length;
        if (!count) continue;
        var label = customBase
          ? (files.length === 1 ? customBase : customBase + ' ' + (i + 1))
          : cleanLabelFromFilename(file.name);
        sessions.push({
          id: 'sess_' + Date.now() + '_' + i,
          label: label,
          fileName: file.name,
          rowsByEmail: rowsByEmail,
          count: count,
        });
        importedSessions += 1;
        totalUniqueRows += count;
      }

      if (!importedSessions) {
        throw new Error('No valid email rows found in the selected file(s).');
      }

      // Persist unique emails to Supabase program_attendees best-effort so Google Form history stays synced
      var payload = Object.keys(persistPayloadByEmail).map(function (k) { return persistPayloadByEmail[k]; });
      if (payload.length) {
        try {
          var ctx = await getSupabaseAndSession();
          var upRes = await ctx.client.from('program_attendees').upsert(payload, { onConflict: 'program_id,student_email' });
          if (upRes.error) {
            await ctx.client.from('program_attendees').insert(payload);
          }
        } catch (_) {}
      }

      if (labelInp) labelInp.value = '';
      rebuildMergedAttendees();
      renderSessionChips();
      renderMergedAttendees();
      showToast(msg, 'Added ' + importedSessions + ' session file(s) (' + totalUniqueRows + ' unique email rows). Duplicate emails within a session were counted once.', 'success');
    } catch (err) {
      showToast(msg, err.message || 'Could not import attendance file(s).', 'error');
    }
  }

  function exportCombinedAttendeesCsv() {
    if (!activeAttendeeProg || !mergedAttendees.length) {
      return showToast($('zsaAttMsg'), 'No attendees to export.', 'error');
    }
    var cols = [
      'student_name',
      'student_email',
      'student_phone',
      'institution',
      'registration_source',
      'sessions_attended',
      'total_sessions',
      'attendance_percent',
      'website_progress_percent',
      'certificate_eligible',
    ];
    window.ZSA_ADMIN_SB.downloadCsv(
      'ZSA-Master-Attendance-' + activeAttendeeProg.slug + '.csv',
      cols,
      mergedAttendees
    );
  }

  function exportEligibleForCertificatesCsv() {
    if (!activeAttendeeProg) return;
    var eligible = mergedAttendees.filter(function (r) { return r.certificate_eligible; });
    if (!eligible.length) {
      return showToast($('zsaAttMsg'), 'No eligible learners found. Lower the Min Attendance % or toggle eligibility manually.', 'error');
    }
    var today = new Date().toISOString().slice(0, 10);
    var tier = activeAttendeeProg.tier === 'paid' ? 'paid' : 'free';
    var certType = tier === 'paid' ? 'completion' : 'participation';
    var rows = eligible.map(function (r) {
      return {
        student_name: r.student_name,
        student_email: r.student_email,
        student_phone: r.student_phone || '',
        course_title: activeAttendeeProg.title,
        course_description: activeAttendeeProg.short_summary || '',
        issue_date: today,
        program_tier: tier,
        certificate_type: certType,
        is_scholarship_waiver: false,
      };
    });
    window.ZSA_ADMIN_SB.downloadCsv(
      'ZSA-Eligible-Certificates-' + activeAttendeeProg.slug + '.csv',
      CERT_CSV_COLUMNS,
      rows
    );
  }

  // ---------------------------------------------------------------------------
  // Recorded Course Modules / Lessons Builder (YouTube Unlisted)
  // ---------------------------------------------------------------------------
  function extractYtId(url) {
    if (window.ZSA && window.ZSA.youtube && window.ZSA.youtube.extractYouTubeVideoId) {
      return window.ZSA.youtube.extractYouTubeVideoId(url);
    }
    var raw = String(url || '').trim();
    if (/^[A-Za-z0-9_-]{11}$/.test(raw)) return raw;
    try {
      var u = new URL(/^https?:\/\//i.test(raw) ? raw : 'https://' + raw);
      var host = u.hostname.toLowerCase().replace(/^(www|m)\./, '');
      var cand = host === 'youtu.be'
        ? (u.pathname.split('/').filter(Boolean)[0] || '')
        : (u.pathname === '/watch' ? (u.searchParams.get('v') || '') : ((u.pathname.match(/^\/(?:embed|shorts|live|v)\/([A-Za-z0-9_-]{11})/) || [])[1] || ''));
      return /^[A-Za-z0-9_-]{11}$/.test(cand) ? cand : '';
    } catch (_) {
      return '';
    }
  }

  function updateYtPreview() {
    var box = $('zsaModYtPreview');
    var input = $('zsaModVideoUrl');
    if (!box || !input) return;
    var val = input.value.trim();
    if (!val) {
      box.classList.add('hidden');
      box.innerHTML = '';
      return;
    }
    var vid = extractYtId(val);
    if (!vid) {
      box.className = 'rounded-xl border border-red-300 bg-red-50 dark:bg-red-500/10 p-2.5 text-xs text-red-700 dark:text-red-300';
      box.innerHTML = '<i class="fas fa-circle-xmark mr-1"></i>Invalid YouTube URL. Paste a valid <code>youtube.com/watch?v=...</code>, <code>youtu.be/...</code>, or <code>embed/...</code> link.';
      return;
    }
    var thumb = 'https://i.ytimg.com/vi/' + vid + '/hqdefault.jpg';
    box.className = 'rounded-xl border border-emerald-300 dark:border-emerald-500/30 bg-emerald-50/60 dark:bg-emerald-500/10 p-2.5 flex items-center gap-3';
    box.innerHTML =
      '<img src="' + esc(thumb) + '" alt="YouTube thumbnail" class="w-24 h-14 object-cover rounded-lg border border-slate-200 shrink-0">' +
      '<div class="min-w-0 text-xs">' +
      '<p class="font-bold text-emerald-700 dark:text-emerald-300"><i class="fas fa-circle-check mr-1"></i>Valid YouTube Video</p>' +
      '<p class="font-mono text-[11px] text-slate-600 dark:text-slate-300">Video ID: ' + esc(vid) + '</p>' +
      '</div>';
  }

  function resetModuleForm() {
    $('zsaModId').value = '';
    $('zsaModFormTitle').textContent = 'Add Lesson';
    $('zsaModCancelEditBtn').classList.add('hidden');
    $('zsaModTitle').value = '';
    $('zsaModVideoUrl').value = '';
    $('zsaModDuration').value = '';
    $('zsaModResourceUrl').value = '';
    $('zsaModUnlockAt').value = '';
    $('zsaModDesc').value = '';
    $('zsaModPreview').checked = false;
    $('zsaModSaveBtn').textContent = 'Save Lesson';
    updateYtPreview();
    hideEl($('zsaModMsg'));
  }

  function editModule(mod) {
    $('zsaModId').value = mod.id;
    $('zsaModFormTitle').textContent = 'Edit Lesson';
    $('zsaModCancelEditBtn').classList.remove('hidden');
    $('zsaModTitle').value = mod.title || '';
    $('zsaModVideoUrl').value = mod.video_url || (mod.youtube_video_id ? 'https://youtu.be/' + mod.youtube_video_id : '');
    $('zsaModDuration').value = Number(mod.duration_minutes) > 0 ? String(mod.duration_minutes) : '';
    $('zsaModResourceUrl').value = mod.resource_url || '';
    $('zsaModUnlockAt').value = mod.unlock_at ? isoToDatetimeLocal(mod.unlock_at) : '';
    $('zsaModDesc').value = mod.description || '';
    $('zsaModPreview').checked = Boolean(mod.is_preview);
    $('zsaModSaveBtn').textContent = 'Update Lesson';
    updateYtPreview();
    $('zsaModTitle').focus();
  }

  async function openModulesModal(prog) {
    activeModulesProg = prog;
    $('zsaModProgTitle').textContent = prog.title + ' · ' + String(prog.course_mode || 'live').toUpperCase();
    resetModuleForm();
    $('zsaModulesModal').classList.remove('hidden');
    $('zsaModulesModal').classList.add('flex');
    await loadModules();
  }

  async function loadModules() {
    if (!activeModulesProg) return;
    var listEl = $('zsaModList');
    var msg = $('zsaModMsg');
    listEl.innerHTML = '<p class="text-xs text-slate-500 py-4 text-center">Loading lessons…</p>';
    try {
      var ctx = await getSupabaseAndSession();
      var res = await ctx.client
        .from('course_modules')
        .select('*')
        .eq('program_id', activeModulesProg.id)
        .order('module_order', { ascending: true })
        .order('created_at', { ascending: true });
      if (res.error) throw res.error;
      currentModules = res.data || [];
      renderModules();
    } catch (err) {
      listEl.innerHTML = '';
      showToast(msg, err.message || 'Could not load lessons.', 'error');
    }
  }

  function renderModules() {
    var wrap = $('zsaModList');
    if (!wrap) return;
    wrap.replaceChildren();
    if (!currentModules.length) {
      wrap.innerHTML = '<p class="text-xs text-slate-500 py-4 text-center border border-dashed border-slate-300 dark:border-white/15 rounded-2xl">No lessons yet. Add your first YouTube Unlisted lesson above.</p>';
      return;
    }
    currentModules.forEach(function (mod, idx) {
      var row = document.createElement('div');
      row.className = 'rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-dark-900/60 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3';
      var thumb = mod.youtube_video_id ? 'https://i.ytimg.com/vi/' + mod.youtube_video_id + '/mqdefault.jpg' : '';
      var meta = [
        Number(mod.duration_minutes) > 0 ? mod.duration_minutes + ' min' : '',
        mod.is_preview ? 'Free Preview' : '',
        mod.unlock_at ? 'Unlocks ' + fmtDateTime(mod.unlock_at) : '',
        mod.resource_url ? 'Has Notes' : '',
      ].filter(Boolean).join(' · ');

      var left = document.createElement('div');
      left.className = 'flex items-center gap-3 min-w-0';
      left.innerHTML =
        (thumb ? '<img src="' + esc(thumb) + '" alt="Lesson thumbnail" class="w-20 h-12 rounded-lg object-cover border border-slate-200 shrink-0">' : '') +
        '<div class="min-w-0">' +
        '<p class="text-sm font-bold text-slate-900 dark:text-white truncate">' + (idx + 1) + '. ' + esc(mod.title) + '</p>' +
        '<p class="text-[11px] text-slate-500">' + esc(meta || ('ID: ' + (mod.youtube_video_id || '—'))) + '</p>' +
        '</div>';

      var btns = document.createElement('div');
      btns.className = 'flex flex-wrap items-center gap-1.5 shrink-0';

      var upBtn = document.createElement('button');
      upBtn.type = 'button';
      upBtn.disabled = idx === 0;
      upBtn.title = 'Move Up';
      upBtn.className = 'w-7 h-7 rounded-full border border-slate-300 dark:border-white/15 text-xs disabled:opacity-40';
      upBtn.innerHTML = '<i class="fas fa-arrow-up"></i>';
      upBtn.addEventListener('click', function () { moveModule(idx, -1); });

      var downBtn = document.createElement('button');
      downBtn.type = 'button';
      downBtn.disabled = idx === currentModules.length - 1;
      downBtn.title = 'Move Down';
      downBtn.className = 'w-7 h-7 rounded-full border border-slate-300 dark:border-white/15 text-xs disabled:opacity-40';
      downBtn.innerHTML = '<i class="fas fa-arrow-down"></i>';
      downBtn.addEventListener('click', function () { moveModule(idx, 1); });

      var editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'px-3 py-1 rounded-full border border-slate-300 dark:border-white/15 text-xs font-semibold';
      editBtn.textContent = 'Edit';
      editBtn.addEventListener('click', function () { editModule(mod); });

      var delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'px-3 py-1 rounded-full bg-red-50 dark:bg-red-500/10 text-red-600 text-xs font-semibold';
      delBtn.textContent = 'Delete';
      delBtn.addEventListener('click', function () { deleteModule(mod); });

      btns.append(upBtn, downBtn, editBtn, delBtn);
      row.append(left, btns);
      wrap.appendChild(row);
    });
  }

  async function saveModuleForm(e) {
    e.preventDefault();
    if (!activeModulesProg) return;
    var msg = $('zsaModMsg');
    var id = $('zsaModId').value.trim();
    var videoUrl = $('zsaModVideoUrl').value.trim();
    var vid = extractYtId(videoUrl);
    if (!vid) {
      return showToast(msg, 'Please paste a valid YouTube Unlisted video URL.', 'error');
    }
    var durMin = Math.max(0, Number($('zsaModDuration').value || 0));
    var payload = {
      program_id: activeModulesProg.id,
      title: $('zsaModTitle').value.trim(),
      video_url: videoUrl,
      youtube_video_id: vid,
      duration_minutes: durMin,
      duration_seconds: Math.round(durMin * 60),
      resource_url: $('zsaModResourceUrl').value.trim() || null,
      unlock_at: datetimeLocalToIso($('zsaModUnlockAt').value),
      description: $('zsaModDesc').value.trim(),
      is_preview: $('zsaModPreview').checked,
      is_active: true,
    };
    if (!id) {
      payload.module_order = currentModules.length
        ? Math.max.apply(null, currentModules.map(function (m) { return Number(m.module_order || 0); })) + 1
        : 0;
    }
    try {
      var ctx = await getSupabaseAndSession();
      var res = id
        ? await ctx.client.from('course_modules').update(payload).eq('id', id)
        : await ctx.client.from('course_modules').insert(payload);
      if (res.error) throw res.error;
      resetModuleForm();
      showToast(msg, id ? 'Lesson updated.' : 'Lesson added.', 'success');
      await loadModules();
    } catch (err) {
      showToast(msg, err.message || 'Could not save lesson.', 'error');
    }
  }

  async function moveModule(index, dir) {
    var swapIdx = index + dir;
    if (swapIdx < 0 || swapIdx >= currentModules.length) return;
    var a = currentModules[index];
    var b = currentModules[swapIdx];
    try {
      var ctx = await getSupabaseAndSession();
      var orderA = index;
      var orderB = swapIdx;
      var r1 = await ctx.client.from('course_modules').update({ module_order: orderB }).eq('id', a.id);
      var r2 = await ctx.client.from('course_modules').update({ module_order: orderA }).eq('id', b.id);
      if (r1.error) throw r1.error;
      if (r2.error) throw r2.error;
      await loadModules();
    } catch (err) {
      showToast($('zsaModMsg'), err.message || 'Could not reorder lesson.', 'error');
    }
  }

  async function deleteModule(mod) {
    if (!confirm('Delete lesson "' + mod.title + '"? Learner progress rows for this lesson will also be removed.')) return;
    try {
      var ctx = await getSupabaseAndSession();
      var res = await ctx.client.from('course_modules').delete().eq('id', mod.id);
      if (res.error) throw res.error;
      if ($('zsaModId').value === mod.id) resetModuleForm();
      await loadModules();
    } catch (err) {
      showToast($('zsaModMsg'), err.message || 'Could not delete lesson.', 'error');
    }
  }

  // ---------------------------------------------------------------------------
  // Learner Progress Modal & CSV Export
  // ---------------------------------------------------------------------------
  async function openProgressModal(prog) {
    activeProgressProg = prog;
    $('zsaProgStatsTitle').textContent = prog.title;
    $('zsaProgressSearch').value = '';
    $('zsaProgressModal').classList.remove('hidden');
    $('zsaProgressModal').classList.add('flex');
    await loadLearnerProgress();
  }

  async function loadLearnerProgress() {
    if (!activeProgressProg) return;
    var tbody = $('zsaProgressTableBody');
    var msg = $('zsaProgressMsg');
    hideEl(msg);
    tbody.innerHTML = '<tr><td colspan="6" class="px-4 py-6 text-center text-slate-500 text-xs">Loading learner progress…</td></tr>';
    try {
      var ctx = await getSupabaseAndSession();
      var [modRes, payRes, prRes, certRes] = await Promise.all([
        ctx.client.from('course_modules').select('id').eq('program_id', activeProgressProg.id).eq('is_active', true),
        ctx.client.from('payments').select('user_id, student_name, student_email, status, reviewed_at, created_at, access_expires_at, program_id')
          .eq('status', 'approved')
          .or('program_id.eq.' + activeProgressProg.slug + ',program_id.eq.' + activeProgressProg.id),
        ctx.client.from('course_progress').select('user_id, module_id, is_completed, last_watched_at').eq('program_id', activeProgressProg.id),
        ctx.client.from('certificates').select('verify_code, user_id, student_email, course_title').ilike('course_title', activeProgressProg.title),
      ]);
      if (modRes.error) throw modRes.error;
      if (payRes.error) throw payRes.error;
      if (prRes.error) throw prRes.error;

      var activeModuleIds = {};
      ((modRes && modRes.data) || []).forEach(function (m) { activeModuleIds[m.id] = true; });
      var totalLessons = Object.keys(activeModuleIds).length;

      var progByUser = {};
      ((prRes && prRes.data) || []).forEach(function (r) {
        if (!progByUser[r.user_id]) progByUser[r.user_id] = { done: 0, lastAt: null };
        if (r.is_completed && activeModuleIds[r.module_id]) progByUser[r.user_id].done += 1;
        if (r.last_watched_at && (!progByUser[r.user_id].lastAt || r.last_watched_at > progByUser[r.user_id].lastAt)) {
          progByUser[r.user_id].lastAt = r.last_watched_at;
        }
      });

      var certByKey = {};
      ((certRes && certRes.data) || []).forEach(function (c) {
        if (c.user_id) certByKey['uid:' + c.user_id] = c.verify_code;
        if (c.student_email) certByKey['em:' + String(c.student_email).trim().toLowerCase()] = c.verify_code;
      });

      var seenUsers = {};
      currentLearnerProgress = [];
      ((payRes && payRes.data) || []).forEach(function (pay) {
        var key = pay.user_id || String(pay.student_email || '').toLowerCase();
        if (seenUsers[key]) return;
        seenUsers[key] = true;
        var st = progByUser[pay.user_id] || { done: 0, lastAt: null };
        var pct = totalLessons > 0 ? Math.min(100, Math.round((st.done / totalLessons) * 100)) : 0;
        var acc = (window.ZSA && window.ZSA.coursePlayer)
          ? window.ZSA.coursePlayer.computeAccessInfo(activeProgressProg, pay)
          : { label: Number(activeProgressProg.access_duration_days) > 0 ? activeProgressProg.access_duration_days + 'd' : 'Lifetime Access', expired: false };
        var certCode = certByKey['uid:' + pay.user_id] || certByKey['em:' + String(pay.student_email || '').trim().toLowerCase()] || '';
        currentLearnerProgress.push({
          student_name: pay.student_name || 'Learner',
          student_email: pay.student_email || '',
          completed_lessons: st.done,
          total_lessons: totalLessons,
          progress_percent: pct,
          last_watched_at: st.lastAt || '',
          access_status: acc.label,
          access_expired: acc.expired,
          certificate_code: certCode,
        });
      });

      renderLearnerProgress();
    } catch (err) {
      tbody.innerHTML = '';
      showToast(msg, err.message || 'Could not load learner progress.', 'error');
    }
  }

  function renderLearnerProgress() {
    var tbody = $('zsaProgressTableBody');
    var q = ($('zsaProgressSearch').value || '').trim().toLowerCase();
    var filtered = currentLearnerProgress.filter(function (r) {
      return !q || r.student_name.toLowerCase().indexOf(q) !== -1 || r.student_email.toLowerCase().indexOf(q) !== -1;
    });
    $('zsaProgressSummary').textContent = filtered.length + ' learner' + (filtered.length === 1 ? '' : 's');
    tbody.replaceChildren();
    if (!filtered.length) {
      tbody.innerHTML = '<tr><td colspan="6" class="px-4 py-6 text-center text-slate-500 text-xs">No enrolled learners found.</td></tr>';
      return;
    }
    filtered.forEach(function (r) {
      var tr = document.createElement('tr');
      tr.className = 'border-t border-slate-200 dark:border-white/10';
      var certHtml = r.certificate_code
        ? '<a href="/verify.html?id=' + encodeURIComponent(r.certificate_code) + '" target="_blank" rel="noopener noreferrer" class="font-mono text-xs text-emerald-700 dark:text-emerald-300 underline">' + esc(r.certificate_code) + '</a>'
        : r.progress_percent === 100 && r.total_lessons > 0
          ? '<span class="text-xs font-semibold text-amber-700 dark:text-amber-300">Eligible</span>'
          : '<span class="text-xs text-slate-400">In progress</span>';

      tr.innerHTML =
        '<td class="px-3 py-2.5"><p class="font-semibold text-slate-900 dark:text-white">' + esc(r.student_name) + '</p><p class="text-[11px] text-slate-500">' + esc(r.student_email) + '</p></td>' +
        '<td class="px-3 py-2.5 whitespace-nowrap font-mono text-xs">' + r.completed_lessons + ' / ' + r.total_lessons + '</td>' +
        '<td class="px-3 py-2.5 min-w-[140px]"><div class="flex items-center gap-2"><div class="flex-1 h-2 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden"><div class="h-full bg-teal-600" style="width:' + r.progress_percent + '%"></div></div><span class="text-xs font-bold tabular-nums">' + r.progress_percent + '%</span></div></td>' +
        '<td class="px-3 py-2.5 whitespace-nowrap text-xs text-slate-600 dark:text-slate-300">' + (r.last_watched_at ? esc(fmtDateTime(r.last_watched_at)) : 'Never') + '</td>' +
        '<td class="px-3 py-2.5 whitespace-nowrap text-xs ' + (r.access_expired ? 'text-red-600 font-semibold' : 'text-emerald-700 dark:text-emerald-300') + '">' + esc(r.access_status) + '</td>' +
        '<td class="px-3 py-2.5 whitespace-nowrap">' + certHtml + '</td>';
      tbody.appendChild(tr);
    });
  }

  function exportProgressCsv() {
    if (!activeProgressProg || !currentLearnerProgress.length) {
      return showToast($('zsaProgressMsg'), 'No learner progress data to export.', 'error');
    }
    var cols = ['student_name', 'student_email', 'completed_lessons', 'total_lessons', 'progress_percent', 'last_watched_at', 'access_status', 'certificate_code'];
    window.ZSA_ADMIN_SB.downloadCsv(
      'ZSA-Progress-' + activeProgressProg.slug + '.csv',
      cols,
      currentLearnerProgress
    );
  }

  // ---------------------------------------------------------------------------
  // Tab: Signatories & Instructors (Reusable Presets)
  // ---------------------------------------------------------------------------
  async function loadSignatories() {
    var msg = $('zsaSigAdminMsg');
    hideEl(msg);
    try {
      var ctx = await getSupabaseAndSession();
      var res = await ctx.client.from('signatories').select('*').order('display_order', { ascending: true }).order('created_at', { ascending: true });
      if (res.error) throw res.error;
      allSignatories = res.data || [];
      renderSignatories();
      window.dispatchEvent(new CustomEvent('zsa-signatories-updated', { detail: allSignatories }));
    } catch (err) {
      showToast(msg, err.message || 'Could not load signatories.', 'error');
    }
  }

  function renderSignatories() {
    var wrap = $('zsaSignatoriesList');
    if (!wrap) return;
    wrap.replaceChildren();
    if (!allSignatories.length) {
      wrap.innerHTML = '<p class="text-sm text-slate-500 py-4 text-center">No signatories or instructors added yet.</p>';
      return;
    }
    allSignatories.forEach(function (s) {
      var card = document.createElement('article');
      card.className = 'rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50/70 dark:bg-dark-900/50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4';
      var sigPreview = s.signature_url
        ? '<img src="' + esc(s.signature_url) + '" alt="Signature" class="h-10 max-w-[140px] object-contain bg-white rounded border border-slate-200 px-2 py-0.5">'
        : '<span class="font-serif italic font-bold text-lg text-navy dark:text-sky-200">' + esc(s.signature_text || s.full_name) + '</span>';
      var avatar = s.photo_url
        ? '<img src="' + esc(s.photo_url) + '" alt="' + esc(s.full_name) + '" class="w-11 h-11 rounded-full object-cover border border-slate-200 shrink-0">'
        : '';
      card.innerHTML =
        '<div class="flex items-center gap-3 min-w-0">' + avatar +
        '<div class="min-w-0 space-y-0.5">' +
        '<div class="flex flex-wrap items-center gap-1.5">' +
        '<strong class="text-sm text-slate-900 dark:text-white">' + esc(s.full_name) + '</strong>' +
        (s.is_instructor ? '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-sky-100 text-sky-800">Instructor</span>' : '') +
        (s.is_default ? '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-700">Default</span>' : '') +
        '</div>' +
        '<p class="text-xs text-slate-600 dark:text-slate-300">' + esc(s.designation || '—') + (s.affiliation ? ' · ' + esc(s.affiliation) : '') + '</p>' +
        '<div class="pt-1">' + sigPreview + '</div></div></div>';

      var btns = document.createElement('div');
      btns.className = 'flex flex-wrap gap-2 shrink-0';
      var editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'px-3 py-1.5 rounded-full border border-slate-300 dark:border-white/15 text-xs font-semibold';
      editBtn.textContent = 'Edit';
      editBtn.addEventListener('click', function () { openSignatoryModal(s); });
      var delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'px-3 py-1.5 rounded-full bg-red-50 dark:bg-red-500/10 text-red-600 text-xs font-semibold';
      delBtn.textContent = 'Delete';
      delBtn.addEventListener('click', async function () {
        if (!confirm('Delete "' + s.full_name + '"?')) return;
        var ctx = await getSupabaseAndSession();
        var res = await ctx.client.from('signatories').delete().eq('id', s.id);
        if (res.error) return showToast($('zsaSigAdminMsg'), res.error.message, 'error');
        loadSignatories();
      });
      btns.append(editBtn, delBtn);
      card.appendChild(btns);
      wrap.appendChild(card);
    });
  }

  function openSignatoryModal(s) {
    hideEl($('zsaSigModalMsg'));
    $('zsaSigModalTitle').textContent = s ? 'Edit Signatory / Instructor' : 'Add Signatory / Instructor';
    $('zsaSigId').value = s ? s.id : '';
    $('zsaSigFullName').value = s ? s.full_name : '';
    $('zsaSigDesignation').value = s ? (s.designation || '') : '';
    $('zsaSigAffiliation').value = s ? (s.affiliation || '') : '';
    $('zsaSigUrl').value = s ? (s.signature_url || '') : '';
    $('zsaSigText').value = s ? (s.signature_text || '') : '';
    $('zsaSigPhotoUrl').value = s ? (s.photo_url || '') : '';
    $('zsaSigOrder').value = s ? (s.display_order || 0) : 0;
    $('zsaSigIsInstructor').checked = s ? Boolean(s.is_instructor) : false;
    $('zsaSigIsDefault').checked = s ? Boolean(s.is_default) : false;
    $('zsaSigModal').classList.remove('hidden');
    $('zsaSigModal').classList.add('flex');
  }

  async function saveSignatoryForm(e) {
    e.preventDefault();
    var msg = $('zsaSigModalMsg');
    hideEl(msg);
    var id = $('zsaSigId').value.trim();
    var payload = {
      full_name: $('zsaSigFullName').value.trim(),
      designation: $('zsaSigDesignation').value.trim(),
      affiliation: $('zsaSigAffiliation').value.trim(),
      signature_url: $('zsaSigUrl').value.trim(),
      signature_text: $('zsaSigText').value.trim(),
      photo_url: $('zsaSigPhotoUrl').value.trim(),
      display_order: Number($('zsaSigOrder').value || 0),
      is_instructor: $('zsaSigIsInstructor').checked,
      is_default: $('zsaSigIsDefault').checked,
    };
    if (!payload.full_name) return showToast(msg, 'Full name is required.', 'error');
    try {
      var ctx = await getSupabaseAndSession();
      var res = id
        ? await ctx.client.from('signatories').update(payload).eq('id', id)
        : await ctx.client.from('signatories').insert(payload);
      if (res.error) throw res.error;
      $('zsaSigModal').classList.add('hidden');
      $('zsaSigModal').classList.remove('flex');
      showToast($('zsaSigAdminMsg'), 'Saved: ' + payload.full_name, 'success');
      loadSignatories();
    } catch (err) {
      showToast(msg, err.message || 'Could not save signatory.', 'error');
    }
  }

  // ---------------------------------------------------------------------------
  // Tab: Partners & Collaborations
  // ---------------------------------------------------------------------------
  // ---------------------------------------------------------------------------
  // Tab: News & Live Updates (public.announcements ticker)
  // ---------------------------------------------------------------------------
  async function loadAnnouncements() {
    var listEl = $('zsaNewsAdminList');
    var msg = $('zsaNewsAdminMsg');
    hideEl(msg);
    if (!listEl) return;
    listEl.innerHTML = '<p class="text-xs text-slate-500 py-4 text-center">Loading announcements…</p>';
    try {
      var ctx = await getSupabaseAndSession();
      var res = await ctx.client.from('announcements').select('*').order('display_order', { ascending: true }).order('created_at', { ascending: false });
      if (res.error) throw res.error;
      var rows = Array.isArray(res.data) ? res.data : [];
      listEl.replaceChildren();
      if (!rows.length) {
        listEl.innerHTML = '<p class="text-sm text-slate-500 py-4 text-center">No live ticker announcements yet. Add one above.</p>';
        return;
      }
      rows.forEach(function (item) {
        var card = document.createElement('article');
        card.className = 'rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50/70 dark:bg-dark-900/50 p-4 flex flex-wrap items-center justify-between gap-3';
        card.innerHTML =
          '<div class="min-w-0 flex-1 space-y-1">' +
          '<div class="flex flex-wrap items-center gap-2">' +
          '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-sky-100 text-sky-800">' + esc(item.badge || 'LIVE') + '</span>' +
          '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold ' + (item.is_active ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200 text-slate-600') + '">' + (item.is_active ? 'Active' : 'Hidden') + '</span>' +
          (item.date_label ? '<span class="text-[11px] text-slate-500">' + esc(item.date_label) + '</span>' : '') +
          '</div>' +
          '<p class="font-semibold text-sm text-slate-900 dark:text-white">' + esc(item.title) + '</p>' +
          (item.link_url ? '<p class="text-[11px] font-mono text-primary truncate">' + esc(item.link_url) + '</p>' : '') +
          '</div>';

        var btns = document.createElement('div');
        btns.className = 'flex flex-wrap gap-1.5 shrink-0';
        var toggleBtn = document.createElement('button');
        toggleBtn.type = 'button';
        toggleBtn.className = 'px-3 py-1.5 rounded-full border border-slate-300 dark:border-white/15 text-xs font-semibold';
        toggleBtn.textContent = item.is_active ? 'Hide' : 'Show';
        toggleBtn.addEventListener('click', async function () {
          var tRes = await ctx.client.from('announcements').update({ is_active: !item.is_active }).eq('id', item.id);
          if (tRes.error) return showToast(msg, tRes.error.message, 'error');
          loadAnnouncements();
        });
        var editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'px-3 py-1.5 rounded-full border border-primary/50 text-primary text-xs font-semibold';
        editBtn.textContent = 'Edit';
        editBtn.addEventListener('click', function () {
          $('zsaNewsId').value = item.id;
          $('zsaNewsBadge').value = item.badge || 'LIVE';
          $('zsaNewsTitle').value = item.title || '';
          $('zsaNewsLink').value = item.link_url || '';
          $('zsaNewsDate').value = item.date_label || '';
          $('zsaNewsOrder').value = item.display_order != null ? String(item.display_order) : '0';
          $('zsaNewsActive').checked = Boolean(item.is_active);
          $('zsaNewsCancelEditBtn').classList.remove('hidden');
          $('zsaNewsSaveBtn').textContent = 'Update Update';
          $('zsaNewsTitle').focus();
        });
        var delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'px-3 py-1.5 rounded-full bg-red-50 dark:bg-red-500/10 text-red-600 text-xs font-semibold';
        delBtn.textContent = 'Delete';
        delBtn.addEventListener('click', async function () {
          if (!confirm('Delete this announcement?')) return;
          var dRes = await ctx.client.from('announcements').delete().eq('id', item.id);
          if (dRes.error) return showToast(msg, dRes.error.message, 'error');
          loadAnnouncements();
        });
        btns.append(toggleBtn, editBtn, delBtn);
        card.appendChild(btns);
        listEl.appendChild(card);
      });
    } catch (err) {
      listEl.innerHTML = '';
      showToast(msg, err.message || 'Could not load announcements.', 'error');
    }
  }

  function resetNewsForm() {
    $('zsaNewsId').value = '';
    $('zsaNewsBadge').value = 'LIVE';
    $('zsaNewsTitle').value = '';
    $('zsaNewsLink').value = '';
    $('zsaNewsDate').value = new Date().toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
    $('zsaNewsOrder').value = '0';
    $('zsaNewsActive').checked = true;
    $('zsaNewsCancelEditBtn').classList.add('hidden');
    $('zsaNewsSaveBtn').textContent = 'Publish to Ticker';
  }

  async function saveNewsForm(e) {
    e.preventDefault();
    var msg = $('zsaNewsAdminMsg');
    var id = $('zsaNewsId').value.trim();
    var payload = {
      badge: $('zsaNewsBadge').value || 'LIVE',
      title: $('zsaNewsTitle').value.trim(),
      link_url: $('zsaNewsLink').value.trim(),
      date_label: $('zsaNewsDate').value.trim(),
      display_order: Number($('zsaNewsOrder').value || 0),
      is_active: $('zsaNewsActive').checked,
    };
    if (!payload.title) return showToast(msg, 'Title is required.', 'error');
    try {
      var ctx = await getSupabaseAndSession();
      var res = id
        ? await ctx.client.from('announcements').update(payload).eq('id', id)
        : await ctx.client.from('announcements').insert(payload);
      if (res.error) throw res.error;
      resetNewsForm();
      showToast(msg, id ? 'Announcement updated.' : 'Announcement published to top LIVE ticker!', 'success');
      loadAnnouncements();
    } catch (err) {
      showToast(msg, err.message || 'Could not save announcement.', 'error');
    }
  }

  // ---------------------------------------------------------------------------
  // Tab: Community Profile Moderation
  // ---------------------------------------------------------------------------
  async function loadCommunityModeration() {
    var listEl = $('zsaCommModList');
    var msg = $('zsaCommModMsg');
    hideEl(msg);
    if (!listEl) return;
    listEl.innerHTML = '<p class="text-xs text-slate-500 py-4 text-center">Loading public community profiles…</p>';
    try {
      var ctx = await getSupabaseAndSession();
      var res = await ctx.client.rpc('admin_list_community_profiles');
      if (res.error) throw res.error;
      var rows = Array.isArray(res.data) ? res.data : [];
      listEl.replaceChildren();
      if (!rows.length) {
        listEl.innerHTML = '<p class="text-sm text-slate-500 py-4 text-center">No members have published a community profile yet.</p>';
        return;
      }
      rows.forEach(function (m) {
        var card = document.createElement('article');
        card.className = 'rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50/70 dark:bg-dark-900/50 p-4 flex flex-wrap items-center justify-between gap-3';
        card.innerHTML =
          '<div class="min-w-0">' +
          '<p class="font-bold text-sm text-slate-900 dark:text-white">' + esc(m.full_name || 'Member') + '</p>' +
          '<p class="text-xs text-slate-500">' + esc(m.email || '') + (m.institution ? ' · ' + esc(m.institution) : '') + '</p>' +
          (m.bio ? '<p class="text-xs text-slate-600 dark:text-slate-300 mt-1 line-clamp-2">' + esc(m.bio) + '</p>' : '') +
          '</div>';
        var hideBtn = document.createElement('button');
        hideBtn.type = 'button';
        hideBtn.className = 'px-3.5 py-1.5 rounded-full bg-red-50 dark:bg-red-500/10 text-red-600 dark:text-red-300 text-xs font-semibold hover:bg-red-100';
        hideBtn.textContent = 'Hide from Community';
        hideBtn.addEventListener('click', async function () {
          if (!confirm('Hide "' + (m.full_name || m.email) + '" from the public ZSA Community directory?')) return;
          try {
            var hRes = await ctx.client.rpc('admin_set_community_visibility', { p_profile_id: m.id, p_visible: false });
            if (hRes.error) throw hRes.error;
            showToast(msg, 'Profile hidden from ZSA Community.', 'success');
            loadCommunityModeration();
          } catch (err) {
            showToast(msg, err.message || 'Could not update visibility.', 'error');
          }
        });
        card.appendChild(hideBtn);
        listEl.appendChild(card);
      });
    } catch (err) {
      listEl.innerHTML = '';
      showToast(msg, err.message || 'Could not load community profiles.', 'error');
    }
  }

  async function loadPartners() {
    var msg = $('zsaPartnerAdminMsg');
    hideEl(msg);
    try {
      var ctx = await getSupabaseAndSession();
      var res = await ctx.client
        .from('partners')
        .select('*')
        .order('display_order', { ascending: true })
        .order('created_at', { ascending: false });
      if (res.error) throw res.error;
      allPartners = res.data || [];
      // Older databases have no collaboration columns yet (supabase/partners_collaboration_upgrade.sql).
      partnersUpgraded = !(await ctx.client.from('partners').select('slug').limit(1)).error;
      renderPartners();
      window.dispatchEvent(new CustomEvent('zsa-partners-updated', { detail: allPartners }));
    } catch (err) {
      showToast(msg, err.message || 'Could not load partners.', 'error');
    }
  }

  function renderPartners() {
    var wrap = $('zsaPartnersList');
    if (!wrap) return;
    wrap.replaceChildren();
    if (!allPartners.length) {
      wrap.innerHTML = '<p class="text-sm text-slate-500 py-4 text-center">No partners added yet. Click "Add Partner" to add your first approved collaborator.</p>';
      return;
    }
    allPartners.forEach(function (p) {
      var card = document.createElement('article');
      card.className = 'rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50/70 dark:bg-dark-900/50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4';

      var logoHtml = p.logo_url
        ? '<img src="' + esc(p.logo_url) + '" alt="' + esc(p.name) + '" class="w-12 h-12 rounded-xl object-contain bg-white border border-slate-200 p-1 shrink-0">'
        : '<div class="w-12 h-12 rounded-xl bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-sm flex items-center justify-center shrink-0">' + esc(String(p.name || 'P').slice(0, 2).toUpperCase()) + '</div>';
      var statusChip = p.is_active
        ? '<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-700">Active</span>'
        : '<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-slate-200 text-slate-600">Hidden</span>';

      var left = document.createElement('div');
      left.className = 'flex items-center gap-3 min-w-0';
      left.innerHTML =
        logoHtml +
        '<div class="min-w-0">' +
        '<div class="flex flex-wrap items-center gap-2">' + statusChip + '<span class="text-xs text-slate-500">' + esc(p.partner_type || 'Partner') + '</span></div>' +
        '<h4 class="font-bold text-sm sm:text-base text-slate-900 dark:text-white truncate">' + esc(p.name) + '</h4>' +
        (p.website_url ? '<a href="' + esc(p.website_url) + '" target="_blank" rel="noopener noreferrer" class="text-xs text-primary underline truncate block">' + esc(p.website_url) + '</a>' : '') +
        '</div>';

      var btns = document.createElement('div');
      btns.className = 'flex flex-wrap gap-2 shrink-0';

      if (p.slug) {
        var pageLink = document.createElement('a');
        pageLink.href = '/partners/' + encodeURIComponent(p.slug);
        pageLink.target = '_blank';
        pageLink.rel = 'noopener';
        pageLink.className = 'px-3 py-1.5 rounded-full border border-slate-300 dark:border-white/15 text-xs font-semibold hover:border-primary';
        pageLink.textContent = 'View page';
        btns.appendChild(pageLink);
      }

      var editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'px-3 py-1.5 rounded-full border border-slate-300 dark:border-white/15 text-xs font-semibold hover:border-primary';
      editBtn.textContent = 'Edit';
      editBtn.addEventListener('click', function () { openPartnerModal(p); });

      var toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.className = 'px-3 py-1.5 rounded-full border border-amber-300 dark:border-amber-500/40 text-amber-800 dark:text-amber-300 text-xs font-semibold';
      toggleBtn.textContent = p.is_active ? 'Hide' : 'Activate';
      toggleBtn.addEventListener('click', async function () {
        var ctx = await getSupabaseAndSession();
        var res = await ctx.client.from('partners').update({ is_active: !p.is_active }).eq('id', p.id);
        if (res.error) return showToast($('zsaPartnerAdminMsg'), res.error.message, 'error');
        loadPartners();
      });

      var delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'px-3 py-1.5 rounded-full bg-red-50 dark:bg-red-500/10 text-red-600 dark:text-red-300 text-xs font-semibold';
      delBtn.textContent = 'Delete';
      delBtn.addEventListener('click', async function () {
        if (!confirm('Delete partner "' + p.name + '"?')) return;
        var ctx = await getSupabaseAndSession();
        var res = await ctx.client.from('partners').delete().eq('id', p.id);
        if (res.error) return showToast($('zsaPartnerAdminMsg'), res.error.message, 'error');
        showToast($('zsaPartnerAdminMsg'), 'Deleted partner: ' + p.name, 'success');
        loadPartners();
      });

      btns.append(editBtn, toggleBtn, delBtn);
      card.append(left, btns);
      wrap.appendChild(card);
    });
  }

  var partnersUpgraded = false;

  /** One piece of joint work in the partner form. */
  function addPartnerWork(work) {
    var w = work || {};
    var box = document.createElement('details');
    box.className = 'rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50/70 dark:bg-dark-900/50 px-3 py-2';
    box.open = !work;
    var head = document.createElement('summary');
    head.className = 'cursor-pointer text-sm font-semibold';
    box.appendChild(head);
    var grid = document.createElement('div');
    grid.className = 'grid grid-cols-1 sm:grid-cols-2 gap-3 pt-3 pb-1';
    var fields = {};
    [['title', 'Title (English) *', 'input', 200], ['title_bn', 'Title (Bangla)', 'input', 200], ['date', 'Date', 'date'], ['link', 'Link (https://... or /page)', 'input', 500],
      ['body', 'Details (English)', 'textarea', 3000], ['body_bn', 'Details (Bangla)', 'textarea', 3000]].forEach(function (f) {
      var label = document.createElement('label');
      label.className = 'block text-xs font-semibold';
      label.textContent = f[1];
      var el = document.createElement(f[2] === 'textarea' ? 'textarea' : 'input');
      if (f[2] === 'date') el.type = 'date';
      if (f[2] === 'textarea') el.rows = 3;
      if (f[3]) el.maxLength = f[3];
      el.dataset.work = f[0];
      el.className = 'mt-1 w-full rounded-xl px-3 py-2 text-sm font-normal bg-white dark:bg-dark-800 border border-slate-200 dark:border-white/10';
      el.value = w[f[0]] || '';
      label.appendChild(el);
      grid.appendChild(label);
      fields[f[0]] = el;
    });
    function name() { head.textContent = [fields.date.value, fields.title.value || fields.title_bn.value || 'New work'].filter(Boolean).join(' · '); }
    fields.title.addEventListener('input', name);
    fields.title_bn.addEventListener('input', name);
    fields.date.addEventListener('input', name);
    name();
    var remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'px-3 py-1.5 rounded-full bg-red-50 dark:bg-red-500/10 text-red-600 dark:text-red-300 text-xs font-semibold w-fit';
    remove.textContent = 'Remove this work';
    remove.addEventListener('click', function () { box.remove(); });
    grid.appendChild(remove);
    box.appendChild(grid);
    $('zsaPartnerWorks').appendChild(box);
    if (!work) fields.title.focus();
  }

  /** The new fields, checked. Throws a message for the form when something is wrong. */
  function readPartnerMore(name) {
    var slug = ($('zsaPartnerSlug').value.trim() || name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '');
    if (!slug) throw new Error('Write the page address in English letters, for example rajshahi-vet-club.');
    var from = $('zsaPartnerStart').value, to = $('zsaPartnerEnd').value;
    if (from && to && to < from) throw new Error('The end date is before the start date.');
    var works = Array.prototype.map.call($('zsaPartnerWorks').children, function (box) {
      var w = {};
      box.querySelectorAll('[data-work]').forEach(function (el) { w[el.dataset.work] = el.value.trim(); });
      return w;
    }).filter(function (w) { return Object.keys(w).some(function (k) { return w[k]; }); });
    works.forEach(function (w) {
      if (!w.title && !w.title_bn) throw new Error('Every work needs a title.');
      if (w.link && !/^(https:\/\/|\/(?![/\\]))/.test(w.link)) throw new Error('The link of "' + (w.title || w.title_bn) + '" must start with https:// or /');
    });
    return {
      slug: slug,
      name_bn: $('zsaPartnerNameBn').value.trim(),
      description_bn: $('zsaPartnerDescBn').value.trim(),
      details: $('zsaPartnerDetails').value.trim(),
      details_bn: $('zsaPartnerDetailsBn').value.trim(),
      started_on: from || null,
      ended_on: to || null,
      activities: works,
    };
  }

  function openPartnerModal(p) {
    var modal = $('zsaPartnerModal');
    hideEl($('zsaPartnerModalMsg'));
    $('zsaPartnerModalTitle').textContent = p ? 'Edit Partner' : 'Add Partner / Collaborator';
    $('zsaPartnerId').value = p ? p.id : '';
    $('zsaPartnerName').value = p ? p.name : '';
    $('zsaPartnerType').value = p ? (p.partner_type || 'Academic / Research') : 'Academic / Research';
    $('zsaPartnerLogo').value = p ? (p.logo_url || '') : '';
    $('zsaPartnerWebsite').value = p ? (p.website_url || '') : '';
    $('zsaPartnerDesc').value = p ? (p.description || '') : '';
    $('zsaPartnerOrder').value = p ? (p.display_order || 0) : 0;
    $('zsaPartnerActive').checked = p ? Boolean(p.is_active) : true;
    $('zsaPartnerUpgradeNote').classList.toggle('hidden', partnersUpgraded);
    $('zsaPartnerMore').disabled = $('zsaPartnerDescBn').disabled = !partnersUpgraded;
    $('zsaPartnerMore').classList.toggle('opacity-50', !partnersUpgraded);
    [['Slug', 'slug'], ['NameBn', 'name_bn'], ['DescBn', 'description_bn'], ['Details', 'details'], ['DetailsBn', 'details_bn'], ['Start', 'started_on'], ['End', 'ended_on']].forEach(function (f) {
      $('zsaPartner' + f[0]).value = (p && p[f[1]]) || '';
    });
    $('zsaPartnerWorks').replaceChildren();
    ((p && Array.isArray(p.activities)) ? p.activities : []).forEach(addPartnerWork);
    modal.classList.remove('hidden');
    modal.classList.add('flex');
  }

  async function savePartnerForm(e) {
    e.preventDefault();
    var msg = $('zsaPartnerModalMsg');
    hideEl(msg);
    var id = $('zsaPartnerId').value.trim();
    var payload = {
      name: $('zsaPartnerName').value.trim(),
      partner_type: $('zsaPartnerType').value.trim() || 'Academic / Research',
      logo_url: $('zsaPartnerLogo').value.trim(),
      website_url: $('zsaPartnerWebsite').value.trim(),
      description: $('zsaPartnerDesc').value.trim(),
      display_order: Number($('zsaPartnerOrder').value || 0),
      is_active: $('zsaPartnerActive').checked,
    };
    if (!payload.name) return showToast(msg, 'Partner name is required.', 'error');
    try {
      if (partnersUpgraded) Object.assign(payload, readPartnerMore(payload.name));
      var ctx = await getSupabaseAndSession();
      var res = id
        ? await ctx.client.from('partners').update(payload).eq('id', id)
        : await ctx.client.from('partners').insert(payload);
      if (res.error) throw res.error;
      $('zsaPartnerModal').classList.add('hidden');
      $('zsaPartnerModal').classList.remove('flex');
      showToast($('zsaPartnerAdminMsg'), 'Saved partner: ' + payload.name, 'success');
      await loadPartners();
    } catch (err) {
      showToast(msg, err.code === '23505' ? 'Another partner already uses this page address. Write a different one.' : (err.message || 'Could not save partner.'), 'error');
    }
  }

  // ---------------------------------------------------------------------------
  // Tab: Student Feedback & Reviews Moderation
  // ---------------------------------------------------------------------------
  var REVIEW_HELD = { edited: 'changed by its writer after you took it down', words: 'may contain abuse', contact: 'has a link, email or phone number', advert: 'looks like an advert', nonsense: 'looks meaningless' };
  async function loadReviews() {
    var msg = $('zsaRevModMsg');
    hideEl(msg);
    try {
      var ctx = await getSupabaseAndSession();
      var res = await ctx.client
        .from('course_reviews')
        .select('*, photo:course_review_photos(review_id)')
        .order('created_at', { ascending: false })
        .limit(300);
      if (res.error) throw res.error;
      allReviews = (res.data || []).map(function (r) { r.photo = [].concat(r.photo || [])[0] || null; return r; });
      renderReviews();
    } catch (err) {
      showToast(msg, err.message || 'Could not load reviews.', 'error');
    }
  }

  // The picture of a review: shown with it at once, taken down here.
  function reviewPhoto(r) {
    var row = document.createElement('div');
    row.className = 'flex flex-wrap items-start gap-3';
    var img = document.createElement('img');
    img.alt = 'Picture sent with this review';
    img.className = 'w-48 max-h-56 min-h-16 object-contain rounded-xl bg-slate-200/60 dark:bg-white/5';
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'px-3 py-1 rounded-full text-xs font-semibold bg-red-50 dark:bg-red-500/10 text-red-600 dark:text-red-300';
    b.textContent = 'Delete picture only';
    b.addEventListener('click', async function () {
      if (!confirm('Delete this picture for good? The review stays.')) return;
      var ctx = await getSupabaseAndSession();
      var res = await ctx.client.from('course_review_photos').delete().eq('review_id', r.id).select('review_id');
      if (res.error || !res.data.length) return showToast($('zsaRevModMsg'), res.error ? res.error.message : 'Nothing was changed.', 'error');
      await loadReviews();
      showToast($('zsaRevModMsg'), 'Deleted the picture.', 'success');
    });
    row.append(img, b);
    getSupabaseAndSession().then(function (ctx) {
      return ctx.client.from('course_review_photos').select('data').eq('review_id', r.id);
    }).then(function (res) { if (res.data && res.data[0]) img.src = res.data[0].data; }).catch(function () {});
    return row;
  }

  function renderReviews() {
    var wrap = $('zsaReviewsAdminList');
    if (!wrap) return;
    var list = allReviews.filter(function (r) {
      if (reviewFilter === 'pending') return !r.is_approved;
      if (reviewFilter === 'approved') return Boolean(r.is_approved);
      if (reviewFilter === 'featured') return Boolean(r.is_featured);
      return true;
    });
    wrap.replaceChildren();
    if (!list.length) {
      wrap.innerHTML = '<p class="text-sm text-slate-500 py-4 text-center">No reviews match this filter.</p>';
      return;
    }
    list.forEach(function (r) {
      var stars = '';
      for (var i = 1; i <= 5; i++) stars += i <= Number(r.rating || 0) ? '★' : '☆';
      var card = document.createElement('article');
      card.className = 'rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50/70 dark:bg-dark-900/50 p-4 space-y-2.5';
      card.innerHTML =
        '<div class="flex flex-wrap items-center justify-between gap-2">' +
        '<div class="flex flex-wrap items-center gap-2">' +
        '<span class="text-amber-500 font-bold text-sm">' + (r.rating ? stars : 'No rating') + '</span>' +
        '<span class="px-2 py-0.5 rounded-full text-[11px] font-bold ' + (r.is_approved ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-800') + '">' + (r.is_approved ? 'Approved' : 'Pending') + '</span>' +
        (r.is_featured ? '<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-sky-100 text-sky-800">Featured</span>' : '') +
        '</div>' +
        '<span class="text-xs text-slate-500">' + esc(fmtDate(r.created_at)) + '</span>' +
        '</div>' +
        (!r.is_approved && REVIEW_HELD[r.held_for] ? '<p class="text-xs font-semibold text-amber-800 dark:text-amber-300">Held back: ' + REVIEW_HELD[r.held_for] + '</p>' : '') +
        '<p class="text-sm text-slate-800 dark:text-slate-200">' + (r.comment ? '&ldquo;' + esc(r.comment) + '&rdquo;' : 'Rating only') + '</p>' +
        '<p class="text-xs text-slate-500"><strong>' + esc(r.student_name) + '</strong>' + (r.scope === 'overall' ? ' · The academy as a whole' : r.course_title ? ' · ' + esc(r.course_title) : '') + (r.affiliation ? ' · ' + esc(r.affiliation) : '') +
        (r.district ? ' · ' + esc([r.upazila, r.district].filter(Boolean).join(', ')) : '') + '</p>';
      if (r.photo) card.appendChild(reviewPhoto(r));

      var btns = document.createElement('div');
      btns.className = 'flex flex-wrap gap-2 pt-1';

      var appBtn = document.createElement('button');
      appBtn.type = 'button';
      appBtn.className = 'px-3 py-1 rounded-full text-xs font-semibold ' + (r.is_approved ? 'border border-slate-300 dark:border-white/15' : 'bg-emerald-600 text-white');
      appBtn.textContent = r.is_approved ? 'Unapprove (Reject)' : 'Approve';
      appBtn.addEventListener('click', async function () {
        var ctx = await getSupabaseAndSession();
        var next = !r.is_approved;
        var res = await ctx.client.from('course_reviews').update({ is_approved: next, is_featured: next ? r.is_featured : false }).eq('id', r.id);
        if (res.error) return showToast($('zsaRevModMsg'), res.error.message, 'error');
        loadReviews();
      });

      var featBtn = document.createElement('button');
      featBtn.type = 'button';
      featBtn.className = 'px-3 py-1 rounded-full text-xs font-semibold ' + (r.is_featured ? 'bg-sky-600 text-white' : 'border border-sky-400 text-sky-700 dark:text-sky-300');
      featBtn.textContent = r.is_featured ? 'Unfeature' : 'Feature';
      featBtn.addEventListener('click', async function () {
        var ctx = await getSupabaseAndSession();
        var res = await ctx.client.from('course_reviews').update({ is_featured: !r.is_featured, is_approved: true }).eq('id', r.id);
        if (res.error) return showToast($('zsaRevModMsg'), res.error.message, 'error');
        loadReviews();
      });

      var delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'px-3 py-1 rounded-full bg-red-50 dark:bg-red-500/10 text-red-600 dark:text-red-300 text-xs font-semibold';
      delBtn.textContent = 'Delete';
      delBtn.addEventListener('click', async function () {
        if (!confirm('Delete review by "' + r.student_name + '"?')) return;
        var ctx = await getSupabaseAndSession();
        var res = await ctx.client.from('course_reviews').delete().eq('id', r.id);
        if (res.error) return showToast($('zsaRevModMsg'), res.error.message, 'error');
        showToast($('zsaRevModMsg'), 'Deleted review.', 'success');
        loadReviews();
      });

      btns.append(appBtn, featBtn, delBtn);
      card.appendChild(btns);
      wrap.appendChild(card);
    });
  }

  // ---------------------------------------------------------------------------
  // Tab 3: Payment Settings
  // ---------------------------------------------------------------------------
  async function loadPaymentSettings() {
    var msg = $('zsaSettingsMsg');
    hideEl(msg);
    try {
      var ctx = await getSupabaseAndSession();
      var res = await ctx.client.from('payment_settings').select('*').eq('id', 1).maybeSingle();
      if (res.error) throw res.error;
      var s = res.data || {};
      $('zsaSetBkashNum').value = s.bkash_number || '';
      $('zsaSetBkashLabel').value = s.bkash_label || 'Personal — Send Money';
      $('zsaSetNagadNum').value = s.nagad_number || '';
      $('zsaSetNagadLabel').value = s.nagad_label || 'Personal — Send Money';
      $('zsaSetRocketNum').value = s.rocket_number || '';
      $('zsaSetRocketLabel').value = s.rocket_label || 'Personal — Send Money';
      $('zsaSetBank').value = s.bank_details || '';
      $('zsaSetChargeNotice').value = s.charge_notice || '';
      $('zsaSetInstructions').value = s.general_instructions || '';
    } catch (err) {
      showToast(msg, err.message || 'Could not load payment settings.', 'error');
    }
  }

  async function savePaymentSettings(e) {
    e.preventDefault();
    var msg = $('zsaSettingsMsg');
    hideEl(msg);
    try {
      var ctx = await getSupabaseAndSession();
      var payload = {
        id: 1,
        bkash_number: $('zsaSetBkashNum').value.trim() || null,
        bkash_label: $('zsaSetBkashLabel').value.trim() || 'Personal — Send Money',
        nagad_number: $('zsaSetNagadNum').value.trim() || null,
        nagad_label: $('zsaSetNagadLabel').value.trim() || 'Personal — Send Money',
        rocket_number: $('zsaSetRocketNum').value.trim() || null,
        rocket_label: $('zsaSetRocketLabel').value.trim() || 'Personal — Send Money',
        bank_details: $('zsaSetBank').value.trim() || null,
        charge_notice: $('zsaSetChargeNotice').value.trim() || 'Please add any applicable Send Money / transfer charge on top of the program fee.',
        general_instructions: $('zsaSetInstructions').value.trim() || null,
      };
      var res = await ctx.client.from('payment_settings').upsert(payload, { onConflict: 'id' });
      if (res.error) throw res.error;
      showToast(msg, 'Payment settings saved and live on checkout.', 'success');
    } catch (err) {
      showToast(msg, err.message || 'Could not save payment settings.', 'error');
    }
  }

  // ---------------------------------------------------------------------------
  // Tab 4: Email Activity Log
  // ---------------------------------------------------------------------------
  async function loadEmailLogs() {
    var msg = $('zsaLogsMsg');
    hideEl(msg);
    try {
      var ctx = await getSupabaseAndSession();
      var res = await ctx.client
        .from('email_logs')
        .select('*')
        .order('sent_at', { ascending: false })
        .limit(300);
      if (res.error) throw res.error;
      allLogs = res.data || [];
      renderEmailLogs();
    } catch (err) {
      showToast(msg, err.message || 'Could not load email logs.', 'error');
    }
  }

  function renderEmailLogs() {
    var tbody = $('zsaLogsTableBody');
    var empty = $('zsaLogsEmpty');
    if (!tbody) return;
    var q = ($('zsaLogsSearch')?.value || '').trim().toLowerCase();
    var st = $('zsaLogsStatus')?.value || 'all';
    var ty = $('zsaLogsType')?.value || 'all';

    var list = allLogs.filter(function (l) {
      if (st !== 'all' && l.status !== st) return false;
      if (ty !== 'all' && l.email_type !== ty) return false;
      if (q) {
        var hay = [l.recipient_email, l.recipient_name, l.subject, l.email_type, l.error_message].join(' ').toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });

    tbody.replaceChildren();
    if (empty) empty.classList.toggle('hidden', list.length > 0);
    list.forEach(function (l) {
      var tr = document.createElement('tr');
      tr.className = 'border-t border-slate-200 dark:border-white/10 text-xs';
      var badge = l.status === 'sent'
        ? '<span class="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 font-bold">sent</span>'
        : l.status === 'skipped'
          ? '<span class="px-2 py-0.5 rounded-full bg-slate-200 text-slate-600 font-bold">skipped</span>'
          : '<span class="px-2 py-0.5 rounded-full bg-red-100 text-red-700 font-bold">failed</span>';
      tr.innerHTML =
        '<td class="px-3 py-2 font-mono whitespace-nowrap">' + esc(l.email_type) + '</td>' +
        '<td class="px-3 py-2 whitespace-nowrap">' + esc(l.recipient_email) + '</td>' +
        '<td class="px-3 py-2 max-w-[260px] truncate" title="' + esc(l.subject || '') + '">' + esc(l.subject || '—') + '</td>' +
        '<td class="px-3 py-2 whitespace-nowrap">' + badge + '</td>' +
        '<td class="px-3 py-2 text-red-500 max-w-[220px] truncate" title="' + esc(l.error_message || '') + '">' + esc(l.error_message || '') + '</td>' +
        '<td class="px-3 py-2 whitespace-nowrap text-slate-500">' + esc(fmtDateTime(l.sent_at)) + '</td>';
      tbody.appendChild(tr);
    });
  }

  function buildHub() {
    var mount = $('zsaLiveAdminMount');
    var anchor = $('supabaseBulkIssuanceSection') || $('breakdownSection');
    if ((!mount && !anchor) || $('zsaSupabaseAdminHub')) return;

    var hub = document.createElement('section');
    hub.id = 'zsaSupabaseAdminHub';
    hub.className = 'bg-white dark:bg-dark-800 border border-slate-200 dark:border-white/10 rounded-3xl p-6 shadow-sm space-y-5';
    hub.innerHTML =
      '<div class="flex flex-wrap items-center justify-between gap-3">' +
      '<div><h2 class="text-2xl font-bold">Enrollments, Programs &amp; Email Automation</h2>' +
      '<p id="zsaHubConnStatus" class="text-xs text-slate-500 mt-1">Click "Connect Supabase admin" above to manage payments, programs, and emails.</p></div>' +
      '<div class="flex flex-wrap gap-2" role="tablist">' +
      '<button id="zsaTabBtn_payments" type="button">Payments &amp; Waivers</button>' +
      '<button id="zsaTabBtn_programs" type="button">Programs &amp; Launch</button>' +
      '<button id="zsaTabBtn_news" type="button">News &amp; Live Updates</button>' +
      '<button id="zsaTabBtn_signatories" type="button">Signatories &amp; Instructors</button>' +
      '<button id="zsaTabBtn_partners" type="button">Partners</button>' +
      '<button id="zsaTabBtn_reviews" type="button">Reviews</button>' +
      '<button id="zsaTabBtn_community" type="button">Community</button>' +
      '<button id="zsaTabBtn_settings" type="button">Payment Settings</button>' +
      '<button id="zsaTabBtn_logs" type="button">Email Activity Log</button>' +
      '</div></div>' +

      '<div id="zsaHubBody" class="space-y-4 opacity-60">' +

      // Tab 1: Payments & Waivers
      '<div id="zsaTabPanel_payments" class="space-y-4">' +
      '<div class="flex flex-wrap items-center justify-between gap-3">' +
      '<div class="flex flex-wrap gap-1.5" id="zsaPayFilterBar">' +
      ['all:All', 'pending:Pending', 'waiver:Waiver Requests', 'approved:Approved', 'rejected:Rejected'].map(function (item) {
        var parts = item.split(':');
        return '<button type="button" data-pay-filter="' + parts[0] + '" class="px-3 py-1.5 rounded-full text-xs font-semibold border border-slate-300 dark:border-white/15">' + parts[1] + '</button>';
      }).join('') +
      '</div>' +
      '<div class="flex flex-wrap items-center gap-2">' +
      '<input id="zsaPaySearch" type="search" placeholder="Search name, email, TrxID, ref..." class="rounded-full px-3.5 py-1.5 text-xs bg-slate-50 dark:bg-dark-900 border border-slate-200 dark:border-white/10 min-w-[220px]">' +
      '<button id="zsaPayRefreshBtn" type="button" class="px-3 py-1.5 rounded-full border border-slate-300 dark:border-white/15 text-xs font-semibold">Refresh</button>' +
      '<button id="zsaPayExportCsvBtn" type="button" class="px-3.5 py-1.5 rounded-full bg-teal-700 text-white text-xs font-semibold">Export Approved as Certificate CSV</button>' +
      '</div></div>' +
      '<div id="zsaPayAdminMsg" class="hidden" role="status"></div>' +
      '<div class="overflow-x-auto rounded-2xl border border-slate-200 dark:border-white/10">' +
      '<table class="w-full min-w-[1060px] text-sm"><thead class="bg-slate-50 dark:bg-dark-900/60 text-slate-500 text-left text-xs uppercase"><tr>' +
      '<th class="px-3 py-2.5">Student</th><th class="px-3 py-2.5">Program</th><th class="px-3 py-2.5">Method</th><th class="px-3 py-2.5">Fee / Sent</th><th class="px-3 py-2.5 text-center">Charge Ack</th><th class="px-3 py-2.5">Ref / TrxID</th><th class="px-3 py-2.5">Status</th><th class="px-3 py-2.5">Email</th><th class="px-3 py-2.5">Date</th><th class="px-3 py-2.5">Actions</th>' +
      '</tr></thead><tbody id="zsaPaymentsTableBody"></tbody></table></div>' +
      '<p id="zsaPaymentsEmpty" class="hidden text-sm text-slate-500 text-center py-4">No matching payments or applications.</p>' +
      '</div>' +

      // Tab 2: Programs & Launch Broadcast
      '<div id="zsaTabPanel_programs" class="hidden space-y-4">' +
      '<div class="flex flex-wrap items-center justify-between gap-3">' +
      '<p class="text-sm text-slate-500">Manage live programs shown on the homepage and broadcast launch emails to subscribed accounts.</p>' +
      '<div class="flex gap-2">' +
      '<button id="zsaProgRefreshBtn" type="button" class="px-3.5 py-2 rounded-full border border-slate-300 dark:border-white/15 text-xs font-semibold">Refresh</button>' +
      '<button id="zsaProgNewBtn" type="button" class="px-4 py-2 rounded-full bg-primary text-white text-xs font-bold"><i class="fas fa-plus mr-1"></i>New Program</button>' +
      '</div></div>' +
      '<div id="zsaProgAdminMsg" class="hidden" role="status"></div>' +
      '<div id="zsaProgramsList" class="space-y-3"></div>' +
      '</div>' +

      // Tab: Signatories & Instructors
      '<div id="zsaTabPanel_signatories" class="hidden space-y-4">' +
      '<div class="flex flex-wrap items-center justify-between gap-3">' +
      '<p class="text-sm text-slate-500">Reusable signatories and instructors for certificate batches and program pages.</p>' +
      '<div class="flex gap-2">' +
      '<button id="zsaSigRefreshBtn" type="button" class="px-3.5 py-2 rounded-full border border-slate-300 dark:border-white/15 text-xs font-semibold">Refresh</button>' +
      '<button id="zsaSigNewBtn" type="button" class="px-4 py-2 rounded-full bg-primary text-white text-xs font-bold"><i class="fas fa-plus mr-1"></i>Add Signatory / Instructor</button>' +
      '</div></div>' +
      '<div id="zsaSigAdminMsg" class="hidden" role="status"></div>' +
      '<div id="zsaSignatoriesList" class="space-y-3"></div>' +
      '</div>' +

      // Tab: Partners & Collaborations
      '<div id="zsaTabPanel_partners" class="hidden space-y-4">' +
      '<div class="flex flex-wrap items-center justify-between gap-3">' +
      '<p class="text-sm text-slate-500">Manage approved collaborators shown on the homepage and available inside Bulk Certificate Issuance.</p>' +
      '<div class="flex gap-2">' +
      '<button id="zsaPartnerRefreshBtn" type="button" class="px-3.5 py-2 rounded-full border border-slate-300 dark:border-white/15 text-xs font-semibold">Refresh</button>' +
      '<button id="zsaPartnerNewBtn" type="button" class="px-4 py-2 rounded-full bg-primary text-white text-xs font-bold"><i class="fas fa-plus mr-1"></i>Add Partner</button>' +
      '</div></div>' +
      '<div id="zsaPartnerAdminMsg" class="hidden" role="status"></div>' +
      '<div id="zsaPartnersList" class="space-y-3"></div>' +
      '</div>' +

      // Tab: Reviews & Feedback
      '<div id="zsaTabPanel_reviews" class="hidden space-y-4">' +
      '<div class="flex flex-wrap items-center justify-between gap-3">' +
      '<div class="flex flex-wrap gap-1.5">' +
      ['all:All', 'pending:Pending', 'approved:Approved', 'featured:Featured'].map(function (item) {
        var parts = item.split(':');
        return '<button type="button" data-rev-filter="' + parts[0] + '" class="px-3 py-1.5 rounded-full text-xs font-semibold border border-slate-300 dark:border-white/15">' + parts[1] + '</button>';
      }).join('') +
      '</div>' +
      '<button id="zsaRevModRefreshBtn" type="button" class="px-3.5 py-1.5 rounded-full border border-slate-300 dark:border-white/15 text-xs font-semibold">Refresh</button>' +
      '</div>' +
      '<div id="zsaRevModMsg" class="hidden" role="status"></div>' +
      '<div id="zsaReviewsAdminList" class="space-y-3"></div>' +
      '</div>' +

      // Tab: News & Live Updates
      '<div id="zsaTabPanel_news" class="hidden space-y-4">' +
      '<form id="zsaNewsForm" class="rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50/70 dark:bg-dark-900/50 p-4 space-y-3">' +
      '<div class="flex items-center justify-between"><h4 class="font-bold text-sm">Top LIVE Announcement / News Ticker</h4><button id="zsaNewsCancelEditBtn" type="button" class="hidden text-xs font-semibold text-slate-500 hover:underline">Cancel Edit</button></div>' +
      '<input id="zsaNewsId" type="hidden">' +
      '<div class="grid grid-cols-1 sm:grid-cols-4 gap-3">' +
      '<div><label class="block text-xs font-semibold mb-1">Badge</label><select id="zsaNewsBadge" class="w-full rounded-xl px-3 py-2 text-sm bg-white dark:bg-dark-800 border border-slate-200 dark:border-white/10"><option value="LIVE">LIVE</option><option value="NEW">NEW</option><option value="OFFER">OFFER</option><option value="SEMINAR">SEMINAR</option><option value="UPDATE">UPDATE</option></select></div>' +
      '<div class="sm:col-span-2"><label class="block text-xs font-semibold mb-1">Title *</label><input id="zsaNewsTitle" required maxlength="180" placeholder="e.g. Python Programming Practice batch is now open!" class="w-full rounded-xl px-3 py-2 text-sm bg-white dark:bg-dark-800 border border-slate-200 dark:border-white/10"></div>' +
      '<div><label class="block text-xs font-semibold mb-1">Date Label</label><input id="zsaNewsDate" maxlength="32" placeholder="Dec 2026" class="w-full rounded-xl px-3 py-2 text-sm bg-white dark:bg-dark-800 border border-slate-200 dark:border-white/10"></div>' +
      '</div>' +
      '<div class="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">' +
      '<div class="sm:col-span-2"><label class="block text-xs font-semibold mb-1">Link URL (optional)</label><input id="zsaNewsLink" placeholder="#activeProgramsShowcase or /verify.html or https://..." class="w-full rounded-xl px-3 py-2 text-sm bg-white dark:bg-dark-800 border border-slate-200 dark:border-white/10"></div>' +
      '<div><label class="block text-xs font-semibold mb-1">Order</label><input id="zsaNewsOrder" type="number" value="0" class="w-full rounded-xl px-3 py-2 text-sm bg-white dark:bg-dark-800 border border-slate-200 dark:border-white/10"></div>' +
      '</div>' +
      '<div class="flex flex-wrap items-center justify-between gap-3">' +
      '<label class="flex items-center gap-2 text-xs font-semibold"><input id="zsaNewsActive" type="checkbox" checked> Active (visible in homepage top banner)</label>' +
      '<div class="flex gap-2"><button id="zsaNewsRefreshBtn" type="button" class="px-3.5 py-2 rounded-full border border-slate-300 dark:border-white/15 text-xs font-semibold">Refresh</button>' +
      '<button id="zsaNewsSaveBtn" type="submit" class="px-4 py-2 rounded-full bg-primary text-white text-xs font-bold">Publish to Ticker</button></div>' +
      '</div>' +
      '</form>' +
      '<div id="zsaNewsAdminMsg" class="hidden" role="status"></div>' +
      '<div id="zsaNewsAdminList" class="space-y-2.5"></div>' +
      '</div>' +

      // Tab: Community Moderation
      '<div id="zsaTabPanel_community" class="hidden space-y-4">' +
      '<div class="flex flex-wrap items-center justify-between gap-3">' +
      '<div><h4 class="font-bold text-sm">Published ZSA Community Profiles</h4><p class="text-xs text-slate-500">Hide or unpublish any inappropriate public listing with one click.</p></div>' +
      '<button id="zsaCommModRefreshBtn" type="button" class="px-3.5 py-1.5 rounded-full border border-slate-300 dark:border-white/15 text-xs font-semibold">Refresh</button>' +
      '</div>' +
      '<div id="zsaCommModMsg" class="hidden" role="status"></div>' +
      '<div id="zsaCommModList" class="space-y-3"></div>' +
      '</div>' +

      // Tab 3: Payment Settings
      '<div id="zsaTabPanel_settings" class="hidden space-y-4">' +
      '<div id="zsaSettingsMsg" class="hidden" role="status"></div>' +
      '<form id="zsaSettingsForm" class="space-y-4">' +
      '<div class="grid grid-cols-1 md:grid-cols-2 gap-3">' +
      '<div><label class="block text-xs font-semibold mb-1">bKash Number</label><input id="zsaSetBkashNum" placeholder="01XXXXXXXXX" class="w-full rounded-xl px-3 py-2 text-sm bg-slate-50 dark:bg-dark-900 border border-slate-200 dark:border-white/10"></div>' +
      '<div><label class="block text-xs font-semibold mb-1">bKash Label</label><input id="zsaSetBkashLabel" class="w-full rounded-xl px-3 py-2 text-sm bg-slate-50 dark:bg-dark-900 border border-slate-200 dark:border-white/10"></div>' +
      '<div><label class="block text-xs font-semibold mb-1">Nagad Number</label><input id="zsaSetNagadNum" placeholder="01XXXXXXXXX" class="w-full rounded-xl px-3 py-2 text-sm bg-slate-50 dark:bg-dark-900 border border-slate-200 dark:border-white/10"></div>' +
      '<div><label class="block text-xs font-semibold mb-1">Nagad Label</label><input id="zsaSetNagadLabel" class="w-full rounded-xl px-3 py-2 text-sm bg-slate-50 dark:bg-dark-900 border border-slate-200 dark:border-white/10"></div>' +
      '<div><label class="block text-xs font-semibold mb-1">Rocket Number</label><input id="zsaSetRocketNum" placeholder="01XXXXXXXXX" class="w-full rounded-xl px-3 py-2 text-sm bg-slate-50 dark:bg-dark-900 border border-slate-200 dark:border-white/10"></div>' +
      '<div><label class="block text-xs font-semibold mb-1">Rocket Label</label><input id="zsaSetRocketLabel" class="w-full rounded-xl px-3 py-2 text-sm bg-slate-50 dark:bg-dark-900 border border-slate-200 dark:border-white/10"></div>' +
      '</div>' +
      '<div><label class="block text-xs font-semibold mb-1">Bank Account Details (optional)</label><textarea id="zsaSetBank" rows="2" class="w-full rounded-xl px-3 py-2 text-sm bg-slate-50 dark:bg-dark-900 border border-slate-200 dark:border-white/10" placeholder="Bank name, account name, account number, branch, routing..."></textarea></div>' +
      '<div><label class="block text-xs font-semibold mb-1">Transfer Charge Notice (displayed prominently on checkout)</label><textarea id="zsaSetChargeNotice" rows="2" class="w-full rounded-xl px-3 py-2 text-sm bg-slate-50 dark:bg-dark-900 border border-slate-200 dark:border-white/10"></textarea></div>' +
      '<div><label class="block text-xs font-semibold mb-1">General Instructions (optional)</label><textarea id="zsaSetInstructions" rows="2" class="w-full rounded-xl px-3 py-2 text-sm bg-slate-50 dark:bg-dark-900 border border-slate-200 dark:border-white/10"></textarea></div>' +
      '<button type="submit" class="px-5 py-2.5 rounded-full bg-gradient-to-r from-navy to-zsaTeal text-white text-sm font-bold">Save Payment Settings</button>' +
      '</form></div>' +

      // Tab 4: Email Activity Log
      '<div id="zsaTabPanel_logs" class="hidden space-y-4">' +
      '<div class="flex flex-wrap items-center gap-2">' +
      '<input id="zsaLogsSearch" type="search" placeholder="Search recipient or subject..." class="rounded-full px-3.5 py-1.5 text-xs bg-slate-50 dark:bg-dark-900 border border-slate-200 dark:border-white/10 min-w-[220px]">' +
      '<select id="zsaLogsType" class="rounded-full px-3 py-1.5 text-xs bg-slate-50 dark:bg-dark-900 border border-slate-200 dark:border-white/10">' +
      '<option value="all">All Event Types</option><option value="free_enrollment_confirmed">free_enrollment_confirmed</option><option value="payment_approved">payment_approved</option><option value="payment_rejected">payment_rejected</option><option value="waiver_approved">waiver_approved</option><option value="waiver_rejected">waiver_rejected</option><option value="certificate_issued">certificate_issued</option><option value="program_launch">program_launch</option><option value="test_launch">test_launch</option>' +
      '</select>' +
      '<select id="zsaLogsStatus" class="rounded-full px-3 py-1.5 text-xs bg-slate-50 dark:bg-dark-900 border border-slate-200 dark:border-white/10">' +
      '<option value="all">All Statuses</option><option value="sent">sent</option><option value="failed">failed</option><option value="skipped">skipped</option>' +
      '</select>' +
      '<button id="zsaLogsRefreshBtn" type="button" class="px-3 py-1.5 rounded-full border border-slate-300 dark:border-white/15 text-xs font-semibold">Refresh</button>' +
      '</div>' +
      '<div id="zsaLogsMsg" class="hidden" role="status"></div>' +
      '<div class="overflow-x-auto rounded-2xl border border-slate-200 dark:border-white/10">' +
      '<table class="w-full min-w-[820px] text-sm"><thead class="bg-slate-50 dark:bg-dark-900/60 text-slate-500 text-left text-xs uppercase"><tr>' +
      '<th class="px-3 py-2">Event</th><th class="px-3 py-2">Recipient</th><th class="px-3 py-2">Subject</th><th class="px-3 py-2">Status</th><th class="px-3 py-2">Error</th><th class="px-3 py-2">Sent At</th>' +
      '</tr></thead><tbody id="zsaLogsTableBody"></tbody></table></div>' +
      '<p id="zsaLogsEmpty" class="hidden text-sm text-slate-500 text-center py-4">No email logs yet.</p>' +
      '</div>' +
      '</div>';

    if (mount) {
      mount.insertBefore(hub, mount.firstChild);
    } else {
      anchor.parentElement.insertBefore(hub, anchor.nextSibling);
    }

    // Modals: Payment/Waiver Review, Program Create/Edit, Launch Broadcast
    var modalsWrap = document.createElement('div');
    modalsWrap.innerHTML =
      // Review modal
      '<div id="zsaReviewModal" class="fixed inset-0 z-[155] hidden items-center justify-center bg-black/65 backdrop-blur-sm p-4 overflow-y-auto">' +
      '<div class="relative w-full max-w-xl my-auto rounded-3xl bg-white dark:bg-dark-800 border border-slate-200 dark:border-white/10 p-6 shadow-2xl space-y-4">' +
      '<button id="zsaRevCloseBtn" type="button" aria-label="Close" class="absolute top-4 right-4 w-8 h-8 rounded-full bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-200"><i class="fas fa-times"></i></button>' +
      '<div><h3 id="zsaRevTitle" class="text-xl font-bold">Review</h3><p id="zsaRevSubtitle" class="text-xs text-slate-500 mt-0.5"></p></div>' +
      '<div id="zsaRevSummary" class="rounded-2xl bg-slate-50 dark:bg-dark-900/60 border border-slate-200 dark:border-white/10 p-3.5 text-xs space-y-1"></div>' +
      '<div id="zsaRevWaiverBlock" class="hidden rounded-2xl bg-amber-50/60 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/20 p-3.5"></div>' +
      '<div id="zsaRevWaiverTypeWrap" class="hidden"><label class="block text-xs font-semibold mb-1">Approved Waiver Type</label><select id="zsaRevApprovedType" class="w-full rounded-xl px-3 py-2 text-sm bg-slate-50 dark:bg-dark-900 border border-slate-200 dark:border-white/10"><option value="full">Full Waiver</option><option value="partial">Partial Waiver</option></select></div>' +
      '<div><label class="block text-xs font-semibold mb-1">Admin Note (included in email)</label><textarea id="zsaRevNote" rows="3" placeholder="Optional joining instructions or rejection reason..." class="w-full rounded-xl px-3 py-2 text-sm bg-slate-50 dark:bg-dark-900 border border-slate-200 dark:border-white/10"></textarea>' +
      '<div id="zsaRevPresets" class="flex flex-wrap gap-1.5 mt-2"></div></div>' +
      '<div id="zsaRevMsg" class="hidden" role="status"></div>' +
      '<div class="flex flex-wrap gap-2 justify-end">' +
      '<button id="zsaRevRejectBtn" type="button" class="px-4 py-2 rounded-full bg-red-600 text-white text-xs font-bold">Reject &amp; Send Email</button>' +
      '<button id="zsaRevApproveBtn" type="button" class="px-4 py-2 rounded-full bg-emerald-600 text-white text-xs font-bold">Approve &amp; Send Email</button>' +
      '</div></div></div>' +

      // Program modal
      '<div id="zsaProgramModal" class="fixed inset-0 z-[155] hidden items-center justify-center bg-black/65 backdrop-blur-sm p-4 overflow-y-auto">' +
      '<form id="zsaProgramForm" class="relative w-full max-w-2xl max-h-[90vh] overflow-y-auto my-auto rounded-3xl bg-white dark:bg-dark-800 border border-slate-200 dark:border-white/10 p-6 shadow-2xl space-y-3">' +
      '<button id="zsaProgCloseBtn" type="button" aria-label="Close" class="absolute top-4 right-4 w-8 h-8 rounded-full bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-200"><i class="fas fa-times"></i></button>' +
      '<h3 id="zsaProgModalTitle" class="text-xl font-bold">Program</h3><input id="zsaProgId" type="hidden">' +
      '<div class="rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50/70 dark:bg-dark-900/40 p-3.5 space-y-2">' +
      '<p class="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">Cover Image (optional, auto-WebP)</p>' +
      '<div id="zsaProgCoverPreview" class="hidden"></div>' +
      '<div class="flex flex-wrap items-center gap-2">' +
      '<input id="zsaProgCoverUrl" type="url" placeholder="https://... or upload image" class="flex-1 min-w-[200px] rounded-xl px-3 py-2 text-sm bg-white dark:bg-dark-800 border border-slate-200 dark:border-white/10">' +
      '<label for="zsaProgCoverFile" class="cursor-pointer px-3.5 py-2 rounded-full border border-slate-300 dark:border-white/15 text-xs font-semibold hover:border-primary"><i class="fas fa-upload mr-1"></i>Upload Cover</label>' +
      '<input id="zsaProgCoverFile" type="file" accept="image/jpeg,image/png,image/webp" class="hidden">' +
      '</div><p id="zsaProgCoverStatus" class="text-[11px] text-slate-500"></p></div>' +
      '<div class="grid grid-cols-1 sm:grid-cols-2 gap-3">' +
      '<div><label class="block text-xs font-semibold mb-1">Title *</label><input id="zsaProgTitle" required class="w-full rounded-xl px-3 py-2 text-sm bg-slate-50 dark:bg-dark-900 border border-slate-200 dark:border-white/10"></div>' +
      '<div><label class="block text-xs font-semibold mb-1">Slug *</label><input id="zsaProgSlug" required pattern="[a-z0-9-]+" placeholder="next-gen-sequencing" class="w-full rounded-xl px-3 py-2 text-sm bg-slate-50 dark:bg-dark-900 border border-slate-200 dark:border-white/10"></div>' +
      '<div><label class="block text-xs font-semibold mb-1">Category / Track</label><select id="zsaProgCategory" class="w-full rounded-xl px-3 py-2 text-sm bg-slate-50 dark:bg-dark-900 border border-slate-200 dark:border-white/10">' +
      PROGRAM_CATEGORIES.map(function (c) { return '<option value="' + esc(c) + '">' + esc(c) + '</option>'; }).join('') +
      '</select></div>' +
      '<div><label class="block text-xs font-semibold mb-1">Program Code (ref prefix)</label><input id="zsaProgCode" maxlength="8" placeholder="NGS" class="w-full rounded-xl px-3 py-2 text-sm uppercase bg-slate-50 dark:bg-dark-900 border border-slate-200 dark:border-white/10"></div>' +
      '<div><label class="block text-xs font-semibold mb-1">Tier</label><select id="zsaProgTier" class="w-full rounded-xl px-3 py-2 text-sm bg-slate-50 dark:bg-dark-900 border border-slate-200 dark:border-white/10"><option value="free">Free</option><option value="paid">Paid</option></select></div>' +
      '<div><label class="block text-xs font-semibold mb-1">Fee (BDT)</label><input id="zsaProgFee" type="number" min="0" step="0.01" value="0" class="w-full rounded-xl px-3 py-2 text-sm bg-slate-50 dark:bg-dark-900 border border-slate-200 dark:border-white/10"></div>' +
      '<div><label class="block text-xs font-semibold mb-1">Schedule / Duration</label><input id="zsaProgSchedule" placeholder="Starts 15 Jan 2027 · 4 weeks" class="w-full rounded-xl px-3 py-2 text-sm bg-slate-50 dark:bg-dark-900 border border-slate-200 dark:border-white/10"></div>' +
      '<div><label class="block text-xs font-semibold mb-1">External Google Form URL (optional)</label><input id="zsaProgExternalForm" type="url" placeholder="https://forms.gle/..." class="w-full rounded-xl px-3 py-2 text-sm bg-slate-50 dark:bg-dark-900 border border-slate-200 dark:border-white/10"></div>' +
      '</div>' +
      '<div><label class="block text-xs font-semibold mb-1">Brief Summary / Short Description (shown on cards)</label><input id="zsaProgShortSummary" maxlength="260" placeholder="One concise line shown under the title" class="w-full rounded-xl px-3 py-2 text-sm bg-slate-50 dark:bg-dark-900 border border-slate-200 dark:border-white/10"></div>' +
      '<div class="rounded-2xl border border-sky-200/80 dark:border-sky-500/25 bg-sky-50/60 dark:bg-sky-500/5 p-3.5 space-y-2.5">' +
      '<p class="text-xs font-bold uppercase tracking-wider text-sky-800 dark:text-sky-300">Recorded Course / LMS Settings (YouTube Unlisted)</p>' +
      '<div class="grid grid-cols-1 sm:grid-cols-2 gap-3">' +
      '<div><label class="block text-xs font-semibold mb-1">Course Mode</label><select id="zsaProgCourseMode" class="w-full rounded-xl px-3 py-2 text-sm bg-white dark:bg-dark-800 border border-slate-200 dark:border-white/10"><option value="live">Live</option><option value="recorded">Recorded (Self-Paced)</option><option value="hybrid">Hybrid (Live + Recorded)</option></select></div>' +
      '<div><label class="block text-xs font-semibold mb-1">Access Duration (Days — blank = Lifetime)</label><input id="zsaProgAccessDays" type="number" min="1" step="1" placeholder="e.g. 60 (leave blank for Lifetime)" class="w-full rounded-xl px-3 py-2 text-sm bg-white dark:bg-dark-800 border border-slate-200 dark:border-white/10"></div>' +
      '</div>' +
      '<label class="flex items-center gap-2 text-xs"><input id="zsaProgAutoCert" type="checkbox" checked> Auto-Unlock Certificate at 100% completion</label>' +
      '</div>' +
      '<div class="rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50/70 dark:bg-dark-900/40 p-3.5 space-y-3">' +
      '<p class="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">Schedule &amp; Deadlines</p>' +
      '<div class="grid grid-cols-1 sm:grid-cols-2 gap-3">' +
      '<div><label class="block text-xs font-semibold mb-1">Start Date</label><input id="zsaProgStartDate" type="date" class="w-full rounded-xl px-3 py-2 text-sm bg-white dark:bg-dark-800 border border-slate-200 dark:border-white/10"></div>' +
      '<div><label class="block text-xs font-semibold mb-1">End Date</label><input id="zsaProgEndDate" type="date" class="w-full rounded-xl px-3 py-2 text-sm bg-white dark:bg-dark-800 border border-slate-200 dark:border-white/10"></div>' +
      '</div>' +
      '<div><label class="block text-xs font-semibold mb-1">Class Days (quick-select or edit)</label>' +
      '<div class="flex flex-wrap gap-1.5 mb-2">' +
      WEEK_DAYS.map(function (d) { return '<button type="button" data-class-day="' + d + '" class="px-2.5 py-1 rounded-full text-[11px] font-semibold border border-slate-300 dark:border-white/15">' + d + '</button>'; }).join('') +
      '</div>' +
      '<input id="zsaProgClassDays" placeholder="e.g. Sun, Tue, Thu or Fri &amp; Sat" class="w-full rounded-xl px-3 py-2 text-sm bg-white dark:bg-dark-800 border border-slate-200 dark:border-white/10"></div>' +
      '<div class="grid grid-cols-1 sm:grid-cols-2 gap-3">' +
      '<div><label class="block text-xs font-semibold mb-1">Class Time &amp; Timezone</label><input id="zsaProgClassTime" placeholder="8:00 PM – 9:30 PM BST" class="w-full rounded-xl px-3 py-2 text-sm bg-white dark:bg-dark-800 border border-slate-200 dark:border-white/10"></div>' +
      '<div><label class="block text-xs font-semibold mb-1">Schedule / Platform Notes</label><input id="zsaProgScheduleNotes" placeholder="Live on Zoom + Recorded Access" class="w-full rounded-xl px-3 py-2 text-sm bg-white dark:bg-dark-800 border border-slate-200 dark:border-white/10"></div>' +
      '<div><label class="block text-xs font-semibold mb-1">Enrollment Deadline</label><input id="zsaProgEnrollDeadline" type="datetime-local" class="w-full rounded-xl px-3 py-2 text-sm bg-white dark:bg-dark-800 border border-slate-200 dark:border-white/10"></div>' +
      '<div><label class="block text-xs font-semibold mb-1">Waiver / Scholarship Deadline</label><input id="zsaProgWaiverDeadline" type="datetime-local" class="w-full rounded-xl px-3 py-2 text-sm bg-white dark:bg-dark-800 border border-slate-200 dark:border-white/10"></div>' +
      '<div><label class="block text-xs font-semibold mb-1">Discount / Offer Deadline</label><input id="zsaProgOfferDeadline" type="datetime-local" class="w-full rounded-xl px-3 py-2 text-sm bg-white dark:bg-dark-800 border border-slate-200 dark:border-white/10"></div>' +
      '<div><label class="block text-xs font-semibold mb-1">Offer Label</label><input id="zsaProgOfferLabel" placeholder="e.g. Early Bird 40% Off" class="w-full rounded-xl px-3 py-2 text-sm bg-white dark:bg-dark-800 border border-slate-200 dark:border-white/10"></div>' +
      '</div></div>' +
      '<fieldset id="zsaProgRecord" class="rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50/70 dark:bg-dark-900/40 p-3.5 space-y-3">' +
      '<legend class="px-1 text-xs font-bold text-slate-600 dark:text-slate-300">Record after the program</legend>' +
      '<p id="zsaProgRecordNote" class="text-xs text-slate-500"></p>' +
      '<div class="grid grid-cols-1 sm:grid-cols-3 gap-3">' +
      [['Registered', 'Filled in the form'], ['Attended', 'Attended'], ['Certificates', 'Got a certificate']].map(function (f) { return '<div><label for="zsaProgRec' + f[0] + '" class="block text-xs font-semibold mb-1">' + f[1] + '</label><input id="zsaProgRec' + f[0] + '" type="number" min="0" max="1000000" step="1" class="w-full rounded-xl px-3 py-2 text-sm bg-white dark:bg-dark-800 border border-slate-200 dark:border-white/10"></div>'; }).join('') +
      '</div>' +
      '<div><label for="zsaProgRecNote" class="block text-xs font-semibold mb-1">Anything else (optional)</label><textarea id="zsaProgRecNote" rows="2" maxlength="1000" class="w-full rounded-xl px-3 py-2 text-sm bg-white dark:bg-dark-800 border border-slate-200 dark:border-white/10"></textarea></div>' +
      '</fieldset>' +
      '<div><label class="block text-xs font-semibold mb-1">Description</label><textarea id="zsaProgDesc" rows="2" class="w-full rounded-xl px-3 py-2 text-sm bg-slate-50 dark:bg-dark-900 border border-slate-200 dark:border-white/10"></textarea></div>' +
      '<div><label class="block text-xs font-semibold mb-1">Highlights (one bullet per line)</label><textarea id="zsaProgHighlights" rows="2" class="w-full rounded-xl px-3 py-2 text-sm bg-slate-50 dark:bg-dark-900 border border-slate-200 dark:border-white/10"></textarea></div>' +
      '<div><label class="block text-xs font-semibold mb-1">Details / CTA URL (optional)</label><input id="zsaProgCta" type="text" pattern="(https://|/[^/]).*" title="Starts with https:// or /" placeholder="https://... or /seminars/..." class="w-full rounded-xl px-3 py-2 text-sm bg-slate-50 dark:bg-dark-900 border border-slate-200 dark:border-white/10"></div>' +
      '<div class="flex flex-wrap gap-4 text-xs">' +
      '<label class="flex items-center gap-2"><input id="zsaProgActive" type="checkbox" checked> Active (visible on site)</label>' +
      '<label class="flex items-center gap-2"><input id="zsaProgNotify" type="checkbox" checked> Notify all registered accounts on launch</label>' +
      '<label class="flex items-center gap-2"><input id="zsaProgPublishNews" type="checkbox"> Also publish to top LIVE News ticker</label>' +
      '</div>' +
      '<div id="zsaProgModalMsg" class="hidden" role="status"></div>' +
      '<div class="flex justify-end gap-2"><button type="submit" class="px-5 py-2 rounded-full bg-primary text-white text-sm font-bold">Save Program</button></div>' +
      '</form></div>' +

      // Launch broadcast modal
      '<div id="zsaLaunchModal" class="fixed inset-0 z-[155] hidden items-center justify-center bg-black/65 backdrop-blur-sm p-4 overflow-y-auto">' +
      '<div class="relative w-full max-w-lg my-auto rounded-3xl bg-white dark:bg-dark-800 border border-slate-200 dark:border-white/10 p-6 shadow-2xl space-y-4">' +
      '<button id="zsaLaunchCloseBtn" type="button" aria-label="Close" class="absolute top-4 right-4 w-8 h-8 rounded-full bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-200"><i class="fas fa-times"></i></button>' +
      '<div><h3 id="zsaLaunchTitle" class="text-xl font-bold">Launch &amp; Broadcast</h3><p id="zsaLaunchProgName" class="text-sm font-semibold text-primary mt-0.5"></p></div>' +
      '<div><label class="block text-xs font-semibold mb-1">Audience</label><select id="zsaLaunchAudience" class="w-full rounded-xl px-3 py-2 text-sm bg-slate-50 dark:bg-dark-900 border border-slate-200 dark:border-white/10"><option value="all_accounts">All Registered Accounts (subscribed)</option><option value="past_enrolled">Past Enrolled Only (subscribed)</option></select></div>' +
      '<div><label class="block text-xs font-semibold mb-1">Email Subject</label><input id="zsaLaunchSubject" class="w-full rounded-xl px-3 py-2 text-sm bg-slate-50 dark:bg-dark-900 border border-slate-200 dark:border-white/10"></div>' +
      '<div><label class="block text-xs font-semibold mb-1">Custom Intro (optional)</label><textarea id="zsaLaunchIntro" rows="2" placeholder="Optional personal announcement line..." class="w-full rounded-xl px-3 py-2 text-sm bg-slate-50 dark:bg-dark-900 border border-slate-200 dark:border-white/10"></textarea></div>' +
      '<p id="zsaLaunchStats" class="text-xs font-semibold text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-dark-900/60 rounded-xl px-3 py-2"></p>' +
      '<p id="zsaLaunchWarning" class="hidden text-xs text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-500/10 border border-amber-200 rounded-xl px-3 py-2"></p>' +
      '<div id="zsaLaunchResults" class="hidden"></div>' +
      '<div class="flex flex-wrap justify-end gap-2">' +
      '<button id="zsaLaunchLaterBtn" type="button" class="px-3.5 py-2 rounded-full border border-slate-300 dark:border-white/15 text-xs font-semibold">Later</button>' +
      '<button id="zsaLaunchStopBtn" type="button" class="hidden px-3.5 py-2 rounded-full bg-amber-600 text-white text-xs font-bold">Stop / Pause</button>' +
      '<button id="zsaLaunchTestBtn" type="button" class="px-3.5 py-2 rounded-full border border-sky-400 text-sky-700 dark:text-sky-300 text-xs font-semibold">Preview / Send Test to Me</button>' +
      '<button id="zsaLaunchSendBtn" type="button" class="px-4 py-2 rounded-full bg-gradient-to-r from-navy to-zsaTeal text-white text-xs font-bold">Broadcast Now</button>' +
      '</div></div></div>' +

      // Partner modal
      '<div id="zsaPartnerModal" class="fixed inset-0 z-[155] hidden items-center justify-center bg-black/65 backdrop-blur-sm p-4 overflow-y-auto">' +
      '<form id="zsaPartnerForm" class="relative w-full max-w-2xl my-auto rounded-3xl bg-white dark:bg-dark-800 border border-slate-200 dark:border-white/10 p-6 shadow-2xl space-y-3">' +
      '<button id="zsaPartnerCloseBtn" type="button" aria-label="Close" class="absolute top-4 right-4 w-8 h-8 rounded-full bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-200"><i class="fas fa-times"></i></button>' +
      '<h3 id="zsaPartnerModalTitle" class="text-xl font-bold">Partner</h3><input id="zsaPartnerId" type="hidden">' +
      '<div><label class="block text-xs font-semibold mb-1">Organization / Partner Name *</label><input id="zsaPartnerName" required class="w-full rounded-xl px-3 py-2 text-sm bg-slate-50 dark:bg-dark-900 border border-slate-200 dark:border-white/10"></div>' +
      '<div class="grid grid-cols-1 sm:grid-cols-2 gap-3">' +
      '<div><label class="block text-xs font-semibold mb-1">Partner Type</label><input id="zsaPartnerType" placeholder="Academic / Research / Club" class="w-full rounded-xl px-3 py-2 text-sm bg-slate-50 dark:bg-dark-900 border border-slate-200 dark:border-white/10"></div>' +
      '<div><label class="block text-xs font-semibold mb-1">Display Order</label><input id="zsaPartnerOrder" type="number" value="0" class="w-full rounded-xl px-3 py-2 text-sm bg-slate-50 dark:bg-dark-900 border border-slate-200 dark:border-white/10"></div>' +
      '</div>' +
      '<div><label class="block text-xs font-semibold mb-1">Logo URL (PNG/SVG/HTTPS or upload below)</label><input id="zsaPartnerLogo" type="text" placeholder="https://..." class="w-full rounded-xl px-3 py-2 text-sm bg-slate-50 dark:bg-dark-900 border border-slate-200 dark:border-white/10">' +
      '<div class="flex flex-wrap items-center gap-2 mt-2">' +
      '<label for="zsaPartnerLogoFile" class="cursor-pointer px-3 py-1 rounded-full border border-slate-300 dark:border-white/15 text-[11px] font-semibold hover:border-primary"><i class="fas fa-upload mr-1"></i>Upload Logo (auto-WebP)</label>' +
      '<input id="zsaPartnerLogoFile" type="file" accept="image/jpeg,image/png,image/webp" class="hidden">' +
      '<span id="zsaPartnerLogoStatus" class="text-[11px] text-slate-500"></span>' +
      '</div></div>' +
      '<div><label class="block text-xs font-semibold mb-1">Website URL (optional)</label><input id="zsaPartnerWebsite" type="url" placeholder="https://..." class="w-full rounded-xl px-3 py-2 text-sm bg-slate-50 dark:bg-dark-900 border border-slate-200 dark:border-white/10"></div>' +
      '<div class="grid grid-cols-1 sm:grid-cols-2 gap-3">' +
      '<div><label class="block text-xs font-semibold mb-1">Short text on the card (English)</label><textarea id="zsaPartnerDesc" rows="2" maxlength="300" class="w-full rounded-xl px-3 py-2 text-sm bg-slate-50 dark:bg-dark-900 border border-slate-200 dark:border-white/10"></textarea></div>' +
      '<div><label class="block text-xs font-semibold mb-1">Short text on the card (Bangla)</label><textarea id="zsaPartnerDescBn" rows="2" maxlength="300" class="w-full rounded-xl px-3 py-2 text-sm bg-slate-50 dark:bg-dark-900 border border-slate-200 dark:border-white/10"></textarea></div>' +
      '</div>' +
      '<p id="zsaPartnerUpgradeNote" class="hidden rounded-xl border border-amber-300/80 bg-amber-50 dark:bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200">Dates, the full story, Bangla texts and joint work can be saved after supabase/partners_collaboration_upgrade.sql has been run once in the SQL Editor.</p>' +
      '<fieldset id="zsaPartnerMore" class="space-y-3">' +
      '<div class="grid grid-cols-1 sm:grid-cols-2 gap-3">' +
      '<div><label class="block text-xs font-semibold mb-1">Name in Bangla (optional)</label><input id="zsaPartnerNameBn" maxlength="120" class="w-full rounded-xl px-3 py-2 text-sm bg-slate-50 dark:bg-dark-900 border border-slate-200 dark:border-white/10"></div>' +
      '<div><label class="block text-xs font-semibold mb-1">Page address: /partners/...</label><input id="zsaPartnerSlug" maxlength="60" placeholder="made from the name" class="w-full rounded-xl px-3 py-2 text-sm bg-slate-50 dark:bg-dark-900 border border-slate-200 dark:border-white/10"></div>' +
      '<div><label class="block text-xs font-semibold mb-1">Working together since</label><input id="zsaPartnerStart" type="date" class="w-full rounded-xl px-3 py-2 text-sm bg-slate-50 dark:bg-dark-900 border border-slate-200 dark:border-white/10"></div>' +
      '<div><label class="block text-xs font-semibold mb-1">Until (leave empty if it is still going on)</label><input id="zsaPartnerEnd" type="date" class="w-full rounded-xl px-3 py-2 text-sm bg-slate-50 dark:bg-dark-900 border border-slate-200 dark:border-white/10"></div>' +
      '<div><label class="block text-xs font-semibold mb-1">About our collaboration (English)</label><textarea id="zsaPartnerDetails" rows="5" maxlength="6000" class="w-full rounded-xl px-3 py-2 text-sm bg-slate-50 dark:bg-dark-900 border border-slate-200 dark:border-white/10"></textarea></div>' +
      '<div><label class="block text-xs font-semibold mb-1">About our collaboration (Bangla)</label><textarea id="zsaPartnerDetailsBn" rows="5" maxlength="6000" class="w-full rounded-xl px-3 py-2 text-sm bg-slate-50 dark:bg-dark-900 border border-slate-200 dark:border-white/10"></textarea></div>' +
      '</div>' +
      '<div class="flex flex-wrap items-center justify-between gap-2 pt-2"><div><h4 class="text-sm font-bold">Our joint work</h4><p class="text-xs text-slate-500">Visitors see the titles, and open one to read its details. Leave the date empty for planned work.</p></div>' +
      '<button id="zsaPartnerAddWork" type="button" class="px-3.5 py-1.5 rounded-full border border-primary/50 text-primary text-xs font-semibold">Add work</button></div>' +
      '<div id="zsaPartnerWorks" class="space-y-2"></div>' +
      '</fieldset>' +
      '<label class="flex items-center gap-2 text-xs"><input id="zsaPartnerActive" type="checkbox" checked> Active (visible on homepage &amp; certificate picker)</label>' +
      '<div id="zsaPartnerModalMsg" class="hidden" role="status"></div>' +
      '<div class="flex justify-end"><button type="submit" class="px-5 py-2 rounded-full bg-primary text-white text-sm font-bold">Save Partner</button></div>' +
      '</form></div>' +

      // Manage Modules / Lessons Modal (YouTube Unlisted Builder)
      '<div id="zsaModulesModal" class="fixed inset-0 z-[155] hidden items-center justify-center bg-black/65 backdrop-blur-sm p-4 overflow-y-auto">' +
      '<div class="relative w-full max-w-4xl max-h-[92vh] flex flex-col my-auto rounded-3xl bg-white dark:bg-dark-800 border border-slate-200 dark:border-white/10 p-5 sm:p-6 shadow-2xl space-y-4 overflow-y-auto">' +
      '<button id="zsaModCloseBtn" type="button" aria-label="Close" class="absolute top-4 right-4 w-8 h-8 rounded-full bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-200"><i class="fas fa-times"></i></button>' +
      '<div><h3 class="text-xl font-bold">Manage Modules / Lessons</h3><p id="zsaModProgTitle" class="text-sm font-semibold text-primary"></p></div>' +
      '<div class="rounded-xl border border-amber-300/80 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200">' +
      '<i class="fas fa-lightbulb mr-1.5"></i><strong>Tip:</strong> Upload recorded classes to YouTube as <strong>Unlisted</strong> (not Private) so only enrolled learners on ZSA can watch inside the site player with 90% anti-skip tracking.' +
      '</div>' +
      '<form id="zsaModForm" class="rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50/80 dark:bg-dark-900/50 p-4 space-y-3">' +
      '<div class="flex items-center justify-between"><h4 id="zsaModFormTitle" class="text-sm font-bold">Add Lesson</h4><button id="zsaModCancelEditBtn" type="button" class="hidden text-xs font-semibold text-slate-500 hover:underline">Cancel Edit</button></div>' +
      '<input id="zsaModId" type="hidden">' +
      '<div class="grid grid-cols-1 sm:grid-cols-2 gap-3">' +
      '<div><label class="block text-xs font-semibold mb-1">Lesson Title *</label><input id="zsaModTitle" required maxlength="180" placeholder="e.g. Module 1: NGS Workflow Overview" class="w-full rounded-xl px-3 py-2 text-sm bg-white dark:bg-dark-800 border border-slate-200 dark:border-white/10"></div>' +
      '<div><label class="block text-xs font-semibold mb-1">YouTube Unlisted URL *</label><input id="zsaModVideoUrl" required placeholder="https://youtu.be/... or youtube.com/watch?v=..." class="w-full rounded-xl px-3 py-2 text-sm bg-white dark:bg-dark-800 border border-slate-200 dark:border-white/10"></div>' +
      '</div>' +
      '<div id="zsaModYtPreview" class="hidden rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-dark-800 p-2.5 flex items-center gap-3"></div>' +
      '<div class="grid grid-cols-1 sm:grid-cols-3 gap-3">' +
      '<div><label class="block text-xs font-semibold mb-1">Duration (minutes)</label><input id="zsaModDuration" type="number" min="0" step="0.5" placeholder="e.g. 25" class="w-full rounded-xl px-3 py-2 text-sm bg-white dark:bg-dark-800 border border-slate-200 dark:border-white/10"></div>' +
      '<div><label class="block text-xs font-semibold mb-1">Resource Link (optional)</label><input id="zsaModResourceUrl" type="url" placeholder="https://drive.google.com/..." class="w-full rounded-xl px-3 py-2 text-sm bg-white dark:bg-dark-800 border border-slate-200 dark:border-white/10"></div>' +
      '<div><label class="block text-xs font-semibold mb-1">Unlock Date (optional drip)</label><input id="zsaModUnlockAt" type="datetime-local" class="w-full rounded-xl px-3 py-2 text-sm bg-white dark:bg-dark-800 border border-slate-200 dark:border-white/10"></div>' +
      '</div>' +
      '<div><label class="block text-xs font-semibold mb-1">Lesson Notes / Summary (optional)</label><textarea id="zsaModDesc" rows="2" class="w-full rounded-xl px-3 py-2 text-sm bg-white dark:bg-dark-800 border border-slate-200 dark:border-white/10"></textarea></div>' +
      '<div class="flex flex-wrap items-center justify-between gap-3">' +
      '<label class="flex items-center gap-2 text-xs font-semibold"><input id="zsaModPreview" type="checkbox"> Free Preview (visible before enrollment)</label>' +
      '<button id="zsaModSaveBtn" type="submit" class="px-5 py-2 rounded-full bg-primary text-white text-xs font-bold">Save Lesson</button>' +
      '</div>' +
      '<div id="zsaModMsg" class="hidden" role="status"></div>' +
      '</form>' +
      '<div id="zsaModList" class="space-y-2"></div>' +
      '</div></div>' +

      // Learner Progress Modal
      '<div id="zsaProgressModal" class="fixed inset-0 z-[155] hidden items-center justify-center bg-black/65 backdrop-blur-sm p-4 overflow-y-auto">' +
      '<div class="relative w-full max-w-5xl max-h-[90vh] flex flex-col my-auto rounded-3xl bg-white dark:bg-dark-800 border border-slate-200 dark:border-white/10 p-5 sm:p-6 shadow-2xl space-y-4">' +
      '<button id="zsaProgressCloseBtn" type="button" aria-label="Close" class="absolute top-4 right-4 w-8 h-8 rounded-full bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-200"><i class="fas fa-times"></i></button>' +
      '<div><h3 class="text-xl font-bold">Learner Progress</h3><p id="zsaProgStatsTitle" class="text-sm font-semibold text-primary"></p></div>' +
      '<div class="flex flex-wrap items-center justify-between gap-2">' +
      '<div class="flex flex-wrap items-center gap-2">' +
      '<input id="zsaProgressSearch" type="search" placeholder="Search name or email..." class="rounded-full px-3 py-1.5 text-xs bg-slate-50 dark:bg-dark-900 border border-slate-200 dark:border-white/10">' +
      '<span id="zsaProgressSummary" class="text-xs font-semibold text-slate-500">0 learners</span>' +
      '</div>' +
      '<button id="zsaProgressExportBtn" type="button" class="px-3.5 py-1.5 rounded-full bg-teal-700 text-white text-xs font-bold"><i class="fas fa-file-csv mr-1"></i>Export Progress CSV</button>' +
      '</div>' +
      '<div id="zsaProgressMsg" class="hidden" role="status"></div>' +
      '<div class="overflow-auto rounded-2xl border border-slate-200 dark:border-white/10 flex-1">' +
      '<table class="w-full min-w-[780px] text-sm"><thead class="bg-slate-50 dark:bg-dark-900/60 text-slate-500 text-left text-xs uppercase"><tr>' +
      '<th class="px-3 py-2">Learner</th><th class="px-3 py-2">Lessons</th><th class="px-3 py-2">Progress</th><th class="px-3 py-2">Last Watched</th><th class="px-3 py-2">Access</th><th class="px-3 py-2">Certificate</th>' +
      '</tr></thead><tbody id="zsaProgressTableBody"></tbody></table></div>' +
      '</div></div>' +

      // Program Attendees Modal (Multi-Session CSV/XLSX + Website Progress Merge)
      '<div id="zsaAttendeesModal" class="fixed inset-0 z-[155] hidden items-center justify-center bg-black/65 backdrop-blur-sm p-3 sm:p-4 overflow-y-auto">' +
      '<div class="relative w-full max-w-5xl max-h-[92vh] flex flex-col my-auto rounded-3xl bg-white dark:bg-dark-800 border border-slate-200 dark:border-white/10 p-5 sm:p-6 shadow-2xl space-y-3.5">' +
      '<button id="zsaAttCloseBtn" type="button" aria-label="Close" class="absolute top-4 right-4 w-8 h-8 rounded-full bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-200"><i class="fas fa-times"></i></button>' +
      '<div><h3 class="text-xl font-bold">Program Attendees &amp; Multi-Session Attendance</h3><p id="zsaAttProgTitle" class="text-sm text-primary font-semibold"></p></div>' +
      '<div class="rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50/70 dark:bg-dark-900/50 p-3 space-y-2.5">' +
      '<div class="flex flex-wrap items-center gap-2">' +
      '<input id="zsaAttSessionLabel" type="text" maxlength="40" placeholder="Session label (optional, e.g. Day 1)" class="rounded-full px-3 py-1.5 text-xs bg-white dark:bg-dark-800 border border-slate-200 dark:border-white/10 flex-1 min-w-[180px]">' +
      '<label for="zsaAttImportFile" class="cursor-pointer px-3.5 py-1.5 rounded-full bg-primary text-white text-xs font-bold hover:opacity-95"><i class="fas fa-upload mr-1"></i>Import Attendance CSV/Excel</label>' +
      '<input id="zsaAttImportFile" type="file" accept=".csv,.xlsx,.xls" multiple class="hidden">' +
      '<label class="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-dark-800 border border-slate-200 dark:border-white/10 rounded-full px-3 py-1">' +
      '<span>Min Attendance % for Certificate</span>' +
      '<input id="zsaAttMinPct" type="number" min="0" max="100" value="80" class="w-12 text-center font-mono font-bold bg-transparent border-l border-slate-200 dark:border-white/15 pl-1.5 focus:outline-none">' +
      '</label>' +
      '</div>' +
      '<div id="zsaAttSessionChips" class="flex flex-wrap gap-1.5 items-center"></div>' +
      '</div>' +
      '<div class="flex flex-wrap items-center justify-between gap-2">' +
      '<div class="flex flex-wrap items-center gap-2">' +
      '<input id="zsaAttSearch" type="search" placeholder="Search name, email, phone..." class="rounded-full px-3 py-1.5 text-xs bg-slate-50 dark:bg-dark-900 border border-slate-200 dark:border-white/10">' +
      '<select id="zsaAttSourceFilter" class="rounded-full px-3 py-1.5 text-xs bg-slate-50 dark:bg-dark-900 border border-slate-200 dark:border-white/10"><option value="all">All Learners</option><option value="eligible">Eligible Only</option><option value="website">Website</option><option value="google_form">Google Form</option></select>' +
      '<span id="zsaAttCount" class="text-xs font-semibold text-slate-500">0 learner(s)</span>' +
      '<span id="zsaAttEligibleCount" class="text-xs font-bold text-emerald-700 dark:text-emerald-300">0 eligible</span>' +
      '</div>' +
      '<div class="flex flex-wrap gap-2">' +
      '<button id="zsaAttExportBtn" type="button" class="px-3.5 py-1.5 rounded-full border border-slate-300 dark:border-white/15 text-xs font-bold hover:border-primary"><i class="fas fa-file-csv mr-1"></i>Export Full Master Report CSV</button>' +
      '<button id="zsaAttExportEligibleBtn" type="button" class="px-3.5 py-1.5 rounded-full bg-teal-700 text-white text-xs font-bold hover:opacity-95"><i class="fas fa-certificate mr-1"></i>Export Eligible for Certificates CSV</button>' +
      '</div></div>' +
      '<div id="zsaAttMsg" class="hidden" role="status"></div>' +
      '<div class="overflow-auto rounded-2xl border border-slate-200 dark:border-white/10 flex-1">' +
      '<table class="w-full min-w-[780px] text-sm"><thead class="bg-slate-50 dark:bg-dark-900/60 text-slate-500 text-left text-xs uppercase"><tr>' +
      '<th class="px-3 py-2">Learner</th><th class="px-3 py-2">Registration Source</th><th class="px-3 py-2">Sessions Attended</th><th class="px-3 py-2">Website Progress</th><th class="px-3 py-2">Eligibility</th>' +
      '</tr></thead><tbody id="zsaAttTableBody"></tbody></table></div></div></div>' +

      // Signatory / Instructor Modal
      '<div id="zsaSigModal" class="fixed inset-0 z-[155] hidden items-center justify-center bg-black/65 backdrop-blur-sm p-4 overflow-y-auto">' +
      '<form id="zsaSigForm" class="relative w-full max-w-lg max-h-[90vh] overflow-y-auto my-auto rounded-3xl bg-white dark:bg-dark-800 border border-slate-200 dark:border-white/10 p-6 shadow-2xl space-y-3">' +
      '<button id="zsaSigCloseBtn" type="button" aria-label="Close" class="absolute top-4 right-4 w-8 h-8 rounded-full bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-200"><i class="fas fa-times"></i></button>' +
      '<h3 id="zsaSigModalTitle" class="text-xl font-bold">Signatory / Instructor</h3><input id="zsaSigId" type="hidden">' +
      '<div><label class="block text-xs font-semibold mb-1">Full Name &amp; Credentials *</label><input id="zsaSigFullName" required placeholder="e.g. Dr. Ahmed Faisal, Ph.D." class="w-full rounded-xl px-3 py-2 text-sm bg-slate-50 dark:bg-dark-900 border border-slate-200 dark:border-white/10"></div>' +
      '<div class="grid grid-cols-1 sm:grid-cols-2 gap-3">' +
      '<div><label class="block text-xs font-semibold mb-1">Designation / Title</label><input id="zsaSigDesignation" placeholder="Executive Director" class="w-full rounded-xl px-3 py-2 text-sm bg-slate-50 dark:bg-dark-900 border border-slate-200 dark:border-white/10"></div>' +
      '<div><label class="block text-xs font-semibold mb-1">Display Order</label><input id="zsaSigOrder" type="number" value="0" class="w-full rounded-xl px-3 py-2 text-sm bg-slate-50 dark:bg-dark-900 border border-slate-200 dark:border-white/10"></div>' +
      '</div>' +
      '<div><label class="block text-xs font-semibold mb-1">Organization / Affiliation (optional)</label><input id="zsaSigAffiliation" placeholder="University of Rajshahi" class="w-full rounded-xl px-3 py-2 text-sm bg-slate-50 dark:bg-dark-900 border border-slate-200 dark:border-white/10"></div>' +
      '<div><label class="block text-xs font-semibold mb-1">Signature Image URL (or upload transparent PNG)</label><input id="zsaSigUrl" type="url" placeholder="https://..." class="w-full rounded-xl px-3 py-2 text-sm bg-slate-50 dark:bg-dark-900 border border-slate-200 dark:border-white/10">' +
      '<div class="flex flex-wrap items-center gap-2 mt-1.5"><label for="zsaSigImgFile" class="cursor-pointer px-3 py-1 rounded-full border border-slate-300 dark:border-white/15 text-[11px] font-semibold"><i class="fas fa-upload mr-1"></i>Upload Signature</label><input id="zsaSigImgFile" type="file" accept="image/png,image/webp,image/jpeg" class="hidden"><span id="zsaSigImgStatus" class="text-[11px] text-slate-500"></span></div></div>' +
      '<div><label class="block text-xs font-semibold mb-1">OR Typed Cursive Signature Text</label><input id="zsaSigText" placeholder="e.g. Dr. Ahmed Faisal" class="w-full rounded-xl px-3 py-2 text-sm bg-slate-50 dark:bg-dark-900 border border-slate-200 dark:border-white/10"></div>' +
      '<div><label class="block text-xs font-semibold mb-1">Instructor Profile Photo URL (optional)</label><input id="zsaSigPhotoUrl" type="url" placeholder="https://..." class="w-full rounded-xl px-3 py-2 text-sm bg-slate-50 dark:bg-dark-900 border border-slate-200 dark:border-white/10"></div>' +
      '<div class="flex flex-wrap gap-4 text-xs"><label class="flex items-center gap-2"><input id="zsaSigIsInstructor" type="checkbox"> Is Instructor</label><label class="flex items-center gap-2"><input id="zsaSigIsDefault" type="checkbox"> Default Signer</label></div>' +
      '<div id="zsaSigModalMsg" class="hidden" role="status"></div>' +
      '<div class="flex justify-end"><button type="submit" class="px-5 py-2 rounded-full bg-primary text-white text-sm font-bold">Save</button></div>' +
      '</form></div>';
    document.body.appendChild(modalsWrap);

    // Wire tabs & filters
    ['payments', 'programs', 'news', 'signatories', 'partners', 'reviews', 'community', 'settings', 'logs'].forEach(function (name) {
      $('zsaTabBtn_' + name).addEventListener('click', function () { switchTab(name); });
    });
    document.querySelectorAll('[data-rev-filter]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        reviewFilter = btn.dataset.revFilter;
        document.querySelectorAll('[data-rev-filter]').forEach(function (b) {
          b.className = b.dataset.revFilter === reviewFilter
            ? 'px-3 py-1.5 rounded-full text-xs font-bold bg-primary text-white border border-primary'
            : 'px-3 py-1.5 rounded-full text-xs font-semibold border border-slate-300 dark:border-white/15';
        });
        renderReviews();
      });
    });
    var firstRevFilter = document.querySelector('[data-rev-filter="all"]');
    if (firstRevFilter) firstRevFilter.className = 'px-3 py-1.5 rounded-full text-xs font-bold bg-primary text-white border border-primary';
    document.querySelectorAll('[data-pay-filter]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        paymentFilter = btn.dataset.payFilter;
        document.querySelectorAll('[data-pay-filter]').forEach(function (b) {
          b.className = b.dataset.payFilter === paymentFilter
            ? 'px-3 py-1.5 rounded-full text-xs font-bold bg-primary text-white border border-primary'
            : 'px-3 py-1.5 rounded-full text-xs font-semibold border border-slate-300 dark:border-white/15';
        });
        renderPayments();
      });
    });
    var firstFilter = document.querySelector('[data-pay-filter="all"]');
    if (firstFilter) firstFilter.className = 'px-3 py-1.5 rounded-full text-xs font-bold bg-primary text-white border border-primary';

    $('zsaPaySearch').addEventListener('input', renderPayments);
    $('zsaPayRefreshBtn').addEventListener('click', loadPayments);
    $('zsaPayExportCsvBtn').addEventListener('click', exportApprovedCsv);

    $('zsaProgRefreshBtn').addEventListener('click', loadPrograms);
    $('zsaProgNewBtn').addEventListener('click', function () { openProgramModal(null); });
    $('zsaProgramForm').addEventListener('submit', saveProgramForm);
    $('zsaProgClassDays').addEventListener('input', syncClassDayChipsFromInput);
    document.querySelectorAll('[data-class-day]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var day = btn.dataset.classDay;
        var current = ($('zsaProgClassDays').value || '').split(/[,\s&]+/).map(function (s) { return s.trim(); }).filter(Boolean);
        var idx = current.findIndex(function (s) { return s.toLowerCase() === day.toLowerCase(); });
        if (idx === -1) current.push(day);
        else current.splice(idx, 1);
        current.sort(function (a, b) {
          var ia = WEEK_DAYS.findIndex(function (w) { return w.toLowerCase() === a.toLowerCase(); });
          var ib = WEEK_DAYS.findIndex(function (w) { return w.toLowerCase() === b.toLowerCase(); });
          return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
        });
        $('zsaProgClassDays').value = current.join(', ');
        syncClassDayChipsFromInput();
      });
    });

    $('zsaPartnerRefreshBtn').addEventListener('click', loadPartners);
    $('zsaSigRefreshBtn').addEventListener('click', loadSignatories);
    $('zsaSigNewBtn').addEventListener('click', function () { openSignatoryModal(null); });
    $('zsaSigCloseBtn').addEventListener('click', function () { $('zsaSigModal').classList.add('hidden'); $('zsaSigModal').classList.remove('flex'); });
    $('zsaSigForm').addEventListener('submit', saveSignatoryForm);
    $('zsaSigImgFile').addEventListener('change', async function () {
      var file = this.files && this.files[0];
      var st = $('zsaSigImgStatus');
      if (!file || !st) return;
      try {
        var compressed = await window.ZSA.imageUpload.compressImage(file, 'partner');
        var ctx = await getSupabaseAndSession();
        var slug = ($('zsaSigFullName').value.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 28)) || 'sig';
        var url = await window.ZSA.imageUpload.uploadToStorage(ctx.client, 'partners/sig-' + slug + '-' + Date.now() + '.' + compressed.ext, compressed);
        $('zsaSigUrl').value = url;
        st.textContent = compressed.summary + ' · Uploaded!';
        st.className = 'text-[11px] text-emerald-600 font-semibold';
      } catch (err) {
        st.textContent = err.message || 'Upload failed.';
        st.className = 'text-[11px] text-red-500 font-semibold';
      } finally { this.value = ''; }
    });
    $('zsaProgCoverFile').addEventListener('change', async function () {
      var file = this.files && this.files[0];
      var st = $('zsaProgCoverStatus');
      if (!file || !st) return;
      try {
        var compressed = await window.ZSA.imageUpload.compressImage(file, 'banner');
        var ctx = await getSupabaseAndSession();
        var slug = ($('zsaProgSlug').value.trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').slice(0, 32)) || 'program';
        var url = await window.ZSA.imageUpload.uploadToStorage(ctx.client, 'programs/' + slug + '-' + Date.now() + '.' + compressed.ext, compressed);
        $('zsaProgCoverUrl').value = url;
        var prev = $('zsaProgCoverPreview');
        if (prev) {
          prev.innerHTML = '<img src="' + esc(url) + '" alt="Cover preview" class="w-full h-28 object-cover rounded-xl">';
          prev.classList.remove('hidden');
        }
        st.textContent = compressed.summary + ' · Uploaded!';
        st.className = 'text-[11px] text-emerald-600 font-semibold';
      } catch (err) {
        st.textContent = err.message || 'Upload failed.';
        st.className = 'text-[11px] text-red-500 font-semibold';
      } finally { this.value = ''; }
    });
    $('zsaAttCloseBtn').addEventListener('click', function () { $('zsaAttendeesModal').classList.add('hidden'); $('zsaAttendeesModal').classList.remove('flex'); });
    $('zsaModCloseBtn').addEventListener('click', function () { $('zsaModulesModal').classList.add('hidden'); $('zsaModulesModal').classList.remove('flex'); });
    $('zsaModCancelEditBtn').addEventListener('click', resetModuleForm);
    $('zsaModVideoUrl').addEventListener('input', updateYtPreview);
    $('zsaModForm').addEventListener('submit', saveModuleForm);
    $('zsaProgressCloseBtn').addEventListener('click', function () { $('zsaProgressModal').classList.add('hidden'); $('zsaProgressModal').classList.remove('flex'); });
    $('zsaProgressSearch').addEventListener('input', renderLearnerProgress);
    $('zsaProgressExportBtn').addEventListener('click', exportProgressCsv);
    $('zsaAttSearch').addEventListener('input', renderMergedAttendees);
    $('zsaAttSourceFilter').addEventListener('change', renderMergedAttendees);
    $('zsaAttMinPct').addEventListener('input', function () {
      rebuildMergedAttendees();
      renderMergedAttendees();
    });
    $('zsaAttImportFile').addEventListener('change', function () {
      if (this.files && this.files.length) handleAttendanceFilesImport(this.files);
      this.value = '';
    });
    $('zsaAttExportBtn').addEventListener('click', exportCombinedAttendeesCsv);
    $('zsaAttExportEligibleBtn').addEventListener('click', exportEligibleForCertificatesCsv);
    $('zsaPartnerNewBtn').addEventListener('click', function () { openPartnerModal(null); });
    $('zsaPartnerForm').addEventListener('submit', savePartnerForm);
    $('zsaPartnerAddWork').addEventListener('click', function () { addPartnerWork(null); });
    $('zsaPartnerCloseBtn').addEventListener('click', function () { $('zsaPartnerModal').classList.add('hidden'); $('zsaPartnerModal').classList.remove('flex'); });
    $('zsaPartnerLogoFile').addEventListener('change', async function () {
      var file = this.files && this.files[0];
      var st = $('zsaPartnerLogoStatus');
      if (!file || !st) return;
      try {
        if (!window.ZSA || !window.ZSA.imageUpload) throw new Error('Image uploader unavailable.');
        st.textContent = 'Compressing…';
        var compressed = await window.ZSA.imageUpload.compressImage(file, 'partner');
        st.textContent = compressed.summary + ' · Uploading…';
        var ctx = await getSupabaseAndSession();
        var slug = ($('zsaPartnerName').value.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 32)) || 'partner';
        var url = await window.ZSA.imageUpload.uploadToStorage(ctx.client, 'partners/' + slug + '-' + Date.now() + '.' + compressed.ext, compressed);
        $('zsaPartnerLogo').value = url;
        st.textContent = compressed.summary + ' · Uploaded!';
        st.className = 'text-[11px] text-emerald-600 font-semibold';
      } catch (err) {
        st.textContent = err.message || 'Upload failed.';
        st.className = 'text-[11px] text-red-500 font-semibold';
      } finally {
        this.value = '';
      }
    });

    $('zsaRevModRefreshBtn').addEventListener('click', loadReviews);
    $('zsaCommModRefreshBtn').addEventListener('click', loadCommunityModeration);
    $('zsaNewsForm').addEventListener('submit', saveNewsForm);
    $('zsaNewsRefreshBtn').addEventListener('click', loadAnnouncements);
    $('zsaNewsCancelEditBtn').addEventListener('click', resetNewsForm);
    resetNewsForm();

    $('zsaSettingsForm').addEventListener('submit', savePaymentSettings);

    $('zsaLogsSearch').addEventListener('input', renderEmailLogs);
    $('zsaLogsType').addEventListener('change', renderEmailLogs);
    $('zsaLogsStatus').addEventListener('change', renderEmailLogs);
    $('zsaLogsRefreshBtn').addEventListener('click', loadEmailLogs);

    $('zsaRevCloseBtn').addEventListener('click', function () { $('zsaReviewModal').classList.add('hidden'); $('zsaReviewModal').classList.remove('flex'); });
    $('zsaRevApproveBtn').addEventListener('click', function () { decideReview('approved'); });
    $('zsaRevRejectBtn').addEventListener('click', function () { decideReview('rejected'); });

    $('zsaProgCloseBtn').addEventListener('click', function () { $('zsaProgramModal').classList.add('hidden'); $('zsaProgramModal').classList.remove('flex'); });

    $('zsaLaunchCloseBtn').addEventListener('click', function () { $('zsaLaunchModal').classList.add('hidden'); $('zsaLaunchModal').classList.remove('flex'); });
    $('zsaLaunchLaterBtn').addEventListener('click', function () { $('zsaLaunchModal').classList.add('hidden'); $('zsaLaunchModal').classList.remove('flex'); });
    $('zsaLaunchStopBtn').addEventListener('click', function () { launchStopRequested = true; });
    $('zsaLaunchAudience').addEventListener('change', checkLaunchDryRun);
    $('zsaLaunchTestBtn').addEventListener('click', function () { executeLaunchBroadcast('admin_test'); });
    $('zsaLaunchSendBtn').addEventListener('click', function () { executeLaunchBroadcast(); });

    switchTab('payments');

    window.addEventListener('zsa-admin-sb-auth', function (ev) {
      var session = ev.detail && ev.detail.session;
      currentSession = session || null;
      setConnectedBanner(currentSession);
      if (currentSession) switchTab(activeTab);
    });

    // Restore existing shared Supabase admin session (localStorage / Google OAuth) if present.
    if (
      (window.localStorage && window.localStorage.getItem('zsa-supabase-auth')) ||
      (window.sessionStorage && window.sessionStorage.getItem('zsa-admin-bulk-supabase-auth'))
    ) {
      getSupabaseAndSession()
        .then(function (ctx) {
          setConnectedBanner(ctx.session);
          switchTab(activeTab);
        })
        .catch(function () {
          setConnectedBanner(null);
        });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', buildHub, { once: true });
  } else {
    buildHub();
  }
})();
