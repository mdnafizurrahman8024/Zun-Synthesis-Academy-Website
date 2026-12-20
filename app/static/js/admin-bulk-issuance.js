(function () {
  'use strict';

  var MAX_ROWS = 200;
  var MAX_FILE_BYTES = 5 * 1024 * 1024;
  var TYPES = ['course', 'workshop', 'seminar', 'internship', 'award'];
  var REQUIRED_COLUMNS = [
    'student_name',
    'student_email',
    'course_title',
    'issue_date',
    'certificate_type',
  ];
  var TEMPLATE_COLUMNS = [
    'student_name',
    'student_email',
    'student_phone',
    'course_title',
    'issue_date',
    'certificate_type',
  ];
  var rows = [];
  var clientPromise = null;
  var supabaseClient = null;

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
    // Prevent spreadsheet formula execution when the generated CSV is opened.
    if (/^[\s]*[=+@\-]/.test(text)) text = "'" + text;
    return '"' + text.replace(/"/g, '""') + '"';
  }

  function downloadCsv(filename, headers, data) {
    var lines = [headers.map(csvCell).join(',')];
    data.forEach(function (row) {
      lines.push(
        headers
          .map(function (key) {
            return csvCell(row[key]);
          })
          .join(','),
      );
    });
    var blob = new Blob(['\uFEFF' + lines.join('\r\n')], {
      type: 'text/csv;charset=utf-8',
    });
    var url = URL.createObjectURL(blob);
    var link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 1000);
  }

  function randomCode(year, used) {
    var bytes = new Uint8Array(4);
    var code;
    do {
      if (!window.crypto || !window.crypto.getRandomValues) {
        throw new Error(
          'Secure random code generation is unavailable in this browser.',
        );
      }
      window.crypto.getRandomValues(bytes);
      code =
        'ZSA-' +
        year +
        '-' +
        Array.prototype.map
          .call(bytes, function (byte) {
            return byte.toString(16).padStart(2, '0');
          })
          .join('')
          .slice(0, 6)
          .toUpperCase();
    } while (used.has(code));
    used.add(code);
    return code;
  }

  function normalizeDate(value, xlsx) {
    if (value instanceof Date && !isNaN(value.getTime())) {
      // SheetJS dates are instantiated in the browser's local timezone; use
      // local calendar fields to prevent shifting issue dates by one day.
      return (
        value.getFullYear() +
        '-' +
        String(value.getMonth() + 1).padStart(2, '0') +
        '-' +
        String(value.getDate()).padStart(2, '0')
      );
    }
    if (typeof value === 'number' && xlsx && xlsx.SSF) {
      var parsed = xlsx.SSF.parse_date_code(value);
      if (parsed)
        return (
          parsed.y +
          '-' +
          String(parsed.m).padStart(2, '0') +
          '-' +
          String(parsed.d).padStart(2, '0')
        );
    }
    var text = String(value == null ? '' : value).trim();
    var iso = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (iso) {
      var candidate = new Date(
        Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3])),
      );
      if (
        candidate.getUTCFullYear() === Number(iso[1]) &&
        candidate.getUTCMonth() === Number(iso[2]) - 1 &&
        candidate.getUTCDate() === Number(iso[3])
      ) {
        return (
          iso[1] +
          '-' +
          String(Number(iso[2])).padStart(2, '0') +
          '-' +
          String(Number(iso[3])).padStart(2, '0')
        );
      }
    }
    var us = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (us) {
      var date = new Date(
        Date.UTC(Number(us[3]), Number(us[1]) - 1, Number(us[2])),
      );
      if (
        date.getUTCFullYear() === Number(us[3]) &&
        date.getUTCMonth() === Number(us[1]) - 1 &&
        date.getUTCDate() === Number(us[2])
      ) {
        return (
          us[3] +
          '-' +
          String(Number(us[1])).padStart(2, '0') +
          '-' +
          String(Number(us[2])).padStart(2, '0')
        );
      }
    }
    return '';
  }

  function loadXlsx() {
    if (window.XLSX) return Promise.resolve(window.XLSX);
    if (window.__zsaXlsxPromise) return window.__zsaXlsxPromise;
    window.__zsaXlsxPromise = new Promise(function (resolve, reject) {
      var script = document.createElement('script');
      script.src =
        'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js';
      script.async = true;
      script.onload = function () {
        if (window.XLSX) resolve(window.XLSX);
        else
          reject(
            new Error('SheetJS loaded but the XLSX parser is unavailable.'),
          );
      };
      script.onerror = function () {
        reject(
          new Error(
            'Could not load SheetJS. Check your connection and try again.',
          ),
        );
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
          reject(
            new Error(
              'Supabase config/client is unavailable. Refresh the admin page and retry.',
            ),
          );
          return;
        }
        supabaseClient = lib.createClient(config.url, config.publishableKey, {
          auth: {
            persistSession: true,
            autoRefreshToken: true,
            detectSessionInUrl: false,
            storage: window.sessionStorage,
            storageKey: 'zsa-admin-bulk-supabase-auth',
          },
        });
        resolve(supabaseClient);
      };
      if (
        window.ZSA_SUPABASE_CONFIG &&
        window.supabase &&
        window.supabase.createClient
      ) {
        ready();
        return;
      }
      var configScript = document.createElement('script');
      configScript.src = '/js/supabase-config.js';
      configScript.onload = function () {
        var libScript = document.createElement('script');
        libScript.src = window.ZSA_SUPABASE_CONFIG.supabaseJsCdn;
        libScript.onload = ready;
        libScript.onerror = function () {
          reject(
            new Error(
              'Could not load Supabase JS. Check your connection and try again.',
            ),
          );
        };
        document.head.appendChild(libScript);
      };
      configScript.onerror = function () {
        reject(new Error('Could not load the Supabase configuration.'));
      };
      document.head.appendChild(configScript);
    });
    return clientPromise;
  }

  function verificationUrl(code) {
    var path = '/verify.html?id=' + encodeURIComponent(code);
    var origin = window.location.origin;
    if (!origin || origin === 'null') return path.slice(1);
    return origin + path;
  }

  function renderPreview() {
    var body = field('bulkCertificatePreviewBody');
    var wrap = field('bulkCertificatePreviewWrap');
    body.replaceChildren();
    rows.forEach(function (row) {
      var tr = document.createElement('tr');
      [
        row.student_name,
        row.student_email,
        row.student_phone || '',
        row.course_title,
        row.issue_date,
        row.certificate_type,
        row.verify_code,
      ].forEach(function (value) {
        var td = document.createElement('td');
        td.className = 'px-3 py-2 align-top';
        td.textContent = value;
        tr.appendChild(td);
      });
      var linkCell = document.createElement('td');
      linkCell.className = 'px-3 py-2 align-top';
      var a = document.createElement('a');
      a.href = verificationUrl(row.verify_code);
      a.textContent = 'Open verification';
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.className = 'text-primary underline break-all';
      linkCell.appendChild(a);
      tr.appendChild(linkCell);
      body.appendChild(tr);
    });
    wrap.classList.toggle('hidden', rows.length === 0);
    field('bulkSaveButton').disabled = rows.length === 0;
    field('bulkExportButton').disabled = rows.length === 0;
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
    if (missing.length)
      throw new Error('Missing required columns: ' + missing.join(', '));
    var used = new Set();
    var output = [];
    var errors = [];
    records.forEach(function (record, index) {
      var rowNumber = index + 2;
      var value = function (key) {
        if (!Object.prototype.hasOwnProperty.call(headers, key)) return '';
        return String(
          record[headers[key]] == null ? '' : record[headers[key]],
        ).trim();
      };
      var name = value('student_name');
      var email = value('student_email');
      var phone = value('student_phone');
      var course = value('course_title');
      var date = normalizeDate(record[headers.issue_date], xlsx);
      var type = value('certificate_type').toLowerCase();
      var problems = [];
      if (!name || name.length > 200)
        problems.push('student_name is required (max 200 characters)');
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
        problems.push('student_email is not a valid email');
      if (phone && phone.length > 40)
        problems.push('student_phone must be 40 characters or fewer');
      if (!course || course.length > 300)
        problems.push('course_title is required (max 300 characters)');
      if (!date)
        problems.push(
          'issue_date must be a valid date (YYYY-MM-DD or MM/DD/YYYY)',
        );
      if (TYPES.indexOf(type) === -1)
        problems.push('certificate_type must be one of: ' + TYPES.join(', '));
      if (problems.length)
        errors.push('Row ' + rowNumber + ': ' + problems.join('; '));
      else {
        output.push({
          student_name: name,
          student_email: email,
          student_phone: phone || null,
          course_title: course,
          issue_date: date,
          certificate_type: type,
          verify_code: randomCode(new Date().getUTCFullYear(), used),
          signatories: [],
          status: 'valid',
        });
      }
    });
    if (errors.length)
      throw new Error(
        errors.slice(0, 8).join('\n') +
          (errors.length > 8
            ? '\n…plus ' + (errors.length - 8) + ' more row error(s).'
            : ''),
      );
    if (!output.length) throw new Error('The file has no valid data rows.');
    return output;
  }

  function init() {
    var anchor = field('breakdownSection');
    if (!anchor || field('bulkCertificateFile')) return;
    // Build the panel from script so the existing dashboard markup/features
    // remain untouched and preserve the site's existing card design.
    var section = document.createElement('section');
    section.id = 'supabaseBulkIssuanceSection';
    section.className =
      'bg-white dark:bg-dark-800 border border-slate-200 dark:border-white/10 rounded-3xl p-6 shadow-sm';
    section.innerHTML =
      '<div class="mb-5"><h2 class="text-2xl font-bold">Bulk certificate issuance</h2><p class="text-sm text-slate-500 mt-1">Upload CSV or Excel, preview unique IDs and verification links, then save metadata to the public Supabase registry. No PDF or PNG files are stored.</p></div>' +
      '<div class="flex flex-wrap items-center gap-3 mb-4"><button id="bulkSampleButton" type="button" class="px-4 py-2 rounded-full border border-slate-300 dark:border-white/10 text-sm font-semibold hover:border-gold"><i class="fas fa-download mr-2"></i>Download Sample CSV Template</button><button id="bulkSupabaseLoginButton" type="button" class="px-4 py-2 rounded-full border border-slate-300 dark:border-white/10 text-sm font-semibold hover:border-primary">Connect Supabase admin</button><button id="bulkSupabaseLogoutButton" type="button" class="hidden px-4 py-2 rounded-full border border-slate-300 dark:border-white/10 text-sm font-semibold">Disconnect Supabase</button><span id="bulkSupabaseSession" class="text-xs text-slate-500" role="status">Supabase admin connection required</span></div>' +
      '<form id="bulkSupabaseLoginForm" class="hidden grid-cols-1 md:grid-cols-[1fr_1fr_auto] gap-3 mb-4"><div><label for="bulkSupabaseEmail" class="block text-sm mb-1">Supabase admin email</label><input id="bulkSupabaseEmail" type="email" autocomplete="username" required class="w-full rounded-xl px-3 py-2.5 bg-slate-50 dark:bg-dark-900 border border-slate-200 dark:border-white/10"></div><div><label for="bulkSupabasePassword" class="block text-sm mb-1">Supabase admin password</label><input id="bulkSupabasePassword" type="password" autocomplete="current-password" required class="w-full rounded-xl px-3 py-2.5 bg-slate-50 dark:bg-dark-900 border border-slate-200 dark:border-white/10"></div><button class="self-end px-5 py-2.5 rounded-full bg-primary text-white font-bold">Connect</button></form><p id="bulkSupabaseAuthMessage" class="hidden text-sm mb-3" role="alert"></p>' +
      '<div class="flex flex-wrap items-end gap-3"><div class="min-w-[240px] flex-1"><label for="bulkCertificateFile" class="block text-sm mb-1">CSV or Excel file (.csv, .xlsx)</label><input id="bulkCertificateFile" type="file" accept=".csv,.xlsx,.xls" class="w-full rounded-xl px-3 py-2 bg-slate-50 dark:bg-dark-900 border border-slate-200 dark:border-white/10"></div><button id="bulkSaveButton" type="button" disabled class="px-5 py-2.5 rounded-full bg-gradient-to-r from-navy to-zsaTeal text-white font-bold disabled:opacity-50"><i class="fas fa-cloud-arrow-up mr-2"></i>Generate &amp; Save All to Supabase</button><button id="bulkExportButton" type="button" disabled class="px-4 py-2.5 rounded-full border border-slate-300 dark:border-white/10 text-sm font-semibold disabled:opacity-50"><i class="fas fa-file-csv mr-2"></i>Download Generated CSV</button></div>' +
      '<p class="text-xs text-slate-500 mt-2">Required headers: <code>student_name, student_email, course_title, issue_date, certificate_type</code>. Optional header: <code>student_phone</code>. Maximum ' +
      MAX_ROWS +
      ' rows. Supabase insert access is enforced by RLS for trusted <code>app_metadata.role</code> admin users; the publishable key alone cannot write.</p><p id="bulkCertificateMessage" class="hidden text-sm mt-3" role="status"></p>' +
      '<div id="bulkCertificatePreviewWrap" class="hidden mt-4 overflow-x-auto rounded-xl border border-slate-200 dark:border-white/10"><table class="w-full min-w-[980px] text-sm"><thead class="bg-slate-50 dark:bg-dark-900/60 text-slate-500 text-left text-xs uppercase"><tr><th class="px-3 py-2">Student</th><th class="px-3 py-2">Email</th><th class="px-3 py-2">Phone</th><th class="px-3 py-2">Course</th><th class="px-3 py-2">Issue date</th><th class="px-3 py-2">Type</th><th class="px-3 py-2">Verification code</th><th class="px-3 py-2">Verification URL</th></tr></thead><tbody id="bulkCertificatePreviewBody" class="divide-y divide-slate-200 dark:divide-white/10"></tbody></table></div>';
    anchor.parentElement.insertBefore(section, anchor.nextSibling);

    field('bulkSampleButton').addEventListener('click', function () {
      downloadCsv('ZSA-Certificate-Import-Template.csv', TEMPLATE_COLUMNS, [
        {
          student_name: 'Ada Lovelace',
          student_email: 'ada@example.com',
          student_phone: '+8801800000000',
          course_title: 'Example Course',
          issue_date: '2026-12-19',
          certificate_type: 'course',
        },
      ]);
    });

    field('bulkSupabaseLoginButton').addEventListener('click', async function () {
      try {
        var client = await loadSupabaseClient();
        var session = await client.auth.getSession();
        var user = session.data && session.data.session && session.data.session.user;
        if (user && ['admin', 'super_admin'].includes(user.app_metadata && user.app_metadata.role)) {
          field('bulkSupabaseSession').textContent = 'Connected as ' + user.email;
          field('bulkSupabaseLoginButton').classList.add('hidden');
          field('bulkSupabaseLogoutButton').classList.remove('hidden');
          return;
        }
        var form = field('bulkSupabaseLoginForm');
        form.classList.toggle('hidden');
        form.classList.toggle('grid');
      } catch (error) {
        setMessage(field('bulkSupabaseAuthMessage'), error.message || 'Could not connect to Supabase.', 'error');
      }
    });

    field('bulkSupabaseLoginForm').addEventListener(
      'submit',
      async function (event) {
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
          if (
            !result.data.user ||
            !['admin', 'super_admin'].includes(
              result.data.user.app_metadata &&
                result.data.user.app_metadata.role,
            )
          ) {
            await client.auth.signOut();
            throw new Error(
              'This Supabase account is not marked as an admin in trusted app_metadata.role.',
            );
          }
          field('bulkSupabasePassword').value = '';
          field('bulkSupabaseLoginForm').classList.add('hidden');
          field('bulkSupabaseLoginForm').classList.remove('grid');
          field('bulkSupabaseSession').textContent =
            'Connected as ' + result.data.user.email;
          field('bulkSupabaseLoginButton').classList.add('hidden');
          field('bulkSupabaseLogoutButton').classList.remove('hidden');
        } catch (error) {
          setMessage(
            message,
            error.message || 'Supabase sign in failed.',
            'error',
          );
        }
      },
    );

    field('bulkSupabaseLogoutButton').addEventListener(
      'click',
      async function () {
        try {
          var client = await loadSupabaseClient();
          await client.auth.signOut();
        } catch (_) {}
        field('bulkSupabaseSession').textContent =
          'Supabase admin connection required';
        field('bulkSupabaseLoginButton').classList.remove('hidden');
        field('bulkSupabaseLogoutButton').classList.add('hidden');
      },
    );

    field('bulkCertificateFile').addEventListener(
      'change',
      async function (event) {
        var file = event.target.files && event.target.files[0];
        var message = field('bulkCertificateMessage');
        rows = [];
        renderPreview();
        message.classList.add('hidden');
        if (!file) return;
        if (!/\.(csv|xlsx|xls)$/i.test(file.name))
          return setMessage(
            message,
            'Choose a .csv, .xlsx, or .xls file.',
            'error',
          );
        if (file.size > MAX_FILE_BYTES)
          return setMessage(
            message,
            'File exceeds the 5 MB upload limit.',
            'error',
          );
        try {
          var xlsx = await loadXlsx();
          var workbook = xlsx.read(await file.arrayBuffer(), {
            type: 'array',
            cellDates: true,
          });
          var firstSheet = workbook.Sheets[workbook.SheetNames[0]];
          if (!firstSheet) throw new Error('The workbook contains no sheets.');
          var data = xlsx.utils.sheet_to_json(firstSheet, {
            defval: '',
            raw: true,
            blankrows: false,
          });
          if (data.length > MAX_ROWS)
            throw new Error(
              'This upload contains ' +
                data.length +
                ' rows; the limit is ' +
                MAX_ROWS +
                '.',
            );
          rows = parseRows(data, xlsx);
          rows.forEach(function (row) {
            row.verification_url = verificationUrl(row.verify_code);
          });
          renderPreview();
          field('bulkExportButton').disabled = false;
          setMessage(
            message,
            'Preview ready: ' +
              rows.length +
              ' certificate row(s). Nothing has been saved yet. Generated CSV will be marked preview-only until saved.',
            'success',
          );
        } catch (error) {
          rows = [];
          renderPreview();
          setMessage(
            message,
            error.message || 'Could not parse the uploaded file.',
            'error',
          );
        }
      },
    );

    field('bulkSaveButton').addEventListener('click', async function () {
      var message = field('bulkCertificateMessage');
      if (!rows.length)
        return setMessage(
          message,
          'Upload and preview a valid CSV/XLSX file first.',
          'error',
        );
      var button = field('bulkSaveButton');
      button.disabled = true;
      try {
        var client = await loadSupabaseClient();
        var auth = await client.auth.getUser();
        var user = auth.data && auth.data.user;
        if (auth.error || !user)
          throw new Error(
            'Connect a Supabase Auth admin account before saving.',
          );
        var appRole = user.app_metadata && user.app_metadata.role;
        if (!['admin', 'super_admin'].includes(appRole))
          throw new Error(
            'Supabase account lacks trusted admin role metadata.',
          );
        var payload = rows.map(function (row) {
          return {
            verify_code: row.verify_code,
            student_name: row.student_name,
            student_email: row.student_email,
            student_phone: row.student_phone || null,
            course_title: row.course_title,
            issue_date: row.issue_date,
            certificate_type: row.certificate_type,
            signatories: row.signatories,
            status: 'valid',
          };
        });
        var result = await client.from('certificates').insert(payload);
        if (result.error) throw result.error;
        // Keep INSERT limited to its default minimal response; read access is
        // not needed to confirm the successful batch or export its codes.
        rows = rows.map(function (row) {
          return Object.assign({}, row, { saved: true });
        });
        renderPreview();
        field('bulkExportButton').disabled = false;
        setMessage(
          message,
          'Saved ' +
            rows.filter(function (row) {
              return row.saved;
            }).length +
            ' certificate metadata row(s) to Supabase. Download the generated CSV to share the verification links.',
          'success',
        );
      } catch (error) {
        setMessage(
          message,
          (error.message || 'Supabase insert failed.') +
            ' Check that the Supabase authenticated role has INSERT permission and the trusted admin RLS policy is applied.',
          'error',
        );
      } finally {
        button.disabled = rows.length === 0;
      }
    });

    field('bulkExportButton').addEventListener('click', function () {
      if (!rows.length) return;
      var headers = TEMPLATE_COLUMNS.concat([
        'verify_code',
        'verification_url',
        'status',
      ]);
      downloadCsv(
        'ZSA-Generated-Certificates.csv',
        headers,
        rows.map(function (row) {
          return Object.assign({}, row, {
            status: row.saved ? 'saved' : 'preview-only',
          });
        }),
      );
    });

    // Supabase Auth/CDN is only contacted when this option is opened.
  }

  if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
