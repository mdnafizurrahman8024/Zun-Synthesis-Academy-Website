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
      '<svg class="cert-sign__svg" viewBox="0 0 220 64" role="img" aria-label="Founder signature">' +
      '<path d="M12 46 C22 14, 34 10, 32 42 C30 56, 44 26, 56 18 C64 12, 60 36, 56 46 C66 38, 76 26, 84 30 C92 34, 80 50, 92 46 C104 42, 118 16, 124 22 C128 28, 114 48, 126 44 C138 40, 148 28, 154 34 C160 40, 174 28, 186 36 C194 41, 202 38, 208 34" ' +
      'fill="none" stroke="#0B2545" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<path d="M24 52 C70 47, 134 49, 198 46" fill="none" stroke="#0B2545" stroke-width="1.2" stroke-linecap="round" opacity="0.65"/>' +
      '</svg>',
    instructor:
      '<svg class="cert-sign__svg" viewBox="0 0 220 64" role="img" aria-label="Instructor signature">' +
      '<path d="M16 44 C14 20, 30 10, 42 18 C52 26, 34 44, 52 44 C66 44, 72 22, 82 20 C90 18, 84 44, 96 42 C108 40, 118 18, 126 24 C132 30, 120 46, 136 42 C150 38, 162 24, 172 32 C180 38, 192 32, 204 28" ' +
      'fill="none" stroke="#0B2545" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<path d="M62 18 C82 13, 108 12, 132 16" fill="none" stroke="#0B2545" stroke-width="1.4" stroke-linecap="round" opacity="0.7"/>' +
      '</svg>',
    extra:
      '<svg class="cert-sign__svg" viewBox="0 0 220 64" role="img" aria-label="Signatory signature">' +
      '<path d="M18 42 C30 14, 48 12, 46 38 C44 50, 62 32, 74 24 C84 18, 84 40, 96 42 C110 44, 122 18, 132 24 C138 30, 128 46, 144 40 C158 34, 172 28, 186 36 C194 40, 200 36, 206 32" ' +
      'fill="none" stroke="#0B2545" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<path d="M34 50 C88 46, 144 47, 194 45" fill="none" stroke="#0B2545" stroke-width="1.2" stroke-linecap="round" opacity="0.6"/>' +
      '</svg>',
  };

  /* ---------- Symmetrical DNA double-helix border frame (inline SVG) ---------- */
  function helixPath(x0, y0, length, amp, periods, vertical, phase) {
    var steps = periods * 16;
    var pts = [];
    for (var i = 0; i <= steps; i++) {
      var t = i / steps;
      var offset = Math.sin(t * periods * Math.PI * 2 + phase) * amp;
      var x = vertical ? x0 + offset : x0 + t * length;
      var y = vertical ? y0 + t * length : y0 + offset;
      pts.push((i === 0 ? 'M' : 'L') + x.toFixed(1) + ' ' + y.toFixed(1));
    }
    return pts.join(' ');
  }

  function helixRungs(x0, y0, length, amp, periods, vertical) {
    var count = periods * 6;
    var out = '';
    for (var i = 1; i < count; i++) {
      var t = i / count;
      var o = Math.sin(t * periods * Math.PI * 2) * amp;
      if (Math.abs(o) < 2.2) continue;
      if (vertical) {
        var yy = (y0 + t * length).toFixed(1);
        out +=
          '<line x1="' +
          (x0 - o).toFixed(1) +
          '" y1="' +
          yy +
          '" x2="' +
          (x0 + o).toFixed(1) +
          '" y2="' +
          yy +
          '"/>';
      } else {
        var xx = (x0 + t * length).toFixed(1);
        out +=
          '<line x1="' +
          xx +
          '" y1="' +
          (y0 - o).toFixed(1) +
          '" x2="' +
          xx +
          '" y2="' +
          (y0 + o).toFixed(1) +
          '"/>';
      }
    }
    return out;
  }

  function buildDnaFrameSvg() {
    var W = 980;
    var H = 693;
    var navy = '#0B2545';
    var gold = '#B6841D';
    var bg = '#FFFFFF';
    var cx = W / 2;
    var cy = H / 2;

    // Exact connected geometric border matching the Master Template:
    // sharp inner rectangle (58px inset) + outer connected corner-bevel rails
    // + smooth intertwining navy/gold DNA helices + continuous center X-diamond knots.
    function hHelix(x0, y0, len) {
      return (
        '<g stroke="' + navy + '" stroke-width="1.25">' +
        helixRungs(x0, y0, len, 10.5, 1.5, false) +
        '</g>' +
        '<path d="' + helixPath(x0, y0, len, 10.5, 1.5, false, 0) +
        '" fill="none" stroke="' + navy + '" stroke-width="2.0" stroke-linecap="round"/>' +
        '<path d="' + helixPath(x0, y0, len, 10.5, 1.5, false, Math.PI) +
        '" fill="none" stroke="' + gold + '" stroke-width="2.0" stroke-linecap="round"/>'
      );
    }

    function vHelix(x0, y0, len) {
      return (
        '<g stroke="' + navy + '" stroke-width="1.25">' +
        helixRungs(x0, y0, len, 10.5, 1.5, true) +
        '</g>' +
        '<path d="' + helixPath(x0, y0, len, 10.5, 1.5, true, 0) +
        '" fill="none" stroke="' + navy + '" stroke-width="2.0" stroke-linecap="round"/>' +
        '<path d="' + helixPath(x0, y0, len, 10.5, 1.5, true, Math.PI) +
        '" fill="none" stroke="' + gold + '" stroke-width="2.0" stroke-linecap="round"/>'
      );
    }

    function hBand(dirY) {
      // dirY = +1 for top edge, -1 for bottom edge (mirrors around y = cy)
      var y = dirY === 1 ? 30 : H - 30;
      var outer = y - dirY * 10;
      var inner = y + dirY * 10;
      var mid = y;
      return (
        // Outer navy ribbon connected cleanly into center X-diamond knot
        '<path d="M 224 ' + outer + ' L 244 ' + outer + ' L 266 ' + inner + ' L ' + (cx - 26) + ' ' + inner + ' L ' + cx + ' ' + (mid - dirY * 17) + ' L ' + (cx + 26) + ' ' + inner + ' L ' + (W - 266) + ' ' + inner + ' L ' + (W - 244) + ' ' + outer + ' L ' + (W - 224) + ' ' + outer + '" fill="none" stroke="' + navy + '" stroke-width="1.9" stroke-linejoin="miter"/>' +
        // Inner navy ribbon crossing over to form the outer diamond X-knot
        '<path d="M 224 ' + inner + ' L 244 ' + inner + ' L 266 ' + outer + ' L ' + (cx - 26) + ' ' + outer + ' L ' + cx + ' ' + (mid + dirY * 17) + ' L ' + (cx + 26) + ' ' + outer + ' L ' + (W - 266) + ' ' + outer + ' L ' + (W - 244) + ' ' + inner + ' L ' + (W - 224) + ' ' + inner + '" fill="none" stroke="' + navy + '" stroke-width="1.9" stroke-linejoin="miter"/>' +
        // Crisp gold center line + inner chevron
        '<line x1="268" y1="' + mid + '" x2="' + (cx - 18) + '" y2="' + mid + '" stroke="' + gold + '" stroke-width="1.8"/>' +
        '<line x1="' + (cx + 18) + '" y1="' + mid + '" x2="' + (W - 268) + '" y2="' + mid + '" stroke="' + gold + '" stroke-width="1.8"/>' +
        '<path d="M ' + (cx - 9) + ' ' + mid + ' L ' + cx + ' ' + (mid - dirY * 9) + ' L ' + (cx + 9) + ' ' + mid + '" fill="none" stroke="' + gold + '" stroke-width="1.7"/>' +
        // DNA double helices left & right
        hHelix(110, mid, 114) +
        hHelix(W - 224, mid, 114)
      );
    }

    function vBand(dirX) {
      // dirX = +1 for left edge, -1 for right edge
      var x = dirX === 1 ? 30 : W - 30;
      var outer = x - dirX * 10;
      var inner = x + dirX * 10;
      var mid = x;
      return (
        '<path d="M ' + outer + ' 200 L ' + outer + ' 220 L ' + inner + ' 242 L ' + inner + ' ' + (cy - 26) + ' L ' + (mid - dirX * 17) + ' ' + cy + ' L ' + inner + ' ' + (cy + 26) + ' L ' + inner + ' ' + (H - 242) + ' L ' + outer + ' ' + (H - 220) + ' L ' + outer + ' ' + (H - 200) + '" fill="none" stroke="' + navy + '" stroke-width="1.9" stroke-linejoin="miter"/>' +
        '<path d="M ' + inner + ' 200 L ' + inner + ' 220 L ' + outer + ' 242 L ' + outer + ' ' + (cy - 26) + ' L ' + (mid + dirX * 17) + ' ' + cy + ' L ' + outer + ' ' + (cy + 26) + ' L ' + outer + ' ' + (H - 242) + ' L ' + inner + ' ' + (H - 220) + ' L ' + inner + ' ' + (H - 200) + '" fill="none" stroke="' + navy + '" stroke-width="1.9" stroke-linejoin="miter"/>' +
        '<line x1="' + mid + '" y1="244" x2="' + mid + '" y2="' + (cy - 18) + '" stroke="' + gold + '" stroke-width="1.8"/>' +
        '<line x1="' + mid + '" y1="' + (cy + 18) + '" x2="' + mid + '" y2="' + (H - 244) + '" stroke="' + gold + '" stroke-width="1.8"/>' +
        '<path d="M ' + mid + ' ' + (cy - 9) + ' L ' + (mid - dirX * 9) + ' ' + cy + ' L ' + mid + ' ' + (cy + 9) + '" fill="none" stroke="' + gold + '" stroke-width="1.7"/>' +
        vHelix(mid, 100, 100) +
        vHelix(mid, H - 200, 100)
      );
    }

    function corner(sx, sy, ox, oy) {
      return (
        '<g transform="translate(' + ox + ',' + oy + ') scale(' + sx + ',' + sy + ')" fill="none" stroke-linejoin="miter">' +
        '<polyline points="20,100 20,20 110,20" stroke="' + navy + '" stroke-width="2.0"/>' +
        '<polyline points="30,100 30,30 110,30" stroke="' + gold + '" stroke-width="1.9"/>' +
        '<polyline points="40,100 40,40 110,40" stroke="' + navy + '" stroke-width="1.9"/>' +
        '<polygon points="20,82 40,100 40,82 20,64" fill="' + bg + '" stroke="none"/>' +
        '<line x1="20" y1="74" x2="40" y2="96" stroke="' + navy + '" stroke-width="1.9"/>' +
        '<line x1="80" y1="20" x2="104" y2="40" stroke="' + navy + '" stroke-width="1.9"/>' +
        '</g>'
      );
    }

    return (
      '<svg viewBox="0 0 ' + W + ' ' + H + '" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" preserveAspectRatio="none">' +
      '<rect width="' + W + '" height="' + H + '" fill="' + bg + '"/>' +
      // Crisp sharp inner navy border frame
      '<rect x="58" y="58" width="' + (W - 116) + '" height="' + (H - 116) + '" fill="none" stroke="' + navy + '" stroke-width="1.8"/>' +
      // Connected continuous 4-side DNA + X-diamond borders
      hBand(1) + hBand(-1) + vBand(1) + vBand(-1) +
      // Seamless connected corners
      corner(1, 1, 0, 0) +
      corner(-1, 1, W, 0) +
      corner(1, -1, 0, H) +
      corner(-1, -1, W, H) +
      '</svg>'
    );
  }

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
    return d.getDate() + ' ' + months[d.getMonth()] + ' ' + d.getFullYear();
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /* ---------- Official circular SVG ZSA Seal ---------- */
  function buildSealSvg() {
    return (
      '<svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Zun Synthesis Academy official seal">' +
      '<circle cx="60" cy="60" r="54" fill="#FCFBF6" stroke="#C98A1C" stroke-width="2.5"/>' +
      '<circle cx="60" cy="60" r="47" fill="none" stroke="#0B2545" stroke-width="1.2" stroke-dasharray="3 2.5"/>' +
      '<circle cx="60" cy="60" r="34" fill="#0B2545" stroke="#C98A1C" stroke-width="1.5"/>' +
      '<text x="60" y="55" text-anchor="middle" fill="#FCFBF6" font-family="Playfair Display, Georgia, serif" font-size="18" font-weight="700" letter-spacing="2">ZSA</text>' +
      '<text x="60" y="70" text-anchor="middle" fill="#E9C77A" font-family="Inter, Arial, sans-serif" font-size="6.8" font-weight="700" letter-spacing="1.4">VERIFIED</text>' +
      '<text x="60" y="80" text-anchor="middle" fill="#9FE0DC" font-family="Inter, Arial, sans-serif" font-size="5.6" font-weight="600" letter-spacing="0.9">ACADEMY</text>' +
      '<circle cx="60" cy="18" r="2" fill="#0E7470"/>' +
      '<circle cx="60" cy="102" r="2" fill="#0E7470"/>' +
      '<circle cx="18" cy="60" r="2" fill="#0E7470"/>' +
      '<circle cx="102" cy="60" r="2" fill="#0E7470"/>' +
      '</svg>'
    );
  }

  /* ---------- Free vs. Paid & Certificate Type Heading Presets ---------- */
  function resolveTemplateCopy(row) {
    var tier = String(row.program_tier || 'free').toLowerCase() === 'paid' ? 'paid' : 'free';
    var rawType = String(row.certificate_type || '').trim().toLowerCase();
    var effectiveType = rawType || (tier === 'paid' ? 'completion' : 'participation');

    var headings = {
      participation: 'Certificate of Participation',
      completion: 'Certificate of Completion',
      excellence: 'Certificate of Excellence',
      appreciation: 'Certificate of Appreciation',
      internship: 'Certificate of Internship',
      award: 'Certificate of Award',
      course: 'Certificate of Completion',
      workshop: tier === 'paid' ? 'Certificate of Completion' : 'Certificate of Participation',
      seminar: 'Certificate of Participation',
    };

    var phrases = {
      participation: 'for actively participating in',
      completion: 'for successfully completing the specialized professional program in',
      excellence: 'in recognition of outstanding performance and excellence in',
      appreciation: 'in sincere appreciation for valuable contribution to',
      internship: 'for successfully completing the research internship program in',
      award: 'in recognition of distinguished achievement in',
      course: 'for successfully completing the specialized professional program in',
      workshop: tier === 'paid'
        ? 'for successfully completing the specialized professional workshop in'
        : 'for actively participating in',
      seminar: 'for actively participating in',
    };

    return {
      tier: tier,
      type: effectiveType,
      heading: headings[effectiveType] || 'Certificate of Completion',
      phrase: phrases[effectiveType] || phrases.completion,
    };
  }

  /* ---------- Fill the certificate sheet from a metadata row ---------- */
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
    var preset = resolveTemplateCopy(row);

    var frameSlot = q('[data-cert-frame]');
    if (frameSlot && !frameSlot.firstChild) {
      var frameImg = document.createElement('img');
      frameImg.src = global.ZSA_FRAME_DATA_URI || '/certificate-frame-gold.png';
      frameImg.alt = '';
      frameImg.setAttribute('aria-hidden', 'true');
      frameImg.decoding = 'async';
      frameSlot.appendChild(frameImg);
    }

    var isFree = preset.tier === 'free';
    var formattedDate = formatDate(row.issue_date) || '—';

    text("[data-cert='heading']", preset.heading);
    text("[data-cert='phrase']", preset.phrase);
    text("[data-cert='recipient']", row.student_name || '—');
    text("[data-cert='course']", row.course_title || '—');
    text("[data-cert='date']", formattedDate);
    text("[data-cert='free-date-value']", formattedDate);
    text("[data-cert='id']", code || '—');

    // Free tier: hide top-right ID/date and QR code; show Issue Date at bottom-right.
    var headMeta = q('.cert-head__meta');
    if (headMeta) headMeta.hidden = isFree;
    var qrWrap = q("[data-cert='qr-wrap']");
    if (qrWrap) qrWrap.hidden = isFree;
    var freeDateWrap = q("[data-cert='free-date']");
    if (freeDateWrap) freeDateWrap.hidden = !isFree;

    // Optional short program description (hidden when empty).
    var descEl = q("[data-cert='description']");
    var descText = String(
      row.course_description || row.program_description || row.description || '',
    ).trim();
    if (descEl) {
      descEl.textContent = descText;
      descEl.hidden = !descText;
    }

    // Optional official circular SVG ZSA seal.
    var sealEl = q("[data-cert='seal']");
    if (sealEl) {
      var showSeal = row.show_seal === true;
      if (showSeal) {
        if (!sealEl.firstChild) sealEl.innerHTML = buildSealSvg();
        sealEl.hidden = false;
      } else {
        sealEl.hidden = true;
      }
    }

    // Optional IN COLLABORATION WITH partner logos (0, 1, 2, 3+; hidden when empty).
    var collabWrap = q("[data-cert='collab']");
    var collabLogosEl = q("[data-cert='collab-logos']");
    var partnerLogos = Array.isArray(row.collaboration_logos)
      ? row.collaboration_logos
      : Array.isArray(row.partner_logos)
        ? row.partner_logos
        : Array.isArray(row.collaborators)
          ? row.collaborators
          : [];
    partnerLogos = partnerLogos.filter(function (item) {
      return (
        item &&
        (typeof item === 'string' || item.logo_url || item.src || item.url)
      );
    });
    if (collabWrap && collabLogosEl) {
      collabLogosEl.innerHTML = '';
      if (partnerLogos.length) {
        partnerLogos.slice(0, 3).forEach(function (partner) {
          var src =
            typeof partner === 'string'
              ? partner
              : partner.url || partner.logo_url || partner.src;
          var alt =
            typeof partner === 'object' && partner.name
              ? partner.name
              : 'Partner logo';
          var rowItem = document.createElement('span');
          rowItem.className = 'cert-collab__item';
          var img = document.createElement('img');
          img.className = 'cert-collab__logo';
          img.src = src;
          img.alt = alt;
          img.loading = 'eager';
          rowItem.appendChild(img);
          if (typeof partner === 'object' && partner.name) {
            var labelEl = document.createElement('span');
            labelEl.className = 'cert-collab__name';
            labelEl.textContent = partner.name;
            rowItem.appendChild(labelEl);
          }
          collabLogosEl.appendChild(rowItem);
        });
        collabWrap.hidden = false;
      } else {
        collabWrap.hidden = true;
      }
    }

    // Dynamic 1–3 Authorized Signatures under AUTHORIZED SIGNATURES.
    var rawSigners = Array.isArray(row.signatories) ? row.signatories : [];
    var signers = rawSigners
      .map(function (s, idx) {
        var rName = String((s && s.name) || '').trim();
        var rTitle = String((s && (s.title || s.role)) || '').trim();
        if (!rName && !rTitle) return null;
        var roleFirst =
          /^(founder|course instructor|director|instructor|lead)\b/i.test(
            rName,
          );
        var role = roleFirst ? rName : rTitle;
        var name = roleFirst ? rTitle : rName;
        var svgKey = idx === 0 ? 'founder' : idx === 1 ? 'instructor' : 'extra';
        var sigRef = s && (s.signature_svg_or_url || s.signature_url || '');
        var sigText = String((s && s.signature_text) || '').trim();
        var affiliation = String((s && (s.affiliation || s.organization)) || '').trim();
        return {
          role:
            role || (idx === 0 ? 'Founder & Director' : 'Course Instructor'),
          name: name || 'Zun Synthesis Academy',
          affiliation: affiliation,
          sigRef: String(sigRef || '').trim(),
          sigText: sigText,
          svgKey: svgKey,
        };
      })
      .filter(Boolean);

    var sigsWrap = q('.cert-sigs-wrap');
    var sigsGrid = q("[data-cert='signatures']");
    if (sigsGrid) {
      sigsGrid.innerHTML = '';
      if (!signers.length) {
        signers = [
          {
            role: 'Founder & Director',
            name: 'Zun Synthesis Academy',
            affiliation: '',
            sigRef: '',
            sigText: '',
            svgKey: 'founder',
          },
        ];
      }
      sigsGrid.setAttribute('data-sig-count', String(signers.length));
      if (signers.length > 3) {
        sigsGrid.style.gridTemplateColumns = 'repeat(' + signers.length + ', minmax(0, 1fr))';
      } else {
        sigsGrid.style.gridTemplateColumns = '';
      }
      if (sigsWrap) {
        sigsWrap.classList.toggle('cert-sigs-wrap--single', signers.length === 1);
      }
      signers.forEach(function (signer) {
        var block = document.createElement('div');
        block.className = 'cert-sign';

        if (signer.sigRef && signer.sigRef.indexOf('<svg') === 0) {
          var customWrap = document.createElement('span');
          customWrap.setAttribute('aria-hidden', 'true');
          customWrap.innerHTML = signer.sigRef;
          block.appendChild(customWrap);
        } else if (signer.sigRef) {
          var sigImg = document.createElement('img');
          sigImg.className = 'cert-sign__svg';
          sigImg.src = signer.sigRef;
          sigImg.alt = signer.name + ' signature';
          sigImg.style.objectFit = 'contain';
          block.appendChild(sigImg);
        } else if (signer.sigText) {
          var cursiveEl = document.createElement('span');
          cursiveEl.className = 'cert-sign__cursive';
          cursiveEl.textContent = signer.sigText;
          block.appendChild(cursiveEl);
        } else {
          var svgWrap = document.createElement('span');
          svgWrap.setAttribute('aria-hidden', 'true');
          svgWrap.innerHTML = SIGNATURES[signer.svgKey] || SIGNATURES.founder;
          block.appendChild(svgWrap);
        }

        var line = document.createElement('span');
        line.className = 'cert-sign__line';
        var nameEl = document.createElement('span');
        nameEl.className = 'cert-sign__name';
        nameEl.textContent = signer.name;
        var roleEl = document.createElement('span');
        roleEl.className = 'cert-sign__role';
        roleEl.textContent = signer.role;
        block.append(line, nameEl, roleEl);
        if (signer.affiliation) {
          var affEl = document.createElement('span');
          affEl.className = 'cert-sign__aff';
          affEl.textContent = signer.affiliation;
          block.appendChild(affEl);
        }
        sigsGrid.appendChild(block);
      });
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
    var certUri = global.ZSA_CERT_LOGO_DATA_URI || '/zsa-cert-logo.png';
    Array.prototype.forEach.call(
      document.querySelectorAll('img[data-logo]'),
      function (img) {
        if (img.classList.contains('cert-head__logo')) {
          img.src = certUri;
        } else if (uri) {
          img.src = uri;
        }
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
