/* ==========================================================================
   Zun Synthesis Academy — client-side certificate renderer & exporter
   Shared by app/static/verify.html and demo-certificates/demo-certificate.html.

   Responsibilities:
     * build the 2 hand-written SVG demo signatures
     * generate the QR code client-side (qrcode-generator CDN) pointing at
       the verification link for the certificate's verify_code
     * fill the certificate sheet from a metadata row
     * export the sheet as PNG (html2canvas) and PDF (jsPDF) — all in-browser,
       nothing is uploaded anywhere
     * three-state light/dark/system theme toggle (same keys as the site)

   Public API: window.ZSA_CERT
   ========================================================================== */
(function (global) {
  'use strict';

  var CDN = {
    qr: 'https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.min.js',
    html2canvas:
      'https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.min.js',
    jsPDF: 'https://cdn.jsdelivr.net/npm/jspdf@2.5.2/dist/jspdf.umd.min.js',
    logo: '/js/zsa-logo-data.js',
  };

  /* Fallback logo (same image, inlined at build time) lives in
     /js/zsa-logo-data.js — the page loads it before this script. */
  var FALLBACK_LOGO = 'ZSA Only Logo.jpeg';

  /* Load a CDN script once; resolves with the global it defines. */
  var scriptPromises = {};

  /* Pending QR draws keyed by canvas element, so an export started while the
     QR library is still loading / the QR is still being painted waits for it
     instead of capturing a blank QR slot. */
  var qrJobs = [];
  function trackQr(canvas, promise) {
    var entry = { canvas: canvas, promise: promise };
    qrJobs.push(entry);
    var remove = function () {
      var i = qrJobs.indexOf(entry);
      if (i !== -1) qrJobs.splice(i, 1);
    };
    promise.then(remove, remove);
    return promise;
  }
  function waitForQR(sheet) {
    var jobs = qrJobs
      .filter(function (e) {
        return !sheet || !sheet.contains || sheet.contains(e.canvas);
      })
      .map(function (e) {
        return e.promise.catch(function () {});
      });
    return jobs.length ? Promise.all(jobs) : Promise.resolve();
  }
  function loadScript(src, globalName) {
    if (globalName && global[globalName])
      return Promise.resolve(global[globalName]);
    if (scriptPromises[src]) return scriptPromises[src];
    scriptPromises[src] = new Promise(function (resolve, reject) {
      var el = document.createElement('script');
      el.src = src;
      el.async = true;
      el.onload = function () {
        if (globalName && !global[globalName]) {
          reject(
            new Error(
              'Loaded ' + src + ' but ' + globalName + ' is unavailable.',
            ),
          );
        } else {
          resolve(global[globalName]);
        }
      };
      el.onerror = function () {
        reject(new Error('Failed to load ' + src));
      };
      document.head.appendChild(el);
    });
    return scriptPromises[src];
  }

  /* ---------- Demo signatures (inline SVG, hand-written look) ---------- */
  var SIGNATURES = {
    founder:
      '<svg class="cert-sign__svg" viewBox="0 0 220 74" role="img" aria-label="Founder and Director signature">' +
      '<path d="M12 52 C22 26, 34 14, 40 18 C46 23, 28 52, 26 58 C24 64, 38 50, 52 36 C60 28, 66 34, 60 46 C56 54, 66 56, 78 42 C88 30, 98 18, 100 26 C102 34, 84 58, 88 60 C94 62, 110 34, 122 24 C130 17, 130 30, 126 44 C124 52, 132 52, 144 38 C152 28, 162 22, 164 30 C166 38, 154 48, 150 56 C148 62, 162 50, 176 38 C188 28, 200 30, 206 38" ' +
      'fill="none" stroke="#10253f" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<path d="M30 64 C70 58, 120 60, 196 54" fill="none" stroke="#c98a1c" stroke-width="2" stroke-linecap="round" opacity="0.9"/>' +
      '<circle cx="198" cy="60" r="2.4" fill="#0e7470"/>' +
      '</svg>',
    instructor:
      '<svg class="cert-sign__svg" viewBox="0 0 220 74" role="img" aria-label="Course Instructor signature">' +
      '<path d="M14 56 C12 36, 20 16, 34 16 C44 16, 40 34, 30 44 C22 52, 30 58, 44 48 C56 40, 64 20, 72 22 C80 24, 64 48, 70 54 C76 60, 92 34, 102 28 C112 22, 104 42, 100 52 C96 62, 112 46, 126 34 C136 26, 130 46, 134 54 C138 62, 152 44, 166 34 C180 24, 170 46, 174 54 C178 62, 192 50, 204 40" ' +
      'fill="none" stroke="#0b3b3a" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<path d="M58 20 C70 12, 92 12, 104 20" fill="none" stroke="#0b3b3a" stroke-width="2" stroke-linecap="round" opacity="0.75"/>' +
      '<path d="M24 64 C72 60, 130 62, 200 56" fill="none" stroke="#c98a1c" stroke-width="2" stroke-linecap="round" opacity="0.9"/>' +
      '<circle cx="202" cy="62" r="2.4" fill="#0e7470"/>' +
      '</svg>',
  };

  /* ---------- QR code (client-side, SVG-free canvas) ---------- */
  function drawQR(canvas, text) {
    return loadScript(CDN.qr, 'qrcode').then(function (qrcode) {
      var qr = qrcode(0, 'M');
      qr.addData(text);
      qr.make();
      var count = qr.getModuleCount();
      var size = 232; // internal pixel size (crisp at 100–150 CSS px + exports)
      canvas.width = size;
      canvas.height = size;
      var ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, size, size);
      var quiet = 2; // quiet zone modules
      var total = count + quiet * 2;
      var cell = size / total;
      ctx.fillStyle = '#10253f';
      for (var r = 0; r < count; r++) {
        for (var c = 0; c < count; c++) {
          if (qr.isDark(r, c)) {
            ctx.fillRect(
              Math.floor((c + quiet) * cell),
              Math.floor((r + quiet) * cell),
              Math.ceil(cell),
              Math.ceil(cell),
            );
          }
        }
      }
      canvas.setAttribute(
        'aria-label',
        'QR code to verify certificate: ' + text,
      );
      return text;
    });
  }

  /* ---------- Formatting ---------- */
  function formatDate(value) {
    if (!value) return '';
    // Accept YYYY-MM-DD / ISO timestamps / Date
    var d =
      value instanceof Date
        ? value
        : new Date(String(value).length <= 10 ? value + 'T00:00:00' : value);
    if (isNaN(d.getTime())) return String(value);
    var months = [
      'January',
      'February',
      'March',
      'April',
      'May',
      'June',
      'July',
      'August',
      'September',
      'October',
      'November',
      'December',
    ];
    return months[d.getMonth()] + ' ' + d.getDate() + ', ' + d.getFullYear();
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /* ---------- Fill the certificate sheet from a metadata row ----------
     row = { verify_code, student_name, course_title, issue_date,
             certificate_type?, signatories? } */
  function renderSheet(root, row, options) {
    options = options || {};
    root = root || document;
    var q = function (sel) {
      return root.querySelector(sel);
    };
    var text = function (sel, val) {
      var el = q(sel);
      if (el) el.textContent = val == null ? '' : String(val);
    };

    var code = String(row.verify_code || '').trim();

    text("[data-cert='recipient']", row.student_name || '—');
    text("[data-cert='course']", row.course_title || '—');
    text("[data-cert='date']", formatDate(row.issue_date) || '—');
    text("[data-cert='id']", code || '—');

    // Signatures: a record carries 0-3 signatories ({ name, title }). The
    // sheet has two signature slots; when a record supplies fewer signatories
    // than slots the empty slot is hidden (matching the backend renderer,
    // which only draws the signatories the record actually has). The demo
    // page passes two signatories, so both of its slots stay filled.
    var signers = Array.isArray(row.signatories) ? row.signatories : [];
    var roles = [
      {
        key: 'founder',
        role: 'Founder & Director',
        fallbackName: 'Zun Synthesis Academy',
      },
      {
        key: 'instructor',
        role: 'Course Instructor',
        fallbackName: 'Zun Synthesis Academy',
      },
    ];
    roles.forEach(function (r, i) {
      var svgSlot = q("[data-sig='" + r.key + "']");
      if (svgSlot) svgSlot.innerHTML = SIGNATURES[r.key];
      var signer = signers[i] || {};
      var rawName = String(signer.name || '').trim();
      var rawTitle = String(signer.title || signer.role || '').trim();
      // Accept both { name: person, title: role } and legacy demo records
      // where name contains the role and title contains the person's name.
      var roleFirst =
        /^(founder|course instructor|director|instructor)\b/i.test(rawName);
      var role = roleFirst ? rawName : rawTitle;
      var legacyPlaceholder =
        roleFirst &&
        (rawTitle === 'Zun Synthesis Academy' ||
          rawTitle === String(row.course_title || '').trim());
      var name = legacyPlaceholder
        ? 'Demo signature'
        : roleFirst
          ? rawTitle
          : rawName;
      text("[data-sig-role='" + r.key + "']", role || r.role);
      text("[data-sig-name='" + r.key + "']", name || r.fallbackName);
      var block = svgSlot ? svgSlot.parentElement : null;
      if (block) block.hidden = !name;
    });

    // When the row carries 3 signatories the 2-slot footer cannot show the
    // third one; surface it in the certificate metadata row instead.
    var extra = signers.slice(roles.length).filter(function (s) {
      return s && String(s.name || '').trim();
    });
    var extraMeta = q("[data-cert='third-signer']");
    if (extraMeta) {
      if (extra.length) {
        extraMeta.hidden = false;
        text(
          "[data-cert='third-role']",
          String(extra[0].title || extra[0].role || 'Signatory'),
        );
        text("[data-cert='third-name']", String(extra[0].name));
      } else {
        extraMeta.hidden = true;
      }
    }

    // QR: verification link for this verify_code
    var canvas = q("[data-cert='qr']");
    var verifyBase =
      options.verifyBaseUrl ||
      (root.documentElement &&
        root.documentElement.dataset &&
        root.documentElement.dataset.verifyBase) ||
      'verify.html';
    var link = '';
    if (code) {
      var sep = verifyBase.indexOf('?') === -1 ? '?' : '&';
      link = verifyBase + sep + 'id=' + encodeURIComponent(code);
    }
    if (canvas) {
      if (link) {
        var prevJob = canvas._zsaQrJob;
        if (prevJob) prevJob.catch(function () {});
        var job = drawQR(canvas, link).then(
          function (text) {
            if (canvas._zsaQrJob === job)
              canvas.setAttribute('data-qr-done', '1');
            return text;
          },
          function (err) {
            if (canvas._zsaQrJob === job) {
              canvas.setAttribute('data-qr-error', err.message || String(err));
            }
            throw err;
          },
        );
        canvas._zsaQrJob = job;
        trackQr(canvas, job);
      }
    }
    // Title/meta may wrap to more lines for long names; fit again next frame.
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(function () {
        fitSheet(q('.cert-sheet'));
      });
    }
    return link;
  }

  /* ---------- Export: PNG / PDF, fully client-side ---------- */
  function ensureExportLibs() {
    return Promise.all([
      loadScript(CDN.html2canvas, 'html2canvas'),
      loadScript(CDN.jsPDF, 'jspdf'),
    ]).then(function (libs) {
      // jsPDF's UMD bundle exposes `window.jspdf = { jsPDF }`; fall back to a
      // plain `window.jsPDF` constructor when bundled differently.
      var jspdfGlobal = libs[1];
      var JsPDF =
        (jspdfGlobal && jspdfGlobal.jsPDF) ||
        (typeof global.jsPDF === 'function' ? global.jsPDF : null);
      if (typeof JsPDF !== 'function') {
        throw new Error('jsPDF loaded but its constructor is unavailable.');
      }
      return { html2canvas: libs[0], jsPDF: JsPDF };
    });
  }

  /* html2canvas clones into an iframe; local images and canvas are captured.
     The sheet uses only CSS (no external fonts required), so it is safe.
     On narrow viewports the sheet is CSS-scaled; capture at full design size
     by temporarily neutralizing the transform. */
  function captureSheet(sheet) {
    // The QR code is painted asynchronously; wait for it (and the export
    // libraries) before capturing so the first download is never blank.
    return Promise.all([waitForQR(sheet), ensureExportLibs()]).then(
      function (results) {
        var libs = results[1];
        var scale = Math.min(
          3,
          Math.max(2, window.devicePixelRatio || 1) * 1.5,
        );
        var prevTransform = sheet.style.transform;
        var prevTransformOrigin = sheet.style.transformOrigin;
        sheet.style.transform = 'none';
        sheet.style.transformOrigin = 'top left';
        var restore = function () {
          sheet.style.transform = prevTransform;
          sheet.style.transformOrigin = prevTransformOrigin;
        };
        return libs
          .html2canvas(sheet, {
            backgroundColor: null,
            scale: scale,
            useCORS: true,
            allowTaint: false,
            logging: false,
            imageTimeout: 8000,
          })
          .then(function (canvas) {
            restore();
            return { canvas: canvas, libs: libs };
          })
          .catch(function (err) {
            restore();
            throw err;
          });
      },
    );
  }

  function fileBase(row) {
    var code = (row && row.verify_code) || 'certificate';
    var name = (row && row.student_name) || '';
    var slug = String(name)
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
    return 'ZSA-Certificate-' + (slug ? slug + '-' : '') + code;
  }

  function downloadDataUrl(url, filename) {
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      a.remove();
    }, 0);
  }

  function exportPNG(sheet, row) {
    return captureSheet(sheet).then(function (res) {
      var url = res.canvas.toDataURL('image/png');
      var filename = fileBase(row) + '.png';
      downloadDataUrl(url, filename);
      return filename;
    });
  }

  function exportPDF(sheet, row) {
    return captureSheet(sheet).then(function (res) {
      var canvas = res.canvas;
      var JsPDF = res.libs.jsPDF;
      // Landscape A4 (297 x 210 mm) — matches the sheet aspect ratio (1.414:1).
      var pdf = new JsPDF({
        orientation: 'landscape',
        unit: 'mm',
        format: 'a4',
        compress: true,
      });
      var pageW = pdf.internal.pageSize.getWidth();
      var pageH = pdf.internal.pageSize.getHeight();
      var imgW = pageW - 12;
      var imgH = (canvas.height / canvas.width) * imgW;
      if (imgH > pageH - 12) {
        imgH = pageH - 12;
        imgW = (canvas.width / canvas.height) * imgH;
      }
      var x = (pageW - imgW) / 2;
      var y = (pageH - imgH) / 2;
      pdf.addImage(
        canvas.toDataURL('image/png'),
        'PNG',
        x,
        y,
        imgW,
        imgH,
        undefined,
        'FAST',
      );
      var filename = fileBase(row) + '.pdf';
      pdf.save(filename);
      return filename;
    });
  }

  /* ---------- Theme toggle (3-state, matches the site) ---------- */
  function initTheme(button) {
    var states = ['light', 'dark', 'system'];
    var theme = localStorage.getItem('zsa-theme') || 'light';
    if (states.indexOf(theme) === -1) theme = 'light';
    var mq = window.matchMedia
      ? window.matchMedia('(prefers-color-scheme: dark)')
      : null;
    var icons = {
      light:
        '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
      dark: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z"/></svg>',
      system:
        '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/></svg>',
    };
    function apply() {
      var dark = theme === 'dark' || (theme === 'system' && mq && mq.matches);
      document.documentElement.classList.toggle('dark', dark);
      if (button) {
        button.innerHTML = icons[theme];
        button.title = 'Theme: ' + theme;
        button.setAttribute(
          'aria-label',
          'Theme: ' + theme + '. Click to change.',
        );
      }
    }
    if (button) {
      button.addEventListener('click', function () {
        theme = states[(states.indexOf(theme) + 1) % states.length];
        localStorage.setItem('zsa-theme', theme);
        apply();
      });
    }
    if (mq && mq.addEventListener) {
      mq.addEventListener('change', function () {
        if (theme === 'system') apply();
      });
    }
    apply();
    return { apply: apply };
  }

  function toast(message, ms) {
    var el = document.getElementById('vcToast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'vcToast';
      el.className = 'vc-toast';
      el.setAttribute('role', 'status');
      el.setAttribute('aria-live', 'polite');
      document.body.appendChild(el);
    }
    el.textContent = message;
    el.classList.add('is-visible');
    clearTimeout(el._t);
    el._t = setTimeout(function () {
      el.classList.remove('is-visible');
    }, ms || 3200);
  }

  /* Make every <img data-logo> use the inlined data URI when available so
     html2canvas never taints/fails and the logo works from file:// too. */
  function applyInlineLogo() {
    var uri = global.ZSA_LOGO_DATA_URI;
    if (!uri) return;
    Array.prototype.forEach.call(
      document.querySelectorAll('img[data-logo]'),
      function (img) {
        img.src = uri;
      },
    );
  }

  /* On narrow viewports the certificate keeps its 980px design layout and is
     scaled down as a whole so text never overlaps/clips.

     The sheet is sized explicitly (width * ratio) instead of relying on
     CSS aspect-ratio: all of its content is absolutely positioned, and
     Chromium does not always resolve an aspect-ratio-only height for such
     elements (it collapsed to a fraction of the correct height). */
  var DESIGN_WIDTH = 980;
  var SHEET_RATIO = 1.4141;
  var DESIGN_HEIGHT = Math.round(DESIGN_WIDTH / SHEET_RATIO);
  function fitSheet(sheet) {
    if (!sheet) return;
    var fit = sheet.parentElement;
    if (!fit || !fit.classList.contains('cert-fit')) return;
    var available = fit.clientWidth;
    if (!available) return;
    sheet.style.height = DESIGN_HEIGHT + 'px';
    var scale = Math.min(1, available / DESIGN_WIDTH);
    fit.classList.toggle('is-scaled', scale < 1);
    if (scale < 1) {
      fit.style.setProperty('--sheet-scale', String(scale));
      fit.style.setProperty(
        '--sheet-fit-height',
        Math.ceil(DESIGN_HEIGHT * scale) + 'px',
      );
    } else {
      fit.style.removeProperty('--sheet-scale');
      fit.style.removeProperty('--sheet-fit-height');
    }
  }

  /* Keep the sheet fitted on resize (debounced with rAF). */
  function observeFit(sheet) {
    fitSheet(sheet);
    var raf = 0;
    var onResize = function () {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(function () {
        fitSheet(sheet);
      });
    };
    window.addEventListener('resize', onResize);
    if (window.ResizeObserver) {
      var ro = new ResizeObserver(onResize);
      ro.observe(sheet.parentElement);
    }
    return onResize;
  }

  global.ZSA_CERT = {
    CDN: CDN,
    SIGNATURES: SIGNATURES,
    FALLBACK_LOGO: FALLBACK_LOGO,
    loadScript: loadScript,
    drawQR: drawQR,
    formatDate: formatDate,
    escapeHtml: escapeHtml,
    renderSheet: renderSheet,
    fitSheet: fitSheet,
    observeFit: observeFit,
    exportPNG: exportPNG,
    exportPDF: exportPDF,
    fileBase: fileBase,
    initTheme: initTheme,
    toast: toast,
    applyInlineLogo: applyInlineLogo,
    ensureExportLibs: ensureExportLibs,
  };
})(typeof window !== 'undefined' ? window : globalThis);
