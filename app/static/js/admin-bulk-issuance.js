(function () {
  'use strict';

  var MAX_ROWS = 200;
  var MAX_FILE_BYTES = 5 * 1024 * 1024;
  var TIERS = ['free', 'paid'];
  var TYPES = ['participation', 'completion', 'excellence', 'appreciation', 'course', 'workshop', 'seminar', 'internship', 'award'];
  var REQUIRED_COLUMNS = ['student_name', 'student_email', 'course_title', 'issue_date'];
  var TEMPLATE_COLUMNS = [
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

  var rows = [];
  var clientPromise = null;
  var supabaseClient = null;
  var activeSession = null;
  var bulkStopRequested = false;
  var BULK_EMAIL_CHUNK = 10;

  var field = function (id) {
    return document.getElementById(id);
  };

  function setMessage(el, message, kind) {
    if (!el) return;
    el.textContent = message;
    el.className =
      'text-sm mt-3 ' +
      (kind === 'error'
        ? 'text-red-500'
        : kind === 'success'
          ? 'text-emerald-600'
          : 'text-slate-500');
    el.classList.remove('hidden');
  }

  function csvCell(value) {
    var text = String(value == null ? '' : value);
    if (/^[\s]*[=+@\-]/.test(text)) text = "'" + text;
    return '"' + text.replace(/"/g, '""') + '"';
  }

  function downloadCsv(filename, headers, data) {
    var lines = [headers.map(csvCell).join(',')];
    data.forEach(function (row) {
      lines.push(headers.map(function (key) { return csvCell(row[key]); }).join(','));
    });
    var blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  function randomCode(year, used) {
    var bytes = new Uint8Array(4);
    var code;
    do {
      if (!window.crypto || !window.crypto.getRandomValues) {
        throw new Error('Secure random code generation is unavailable in this browser.');
      }
      window.crypto.getRandomValues(bytes);
      code =
        'ZSA-' +
        year +
        '-' +
        Array.prototype.map
          .call(bytes, function (byte) { return byte.toString(16).padStart(2, '0'); })
          .join('')
          .slice(0, 6)
          .toUpperCase();
    } while (used.has(code));
    used.add(code);
    return code;
  }

  function parseBool(value, fallback) {
    var text = String(value == null ? '' : value).trim().toLowerCase();
    if (!text) return Boolean(fallback);
    return ['true', 'yes', '1', 'y'].indexOf(text) !== -1;
  }

  function normalizeDate(value, xlsx) {
    if (value instanceof Date && !isNaN(value.getTime())) {
      return (
        value.getFullYear() + '-' +
        String(value.getMonth() + 1).padStart(2, '0') + '-' +
        String(value.getDate()).padStart(2, '0')
      );
    }
    if (typeof value === 'number' && xlsx && xlsx.SSF) {
      var parsed = xlsx.SSF.parse_date_code(value);
      if (parsed) {
        return (
          parsed.y + '-' +
          String(parsed.m).padStart(2, '0') + '-' +
          String(parsed.d).padStart(2, '0')
        );
      }
    }
    var text = String(value == null ? '' : value).trim();
    var iso = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (iso) {
      return iso[1] + '-' + String(Number(iso[2])).padStart(2, '0') + '-' + String(Number(iso[3])).padStart(2, '0');
    }
    var us = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (us) {
      return us[3] + '-' + String(Number(us[1])).padStart(2, '0') + '-' + String(Number(us[2])).padStart(2, '0');
    }
    return '';
  }

  function loadXlsx() {
    if (window.XLSX) return Promise.resolve(window.XLSX);
    if (window.__zsaXlsxPromise) return window.__zsaXlsxPromise;
    window.__zsaXlsxPromise = new Promise(function (resolve, reject) {
      var script = document.createElement('script');
      script.src = 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js';
      script.async = true;
      script.onload = function () {
        if (window.XLSX) resolve(window.XLSX);
        else reject(new Error('SheetJS loaded but the XLSX parser is unavailable.'));
      };
      script.onerror = function () {
        reject(new Error('Could not load SheetJS. Check your connection and try again.'));
      };
      document.head.appendChild(script);
    });
    return window.__zsaXlsxPromise;
  }

  function loadSupabaseClient() {
    if (supabaseClient) return Promise.resolve(supabaseClient);
    if (clientPromise) return clientPromise;
    clientPromise = new Promise(function (resolve, reject) {
      var ready = function () {
        var config = window.ZSA_SUPABASE_CONFIG;
        var lib = window.supabase;
        if (!config || !lib || typeof lib.createClient !== 'function') {
          reject(new Error('Supabase config/client is unavailable. Refresh the admin page and retry.'));
          return;
        }
        supabaseClient = lib.createClient(config.url, config.publishableKey, {
          auth: {
            persistSession: true,
            autoRefreshToken: true,
            detectSessionInUrl: true,
            storage: window.localStorage,
            storageKey: 'zsa-supabase-auth',
          },
        });
        resolve(supabaseClient);
      };
      if (window.ZSA_SUPABASE_CONFIG && window.supabase && window.supabase.createClient) {
        ready();
        return;
      }
      var configScript = document.createElement('script');
      configScript.src = '/js/supabase-config.js';
      configScript.onload = function () {
        var libScript = document.createElement('script');
        libScript.src = window.ZSA_SUPABASE_CONFIG.supabaseJsCdn;
        if (window.ZSA_SUPABASE_CONFIG.supabaseJsIntegrity) { libScript.integrity = window.ZSA_SUPABASE_CONFIG.supabaseJsIntegrity; libScript.crossOrigin = 'anonymous'; }
        libScript.onload = ready;
        libScript.onerror = function () { reject(new Error('Could not load Supabase JS.')); };
        document.head.appendChild(libScript);
      };
      configScript.onerror = function () { reject(new Error('Could not load Supabase config.')); };
      document.head.appendChild(configScript);
    });
    return clientPromise;
  }

  async function verifyAdminRole(client, user) {
    if (!user) return false;
    var appRole = user.app_metadata && user.app_metadata.role;
    if (appRole === 'admin' || appRole === 'super_admin') return true;
    try {
      var res = await client.from('profiles').select('role').eq('id', user.id).maybeSingle();
      if (!res.error && res.data && (res.data.role === 'admin' || res.data.role === 'super_admin')) {
        return true;
      }
    } catch (_) {}
    return false;
  }

  function verificationUrl(code) {
    var path = '/verify.html?id=' + encodeURIComponent(code);
    var origin = window.location.origin;
    if (!origin || origin === 'null') return path.slice(1);
    return origin + path;
  }

  function readBatchControls() {
    var tier = field('bulkDefaultTier') ? field('bulkDefaultTier').value : 'free';
    var type = field('bulkDefaultType') ? field('bulkDefaultType').value : (tier === 'paid' ? 'completion' : 'participation');
    var showSeal = field('bulkShowSeal') ? field('bulkShowSeal').checked : false;
    var sigCount = Number(field('bulkSigCount') ? field('bulkSigCount').value : 2);
    var signatories = [];
    for (var i = 1; i <= sigCount; i++) {
      var sName = (field('bulkSigName' + i)?.value || '').trim();
      var sRole = (field('bulkSigRole' + i)?.value || '').trim();
      var sUrl = (field('bulkSigUrl' + i)?.value || '').trim();
      var sAff = (field('bulkSigName' + i)?.dataset?.affiliation || '').trim();
      var sText = (field('bulkSigName' + i)?.dataset?.sigText || '').trim();
      if (sName || sRole) {
        signatories.push({
          name: sName || ('Signatory ' + i),
          role: sRole || (i === 1 ? 'Founder & Director' : 'Course Instructor'),
          title: sRole || (i === 1 ? 'Founder & Director' : 'Course Instructor'),
          affiliation: sAff,
          signature_text: sText,
          signature_svg_or_url: sUrl,
        });
      }
    }
    var collaborationLogos = [];
    for (var j = 1; j <= 3; j++) {
      var cName = (field('bulkCollabName' + j)?.value || '').trim();
      var cUrl = (field('bulkCollabUrl' + j)?.value || '').trim();
      if (cUrl) {
        collaborationLogos.push({ name: cName || ('Partner ' + j), url: cUrl });
      }
    }
    return {
      program_tier: tier,
      certificate_type: type,
      show_seal: showSeal,
      signatories: signatories,
      collaboration_logos: collaborationLogos,
    };
  }

  function openPreviewModal(row) {
    var modal = field('bulkPreviewModal');
    if (!modal || !window.ZSA_CERT) return;
    modal.classList.remove('hidden');
    modal.classList.add('flex');
    window.ZSA_CERT.applyInlineLogo();
    window.ZSA_CERT.renderSheet(modal, row, { verifyBaseUrl: window.location.origin + '/verify.html' });
    window.ZSA_CERT.fitSheet(field('bulkPreviewSheet'));
  }

  function closePreviewModal() {
    var modal = field('bulkPreviewModal');
    if (!modal) return;
    modal.classList.add('hidden');
    modal.classList.remove('flex');
  }

  function updateActionButtons() {
    var hasRows = rows.length > 0;
    var hasFailed = rows.some(function (r) { return r.saved && r.email_status === 'failed'; });
    field('bulkSaveOnlyButton').disabled = !hasRows;
    field('bulkSaveEmailButton').disabled = !hasRows;
    field('bulkExportButton').disabled = !hasRows;
    field('bulkRetryEmailsButton').disabled = !hasFailed;
    field('bulkRetryEmailsButton').classList.toggle('hidden', !hasFailed);
  }

  function renderPreview() {
    var body = field('bulkCertificatePreviewBody');
    var wrap = field('bulkCertificatePreviewWrap');
    body.replaceChildren();
    rows.forEach(function (row) {
      var tr = document.createElement('tr');
      var cells = [
        row.student_name,
        (row.student_email || '—') + (row.student_phone ? ' / ' + row.student_phone : ''),
        row.course_title,
        row.program_tier.toUpperCase(),
        row.certificate_type,
        String((row.signatories || []).length),
        (row.collaboration_logos || []).length ? (row.collaboration_logos.length + ' logo(s)') : 'None',
        row.verify_code,
        row.email_status || (row.saved ? 'saved' : 'pending'),
      ];
      cells.forEach(function (value, idx) {
        var td = document.createElement('td');
        td.className = 'px-3 py-2 align-top whitespace-nowrap';
        if (idx === 3) {
          var badge = document.createElement('span');
          badge.className = 'inline-block px-2 py-0.5 rounded-full text-xs font-bold ' +
            (row.program_tier === 'paid' ? 'bg-amber-100 text-amber-800' : 'bg-teal-100 text-teal-800');
          badge.textContent = value;
          td.appendChild(badge);
        } else if (idx === 8) {
          var emailBadge = document.createElement('span');
          emailBadge.className = 'inline-block px-2 py-0.5 rounded-full text-xs font-semibold ' +
            (row.email_status === 'sent' ? 'bg-emerald-100 text-emerald-700' :
              row.email_status === 'failed' ? 'bg-red-100 text-red-700' :
                'bg-slate-100 text-slate-600');
          emailBadge.textContent = value;
          if (row.email_error) emailBadge.title = row.email_error;
          td.appendChild(emailBadge);
        } else {
          td.textContent = value;
        }
        tr.appendChild(td);
      });

      var actionTd = document.createElement('td');
      actionTd.className = 'px-3 py-2 align-top whitespace-nowrap';
      var previewBtn = document.createElement('button');
      previewBtn.type = 'button';
      previewBtn.className = 'text-xs font-semibold text-primary underline mr-2';
      previewBtn.textContent = 'Preview';
      previewBtn.addEventListener('click', function () { openPreviewModal(row); });
      actionTd.appendChild(previewBtn);
      tr.appendChild(actionTd);
      body.appendChild(tr);
    });
    wrap.classList.toggle('hidden', rows.length === 0);
    updateActionButtons();
  }

  function parseRows(records, xlsx) {
    if (!records.length) throw new Error('The file has no data rows.');
    var headers = Object.keys(records[0]).reduce(function (map, name) {
      map[String(name).trim().toLowerCase()] = name;
      return map;
    }, {});
    var missing = REQUIRED_COLUMNS.filter(function (name) {
      return !Object.prototype.hasOwnProperty.call(headers, name);
    });
    if (missing.length) throw new Error('Missing required columns: ' + missing.join(', '));

    var defaults = readBatchControls();
    var used = new Set();
    var output = [];
    var errors = [];
    records.forEach(function (record, index) {
      var rowNumber = index + 2;
      var value = function (key) {
        if (!Object.prototype.hasOwnProperty.call(headers, key)) return '';
        return String(record[headers[key]] == null ? '' : record[headers[key]]).trim();
      };
      var name = value('student_name');
      var email = value('student_email');
      var phone = value('student_phone');
      var course = value('course_title');
      var courseDesc = value('course_description');
      var date = normalizeDate(record[headers.issue_date], xlsx);
      var tier = value('program_tier').toLowerCase() || defaults.program_tier;
      var type = value('certificate_type').toLowerCase() || (tier === 'paid' ? 'completion' : 'participation');
      var isWaiver = parseBool(value('is_scholarship_waiver'), false);
      var problems = [];
      if (!name || name.length > 200) problems.push('student_name is required');
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) problems.push('student_email is invalid');
      if (!course || course.length > 300) problems.push('course_title is required');
      if (!date) problems.push('issue_date must be YYYY-MM-DD or MM/DD/YYYY');
      if (TIERS.indexOf(tier) === -1) problems.push('program_tier must be free or paid');
      if (TYPES.indexOf(type) === -1) problems.push('certificate_type is invalid');
      if (problems.length) {
        errors.push('Row ' + rowNumber + ': ' + problems.join('; '));
      } else {
        output.push({
          student_name: name,
          student_email: email,
          student_phone: phone || null,
          course_title: course,
          course_description: courseDesc,
          issue_date: date,
          program_tier: tier,
          certificate_type: type,
          is_scholarship_waiver: isWaiver,
          show_seal: defaults.show_seal,
          collaboration_logos: defaults.collaboration_logos.slice(),
          signatories: defaults.signatories.slice(),
          verify_code: randomCode(new Date().getUTCFullYear(), used),
          status: 'valid',
          saved: false,
          email_status: 'pending',
          email_error: '',
        });
      }
    });
    if (errors.length) {
      throw new Error(errors.slice(0, 8).join('\n') + (errors.length > 8 ? '\n…plus ' + (errors.length - 8) + ' more.' : ''));
    }
    return output;
  }

  async function saveBatchToSupabase(sendEmailsAfter) {
    var message = field('bulkCertificateMessage');
    if (!rows.length) return setMessage(message, 'Upload and preview a valid CSV/XLSX file first.', 'error');
    var saveOnlyBtn = field('bulkSaveOnlyButton');
    var saveEmailBtn = field('bulkSaveEmailButton');
    saveOnlyBtn.disabled = true;
    saveEmailBtn.disabled = true;

    try {
      var client = await loadSupabaseClient();
      var sessionRes = await client.auth.getSession();
      activeSession = sessionRes.data && sessionRes.data.session;
      if (!activeSession || !activeSession.user) throw new Error('Connect a Supabase Admin account first.');
      var isAdmin = await verifyAdminRole(client, activeSession.user);
      if (!isAdmin) throw new Error('This account does not have admin permissions.');

      var unsaved = rows.filter(function (r) { return !r.saved; });
      if (unsaved.length) {
        var payload = unsaved.map(function (row) {
          return {
            verify_code: row.verify_code,
            student_name: row.student_name,
            student_email: row.student_email || null,
            student_phone: row.student_phone || null,
            course_title: row.course_title,
            course_description: row.course_description || '',
            issue_date: row.issue_date,
            program_tier: row.program_tier,
            certificate_type: row.certificate_type,
            is_scholarship_waiver: Boolean(row.is_scholarship_waiver),
            show_seal: Boolean(row.show_seal),
            collaboration_logos: row.collaboration_logos || [],
            signatories: row.signatories || [],
            status: 'valid',
          };
        });
        var insertRes = await client.from('certificates').insert(payload);
        if (insertRes.error) throw insertRes.error;
        unsaved.forEach(function (r) { r.saved = true; });
      }

      if (!sendEmailsAfter) {
        renderPreview();
        setMessage(message, 'Saved ' + rows.length + ' certificate(s) to Supabase (no emails sent).', 'success');
        return;
      }

      await sendEmailsForRows(rows.filter(function (r) { return r.student_email && r.email_status !== 'sent'; }));
    } catch (err) {
      setMessage(message, err.message || 'Could not save batch to Supabase.', 'error');
      updateActionButtons();
    }
  }

  async function sendEmailsForRows(targetRows) {
    var message = field('bulkCertificateMessage');
    var stopBtn = field('bulkStopEmailsButton');
    if (!targetRows.length) {
      renderPreview();
      return setMessage(message, 'No eligible recipient emails to send.', 'success');
    }
    bulkStopRequested = false;
    if (stopBtn) stopBtn.classList.remove('hidden');
    var total = targetRows.length;
    var sentTotal = 0;
    var failedTotal = 0;
    var batchNum = 0;

    try {
      var client = await loadSupabaseClient();
      var sessionRes = await client.auth.getSession();
      var token = sessionRes.data && sessionRes.data.session && sessionRes.data.session.access_token;
      if (!token) throw new Error('Supabase admin session expired. Please reconnect.');

      for (var offset = 0; offset < total; offset += BULK_EMAIL_CHUNK) {
        if (bulkStopRequested) break;
        batchNum += 1;
        var chunk = targetRows.slice(offset, offset + BULK_EMAIL_CHUNK);
        setMessage(
          message,
          'Sending batch ' + batchNum + ' (' + (sentTotal + failedTotal) + ' of ' + total + ' processed)…',
          'info'
        );
        var isLocal = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(window.location.origin || '');
        var bodyPayload = {
          chunk_size: BULK_EMAIL_CHUNK,
          recipients: chunk.map(function (r) {
            return {
              verify_code: r.verify_code,
              student_name: r.student_name,
              student_email: r.student_email,
              course_title: r.course_title,
              issue_date: r.issue_date,
              program_tier: r.program_tier,
              certificate_type: r.certificate_type,
            };
          }),
        };
        if (!isLocal && window.location.origin && window.location.origin !== 'null') {
          bodyPayload.verify_base_url = window.location.origin + '/verify.html';
        }
        var resp = await fetch('/api/certificates/send-bulk', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': 'Bearer ' + token,
          },
          body: JSON.stringify(bodyPayload),
        });
        var data = await resp.json();
        if (!resp.ok) throw new Error(data.detail || 'Bulk email delivery failed.');

        var map = {};
        (data.results || []).forEach(function (res) { map[res.verify_code] = res; });
        rows.forEach(function (r) {
          if (map[r.verify_code]) {
            r.email_status = map[r.verify_code].sent ? 'sent' : 'failed';
            r.email_error = map[r.verify_code].error || '';
          }
        });
        sentTotal += data.sent || 0;
        failedTotal += data.failed || 0;
        renderPreview();
      }
      setMessage(
        message,
        (bulkStopRequested ? 'Paused: ' : 'Done: ') + sentTotal + ' of ' + total + ' sent, ' + failedTotal + ' failed (batches: ' + batchNum + ').',
        failedTotal > 0 || bulkStopRequested ? 'error' : 'success'
      );
    } catch (err) {
      renderPreview();
      setMessage(message, err.message || 'Email delivery error.', 'error');
    } finally {
      if (stopBtn) stopBtn.classList.add('hidden');
      updateActionButtons();
    }
  }

  function init() {
    var mount = field('zsaLiveAdminMount');
    var anchor = field('breakdownSection');
    if ((!mount && !anchor) || field('bulkCertificateFile')) return;

    var section = document.createElement('section');
    section.id = 'supabaseBulkIssuanceSection';
    section.className = 'bg-white dark:bg-dark-800 border border-slate-200 dark:border-white/10 rounded-3xl p-6 shadow-sm space-y-5';
    section.innerHTML =
      '<div>' +
      '<h2 class="text-2xl font-bold">Bulk certificate issuance &amp; auto-email</h2>' +
      '<p class="text-sm text-slate-500 mt-1">Upload CSV/Excel, configure Free/Paid defaults, signatures, seal, and optional collaboration logos, then save to Supabase and auto-send emails. Metadata only — no PDFs/PNGs uploaded.</p>' +
      '</div>' +
      '<div class="flex flex-wrap items-center gap-3">' +
      '<button id="bulkSampleButton" type="button" class="px-4 py-2 rounded-full border border-slate-300 dark:border-white/10 text-sm font-semibold hover:border-gold"><i class="fas fa-download mr-2"></i>Download Sample CSV Template</button>' +
      '<button id="bulkSupabaseLoginButton" type="button" class="px-4 py-2 rounded-full border border-slate-300 dark:border-white/10 text-sm font-semibold hover:border-primary">Connect Supabase admin</button>' +
      '<button id="bulkSupabaseLogoutButton" type="button" class="hidden px-4 py-2 rounded-full border border-slate-300 dark:border-white/10 text-sm font-semibold">Disconnect Supabase</button>' +
      '<span id="bulkSupabaseSession" class="text-xs text-slate-500" role="status">Supabase admin connection required</span>' +
      '</div>' +
      '<form id="bulkSupabaseLoginForm" class="hidden grid-cols-1 md:grid-cols-[1fr_1fr_auto] gap-3">' +
      '<div><label for="bulkSupabaseEmail" class="block text-sm mb-1">Admin email</label><input id="bulkSupabaseEmail" type="email" autocomplete="username" required class="w-full rounded-xl px-3 py-2 bg-slate-50 dark:bg-dark-900 border border-slate-200 dark:border-white/10"></div>' +
      '<div><label for="bulkSupabasePassword" class="block text-sm mb-1">Admin password</label><input id="bulkSupabasePassword" type="password" autocomplete="current-password" required class="w-full rounded-xl px-3 py-2 bg-slate-50 dark:bg-dark-900 border border-slate-200 dark:border-white/10"></div>' +
      '<button class="self-end px-5 py-2 rounded-full bg-primary text-white font-bold">Connect</button>' +
      '</form>' +
      '<p id="bulkSupabaseAuthMessage" class="hidden text-sm" role="alert"></p>' +

      // Batch Controls
      '<div class="rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50/70 dark:bg-dark-900/40 p-4 space-y-4">' +
      '<div class="flex flex-wrap items-center justify-between gap-2"><h3 class="text-sm font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">Batch Controls</h3><button id="bulkApplyControlsBtn" type="button" class="px-3.5 py-1.5 rounded-full bg-slate-800 dark:bg-white text-white dark:text-dark-900 text-xs font-semibold">Apply Controls to Batch</button></div>' +
      '<div id="bulkSavedSignersBar" class="flex flex-wrap items-center gap-1.5 text-xs"><span class="text-[11px] text-slate-500">Saved signatories: connect Supabase admin to load.</span></div>' +
      '<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-sm">' +
      '<div><label class="block text-xs font-semibold mb-1">Default Tier</label><select id="bulkDefaultTier" class="w-full rounded-lg px-3 py-2 bg-white dark:bg-dark-800 border border-slate-200 dark:border-white/10"><option value="free">Free</option><option value="paid">Paid</option></select></div>' +
      '<div><label class="block text-xs font-semibold mb-1">Certificate Type</label><select id="bulkDefaultType" class="w-full rounded-lg px-3 py-2 bg-white dark:bg-dark-800 border border-slate-200 dark:border-white/10"><option value="participation">Participation</option><option value="completion">Completion</option><option value="excellence">Excellence</option><option value="appreciation">Appreciation</option></select></div>' +
      '<div><label class="block text-xs font-semibold mb-1">Signatures (1–3)</label><select id="bulkSigCount" class="w-full rounded-lg px-3 py-2 bg-white dark:bg-dark-800 border border-slate-200 dark:border-white/10"><option value="1">1 Signature</option><option value="2" selected>2 Signatures</option><option value="3">3 Signatures</option></select></div>' +
      '<label class="flex items-center gap-2 pt-5 text-sm font-medium cursor-pointer"><input id="bulkShowSeal" type="checkbox" class="rounded border-slate-300"> Show Official Seal (optional)</label>' +
      '</div>' +
      '<div id="bulkSigFields" class="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs">' +
      '<div class="space-y-1 p-2.5 rounded-xl bg-white dark:bg-dark-800 border border-slate-200 dark:border-white/10"><p class="font-bold">Signatory 1 (Serial #1)</p><input id="bulkSigName1" placeholder="Full name" value="Md. Nafizur Rahman" class="w-full rounded px-2 py-1 border border-slate-200 dark:border-white/10 bg-transparent"><input id="bulkSigRole1" placeholder="Designation / Role" value="Founder & Director" class="w-full rounded px-2 py-1 border border-slate-200 dark:border-white/10 bg-transparent"><input id="bulkSigUrl1" placeholder="Digital signature SVG or image URL (optional)" class="w-full rounded px-2 py-1 border border-slate-200 dark:border-white/10 bg-transparent"></div>' +
      '<div id="bulkSigWrap2" class="space-y-1 p-2.5 rounded-xl bg-white dark:bg-dark-800 border border-slate-200 dark:border-white/10"><p class="font-bold">Signatory 2 (Serial #2)</p><input id="bulkSigName2" placeholder="Full name" value="ZSA Instructor" class="w-full rounded px-2 py-1 border border-slate-200 dark:border-white/10 bg-transparent"><input id="bulkSigRole2" placeholder="Designation / Role" value="Course Instructor" class="w-full rounded px-2 py-1 border border-slate-200 dark:border-white/10 bg-transparent"><input id="bulkSigUrl2" placeholder="Digital signature SVG or image URL (optional)" class="w-full rounded px-2 py-1 border border-slate-200 dark:border-white/10 bg-transparent"></div>' +
      '<div id="bulkSigWrap3" class="hidden space-y-1 p-2.5 rounded-xl bg-white dark:bg-dark-800 border border-slate-200 dark:border-white/10"><p class="font-bold">Signatory 3 (Serial #3)</p><input id="bulkSigName3" placeholder="Full name" value="Program Convener" class="w-full rounded px-2 py-1 border border-slate-200 dark:border-white/10 bg-transparent"><input id="bulkSigRole3" placeholder="Designation / Role" value="Zun Synthesis Academy" class="w-full rounded px-2 py-1 border border-slate-200 dark:border-white/10 bg-transparent"><input id="bulkSigUrl3" placeholder="Digital signature SVG or image URL (optional)" class="w-full rounded px-2 py-1 border border-slate-200 dark:border-white/10 bg-transparent"></div>' +
      '</div>' +
      '<details class="text-xs"><summary class="cursor-pointer font-semibold text-slate-600 dark:text-slate-300">Optional Collaboration Logos (0–3)</summary>' +
      '<div id="bulkSavedPartnersBar" class="flex flex-wrap items-center gap-1.5 mt-2"><span class="text-[11px] text-slate-500">Saved partners: connect Supabase admin to load.</span></div>' +
      '<div class="grid grid-cols-1 md:grid-cols-3 gap-2 mt-2">' +
      '<div class="space-y-1"><input id="bulkCollabName1" placeholder="Partner 1 name" class="w-full rounded px-2 py-1 border border-slate-200 dark:border-white/10 bg-white dark:bg-dark-800"><input id="bulkCollabUrl1" placeholder="Partner 1 logo URL" class="w-full rounded px-2 py-1 border border-slate-200 dark:border-white/10 bg-white dark:bg-dark-800"></div>' +
      '<div class="space-y-1"><input id="bulkCollabName2" placeholder="Partner 2 name" class="w-full rounded px-2 py-1 border border-slate-200 dark:border-white/10 bg-white dark:bg-dark-800"><input id="bulkCollabUrl2" placeholder="Partner 2 logo URL" class="w-full rounded px-2 py-1 border border-slate-200 dark:border-white/10 bg-white dark:bg-dark-800"></div>' +
      '<div class="space-y-1"><input id="bulkCollabName3" placeholder="Partner 3 name" class="w-full rounded px-2 py-1 border border-slate-200 dark:border-white/10 bg-white dark:bg-dark-800"><input id="bulkCollabUrl3" placeholder="Partner 3 logo URL" class="w-full rounded px-2 py-1 border border-slate-200 dark:border-white/10 bg-white dark:bg-dark-800"></div>' +
      '</div></details>' +
      '</div>' +

      // Upload + Action Buttons
      '<div class="flex flex-wrap items-end gap-3">' +
      '<div class="min-w-[240px] flex-1"><label for="bulkCertificateFile" class="block text-sm mb-1">CSV or Excel file (.csv, .xlsx)</label><input id="bulkCertificateFile" type="file" accept=".csv,.xlsx,.xls" class="w-full rounded-xl px-3 py-2 bg-slate-50 dark:bg-dark-900 border border-slate-200 dark:border-white/10"></div>' +
      '<button id="bulkSaveOnlyButton" type="button" disabled class="px-4 py-2.5 rounded-full border border-slate-300 dark:border-white/15 text-sm font-semibold disabled:opacity-50">Save Batch to Supabase Only</button>' +
      '<button id="bulkSaveEmailButton" type="button" disabled class="px-5 py-2.5 rounded-full bg-gradient-to-r from-navy to-zsaTeal text-white text-sm font-bold disabled:opacity-50"><i class="fas fa-paper-plane mr-2"></i>Save &amp; Auto-Send Emails</button>' +
      '<button id="bulkStopEmailsButton" type="button" class="hidden px-4 py-2.5 rounded-full bg-slate-700 text-white text-sm font-semibold">Stop / Pause</button>' +
      '<button id="bulkRetryEmailsButton" type="button" disabled class="hidden px-4 py-2.5 rounded-full bg-amber-600 text-white text-sm font-semibold">Retry Failed Emails</button>' +
      '<button id="bulkExportButton" type="button" disabled class="px-4 py-2.5 rounded-full border border-slate-300 dark:border-white/10 text-sm font-semibold disabled:opacity-50"><i class="fas fa-file-csv mr-2"></i>Download Generated CSV</button>' +
      '</div>' +
      '<p class="text-xs text-slate-500">Sample CSV columns: <code>' + TEMPLATE_COLUMNS.join(', ') + '</code>. Max ' + MAX_ROWS + ' rows.</p>' +
      '<p id="bulkCertificateMessage" class="hidden text-sm" role="status"></p>' +
      '<div id="bulkCertificatePreviewWrap" class="hidden overflow-x-auto rounded-xl border border-slate-200 dark:border-white/10">' +
      '<table class="w-full min-w-[1060px] text-sm"><thead class="bg-slate-50 dark:bg-dark-900/60 text-slate-500 text-left text-xs uppercase"><tr><th class="px-3 py-2">Student</th><th class="px-3 py-2">Email / Phone</th><th class="px-3 py-2">Course</th><th class="px-3 py-2">Tier</th><th class="px-3 py-2">Type</th><th class="px-3 py-2">Signs</th><th class="px-3 py-2">Collab</th><th class="px-3 py-2">Verify Code</th><th class="px-3 py-2">Email Status</th><th class="px-3 py-2">Action</th></tr></thead><tbody id="bulkCertificatePreviewBody" class="divide-y divide-slate-200 dark:divide-white/10"></tbody></table></div>';
    if (mount) {
      mount.appendChild(section);
    } else {
      anchor.parentElement.insertBefore(section, anchor.nextSibling);
    }

    // Master Certificate Preview Modal
    var modal = document.createElement('div');
    modal.id = 'bulkPreviewModal';
    modal.className = 'fixed inset-0 z-[150] hidden items-center justify-center bg-black/70 backdrop-blur-sm p-4 overflow-y-auto';
    modal.innerHTML =
      '<div class="relative w-full max-w-[1020px] bg-white dark:bg-dark-900 rounded-2xl p-4 sm:p-6 shadow-2xl">' +
      '<button id="bulkPreviewCloseBtn" type="button" aria-label="Close preview" class="absolute top-3 right-3 z-10 w-9 h-9 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-white hover:text-red-500"><i class="fas fa-times"></i></button>' +
      '<div class="cert-fit"><div id="bulkPreviewSheet" class="cert-sheet">' +
      '<div class="cert-sheet__shadow"></div><div class="cert-paper">' +
      '<div class="cert-frame-layer" data-cert-frame aria-hidden="true"></div>' +
      '<div class="cert-body">' +
      '<div class="cert-head"><div class="cert-collab" data-cert="collab" hidden><span class="cert-collab__label">In Collaboration With</span><div class="cert-collab__logos" data-cert="collab-logos"></div></div>' +
      '<div class="cert-head__center"><img class="cert-head__logo" src="/zsa-cert-logo.png" alt="ZSA" data-logo><span class="cert-head__name">Zun Synthesis Academy</span><span class="cert-head__tagline">Academy of Life Sciences, Research &amp; Training</span></div>' +
      '<div class="cert-head__meta"><span class="cert-head__meta-item">Credential ID:<span class="cert-head__meta-value" data-cert="id">—</span></span><span class="cert-head__meta-item">Issue Date:<span class="cert-head__meta-value cert-head__meta-value--sans" data-cert="date">—</span></span></div></div>' +
      '<div class="cert-main"><h1 class="cert-title" data-cert="heading">Certificate of Completion</h1><div class="cert-title__rule"></div><p class="cert-presented">This is proudly presented to</p><p class="cert-recipient" data-cert="recipient">—</p><p class="cert-completed" data-cert="phrase">for successfully completing</p><p class="cert-course" data-cert="course">—</p><p class="cert-desc" data-cert="description" hidden></p></div>' +
      '<div class="cert-foot"><div class="cert-sigs-wrap"><div class="cert-sigs-grid" data-cert="signatures"></div></div><div class="cert-seal" data-cert="seal" hidden></div><div class="cert-qr" data-cert="qr-wrap"><span class="cert-qr__label">Scan to Verify</span><span class="cert-qr__frame"><canvas class="cert-qr__canvas" data-cert="qr" width="232" height="232"></canvas></span></div><div class="cert-free-date" data-cert="free-date" hidden><span class="cert-free-date__value" data-cert="free-date-value">—</span><span class="cert-free-date__line"></span><span class="cert-free-date__label">Issue Date</span><span class="cert-free-date__sub">Zun Synthesis Academy</span></div></div>' +
      '</div></div></div></div></div>';
    document.body.appendChild(modal);
    field('bulkPreviewCloseBtn').addEventListener('click', closePreviewModal);
    modal.addEventListener('click', function (e) { if (e.target === modal) closePreviewModal(); });

    field('bulkSigCount').addEventListener('change', function () {
      var n = Number(field('bulkSigCount').value);
      field('bulkSigWrap2').classList.toggle('hidden', n < 2);
      field('bulkSigWrap3').classList.toggle('hidden', n < 3);
    });
    field('bulkDefaultTier').addEventListener('change', function () {
      var isPaid = field('bulkDefaultTier').value === 'paid';
      field('bulkDefaultType').value = isPaid ? 'completion' : 'participation';
    });
    field('bulkApplyControlsBtn').addEventListener('click', function () {
      var defaults = readBatchControls();
      rows.forEach(function (r) {
        if (!r.saved) {
          r.program_tier = defaults.program_tier;
          r.certificate_type = defaults.certificate_type;
          r.show_seal = defaults.show_seal;
          r.signatories = defaults.signatories.slice();
          r.collaboration_logos = defaults.collaboration_logos.slice();
        }
      });
      renderPreview();
      setMessage(field('bulkCertificateMessage'), 'Applied batch controls to all unsaved rows.', 'success');
    });

    field('bulkSampleButton').addEventListener('click', function () {
      downloadCsv('ZSA-Certificate-Import-Template.csv', TEMPLATE_COLUMNS, [
        {
          student_name: 'Sample Free Participant',
          student_email: 'free.learner@example.com',
          student_phone: '+8801800000001',
          course_title: 'Introductory Research Methodology Webinar',
          course_description: '',
          issue_date: '2026-12-18',
          program_tier: 'free',
          certificate_type: 'participation',
          is_scholarship_waiver: 'false',
        },
        {
          student_name: 'Sample Paid Graduate',
          student_email: 'paid.learner@example.com',
          student_phone: '+8801800000002',
          course_title: 'Next Generation Sequencing Professional Program',
          course_description: 'Hands-on training covering QC, alignment, variant calling, and reporting.',
          issue_date: '2026-12-18',
          program_tier: 'paid',
          certificate_type: 'completion',
          is_scholarship_waiver: 'false',
        },
      ]);
    });

    field('bulkSupabaseLoginButton').addEventListener('click', async function () {
      try {
        var client = await loadSupabaseClient();
        var session = await client.auth.getSession();
        var user = session.data && session.data.session && session.data.session.user;
        if (user && await verifyAdminRole(client, user)) {
          activeSession = session.data.session;
          field('bulkSupabaseSession').textContent = 'Connected as ' + user.email;
          field('bulkSupabaseLoginButton').classList.add('hidden');
          field('bulkSupabaseLogoutButton').classList.remove('hidden');
          window.dispatchEvent(new CustomEvent('zsa-admin-sb-auth', { detail: { session: activeSession, user: user } }));
          return;
        }
        var form = field('bulkSupabaseLoginForm');
        form.classList.toggle('hidden');
        form.classList.toggle('grid');
      } catch (err) {
        setMessage(field('bulkSupabaseAuthMessage'), err.message || 'Could not connect.', 'error');
      }
    });

    field('bulkSupabaseLoginForm').addEventListener('submit', async function (event) {
      event.preventDefault();
      var message = field('bulkSupabaseAuthMessage');
      message.classList.add('hidden');
      try {
        var client = await loadSupabaseClient();
        var result = await client.auth.signInWithPassword({
          email: field('bulkSupabaseEmail').value.trim(),
          password: field('bulkSupabasePassword').value,
        });
        if (result.error) throw result.error;
        if (!(await verifyAdminRole(client, result.data.user))) {
          await client.auth.signOut();
          throw new Error('This account does not have role=admin in profiles or app_metadata.');
        }
        activeSession = result.data.session;
        field('bulkSupabasePassword').value = '';
        field('bulkSupabaseLoginForm').classList.add('hidden');
        field('bulkSupabaseLoginForm').classList.remove('grid');
        field('bulkSupabaseSession').textContent = 'Connected as ' + result.data.user.email;
        field('bulkSupabaseLoginButton').classList.add('hidden');
        field('bulkSupabaseLogoutButton').classList.remove('hidden');
        window.dispatchEvent(new CustomEvent('zsa-admin-sb-auth', { detail: { session: activeSession, user: result.data.user } }));
      } catch (err) {
        setMessage(message, err.message || 'Sign in failed.', 'error');
      }
    });

    field('bulkSupabaseLogoutButton').addEventListener('click', async function () {
      try { var client = await loadSupabaseClient(); await client.auth.signOut(); } catch (_) {}
      activeSession = null;
      field('bulkSupabaseSession').textContent = 'Supabase admin connection required';
      field('bulkSupabaseLoginButton').classList.remove('hidden');
      field('bulkSupabaseLogoutButton').classList.add('hidden');
      window.dispatchEvent(new CustomEvent('zsa-admin-sb-auth', { detail: { session: null, user: null } }));
    });

    field('bulkCertificateFile').addEventListener('change', async function (event) {
      var file = event.target.files && event.target.files[0];
      var message = field('bulkCertificateMessage');
      rows = [];
      renderPreview();
      message.classList.add('hidden');
      if (!file) return;
      if (!/\.(csv|xlsx|xls)$/i.test(file.name)) return setMessage(message, 'Choose a .csv, .xlsx, or .xls file.', 'error');
      if (file.size > MAX_FILE_BYTES) return setMessage(message, 'File exceeds 5 MB limit.', 'error');
      try {
        var xlsx = await loadXlsx();
        var workbook = xlsx.read(await file.arrayBuffer(), { type: 'array', cellDates: true });
        var firstSheet = workbook.Sheets[workbook.SheetNames[0]];
        if (!firstSheet) throw new Error('Workbook contains no sheets.');
        var data = xlsx.utils.sheet_to_json(firstSheet, { defval: '', raw: true, blankrows: false });
        if (data.length > MAX_ROWS) throw new Error('Upload contains ' + data.length + ' rows; max is ' + MAX_ROWS + '.');
        rows = parseRows(data, xlsx);
        rows.forEach(function (r) { r.verification_url = verificationUrl(r.verify_code); });
        renderPreview();
        setMessage(message, 'Preview ready: ' + rows.length + ' certificate row(s). Click Save Only or Save & Auto-Send Emails.', 'success');
      } catch (err) {
        rows = [];
        renderPreview();
        setMessage(message, err.message || 'Could not parse uploaded file.', 'error');
      }
    });

    field('bulkSaveOnlyButton').addEventListener('click', function () { saveBatchToSupabase(false); });
    field('bulkSaveEmailButton').addEventListener('click', function () { saveBatchToSupabase(true); });
    field('bulkStopEmailsButton').addEventListener('click', function () { bulkStopRequested = true; });
    field('bulkRetryEmailsButton').addEventListener('click', function () {
      sendEmailsForRows(rows.filter(function (r) { return r.saved && r.email_status === 'failed'; }));
    });
    field('bulkExportButton').addEventListener('click', function () {
      if (!rows.length) return;
      var headers = TEMPLATE_COLUMNS.concat(['verify_code', 'verification_url', 'email_status', 'email_error', 'status']);
      downloadCsv(
        'ZSA-Generated-Certificates.csv',
        headers,
        rows.map(function (r) {
          return Object.assign({}, r, { status: r.saved ? 'saved' : 'preview-only' });
        })
      );
    });
  }

  async function loadSavedPartnersPicker() {
    var bar = field('bulkSavedPartnersBar');
    if (!bar) return;
    try {
      var client = await loadSupabaseClient();
      var res = await client
        .from('partners')
        .select('id, name, logo_url')
        .eq('is_active', true)
        .order('display_order', { ascending: true });
      if (res.error) throw res.error;
      var items = (res.data || []).filter(function (p) { return p.logo_url; });
      bar.replaceChildren();
      if (!items.length) {
        bar.innerHTML = '<span class="text-[11px] text-slate-500">No saved partner logos yet. Add them in the Partners tab.</span>';
        return;
      }
      var lbl = document.createElement('span');
      lbl.className = 'text-[11px] font-semibold text-slate-500 mr-1';
      lbl.textContent = 'Quick-add saved partner:';
      bar.appendChild(lbl);
      items.forEach(function (p) {
        var chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-slate-300 dark:border-white/15 bg-white dark:bg-dark-800 hover:border-primary text-[11px] font-semibold';
        chip.textContent = '+ ' + p.name;
        chip.addEventListener('click', function () {
          for (var slot = 1; slot <= 3; slot++) {
            if (!field('bulkCollabUrl' + slot).value.trim()) {
              field('bulkCollabName' + slot).value = p.name;
              field('bulkCollabUrl' + slot).value = p.logo_url;
              setMessage(field('bulkCertificateMessage'), 'Added "' + p.name + '" to collaboration slot #' + slot + '. Click "Apply Controls to Batch" to apply.', 'success');
              return;
            }
          }
          setMessage(field('bulkCertificateMessage'), 'All 3 collaboration logo slots are already filled.', 'error');
        });
        bar.appendChild(chip);
      });
    } catch (_) {
      bar.innerHTML = '<span class="text-[11px] text-slate-500">Could not load saved partners right now.</span>';
    }
  }

  async function loadSavedSignersPicker() {
    var bar = field('bulkSavedSignersBar');
    if (!bar) return;
    try {
      var client = await loadSupabaseClient();
      var res = await client
        .from('signatories')
        .select('*')
        .order('display_order', { ascending: true });
      if (res.error) throw res.error;
      var items = res.data || [];
      bar.replaceChildren();
      if (!items.length) {
        bar.innerHTML = '<span class="text-[11px] text-slate-500">No saved signatories yet. Add them in the Signatories &amp; Instructors tab.</span>';
        return;
      }
      var lbl = document.createElement('span');
      lbl.className = 'text-[11px] font-semibold text-slate-500 mr-1';
      lbl.textContent = 'Quick-add saved signatory:';
      bar.appendChild(lbl);
      items.forEach(function (s) {
        var chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-slate-300 dark:border-white/15 bg-white dark:bg-dark-800 hover:border-primary text-[11px] font-semibold';
        chip.textContent = '+ ' + s.full_name;
        chip.addEventListener('click', function () {
          var n = Number(field('bulkSigCount').value || 2);
          for (var slot = 1; slot <= 3; slot++) {
            var cur = field('bulkSigName' + slot);
            if (cur && (slot > n || !cur.value.trim() || cur.value.indexOf('ZSA ') === 0 || cur.value === 'Program Convener')) {
              if (slot > n) {
                field('bulkSigCount').value = String(slot);
                field('bulkSigWrap2').classList.toggle('hidden', slot < 2);
                field('bulkSigWrap3').classList.toggle('hidden', slot < 3);
              }
              cur.value = s.full_name;
              cur.dataset.affiliation = s.affiliation || '';
              cur.dataset.sigText = s.signature_text || '';
              field('bulkSigRole' + slot).value = s.designation || '';
              field('bulkSigUrl' + slot).value = s.signature_url || '';
              setMessage(field('bulkCertificateMessage'), 'Applied "' + s.full_name + '" to Signatory #' + slot + '.', 'success');
              return;
            }
          }
          setMessage(field('bulkCertificateMessage'), 'All 3 signatory slots are filled.', 'error');
        });
        bar.appendChild(chip);
      });
    } catch (_) {
      bar.innerHTML = '<span class="text-[11px] text-slate-500">Could not load saved signatories.</span>';
    }
  }

  window.addEventListener('zsa-admin-sb-auth', function (ev) {
    if (ev.detail && ev.detail.session) {
      loadSavedPartnersPicker();
      loadSavedSignersPicker();
    }
  });
  window.addEventListener('zsa-partners-updated', function () {
    loadSavedPartnersPicker();
  });
  window.addEventListener('zsa-signatories-updated', function () {
    loadSavedSignersPicker();
  });

  window.ZSA_ADMIN_SB = {
    loadClient: loadSupabaseClient,
    verifyAdminRole: verifyAdminRole,
    getSession: function () { return activeSession; },
    downloadCsv: downloadCsv,
    csvCell: csvCell,
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
