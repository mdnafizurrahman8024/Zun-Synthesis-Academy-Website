# Builds demo-certificates/demo-certificate.html as a single self-contained file
# (CSS, certificate.js, inline logo and the QR micro-library are embedded) so it
# opens directly from disk via file://.
#
# Usage (from repo root):  powershell -NoProfile -ExecutionPolicy Bypass -File demo-certificates/build-demo.ps1

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$outPath = Join-Path $PSScriptRoot 'demo-certificate.html'

# Read inputs as UTF-8 so em-dashes and symbols are never mangled by PowerShell 5.1.
$utf8 = New-Object System.Text.UTF8Encoding($false)
$css = [System.IO.File]::ReadAllText((Join-Path $root 'app\static\css\certificate.css'), $utf8)
$certJs = [System.IO.File]::ReadAllText((Join-Path $root 'app\static\js\certificate.js'), $utf8)
$logoJs = [System.IO.File]::ReadAllText((Join-Path $root 'app\static\js\zsa-logo-data.js'), $utf8)
$frameBytes = [System.IO.File]::ReadAllBytes((Join-Path $root 'app\static\certificate-frame-gold.png'))
$frameJs = 'window.ZSA_FRAME_DATA_URI = "data:image/png;base64,' + [Convert]::ToBase64String($frameBytes) + '";'
$certLogoBytes = [System.IO.File]::ReadAllBytes((Join-Path $root 'app\static\zsa-cert-logo.png'))
$certLogoJs = 'window.ZSA_CERT_LOGO_DATA_URI = "data:image/png;base64,' + [Convert]::ToBase64String($certLogoBytes) + '";'

# Reflect the local build timestamp so the demo is clearly a demo.
$built = (Get-Date).ToUniversalTime().ToString('yyyy-MM-dd HH:mm') + ' UTC'

$html = @'
<!doctype html>
<html lang="en">

<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light dark">
  <meta name="robots" content="noindex">
  <title>Demo Certificate &mdash; ZSA-2026-NGS001 | Zun Synthesis Academy</title>
  <!-- Built __BUILT__ by demo-certificates/build-demo.ps1 — do not edit the generated copy by hand. -->
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link
    href="https://fonts.googleapis.com/css2?family=Cinzel:wght@600;700&family=Cormorant+Garamond:ital,wght@0,600;0,700;1,600;1,700&family=Inter:wght@400;500;600;700&display=swap"
    rel="stylesheet">
  <style>
/* ---- app/static/css/certificate.css ---- */
__CSS__
  </style>
  <script>
__LOGO_JS__
__CERT_LOGO_JS__
__FRAME_JS__
  </script>
</head>

<body class="cert-page">
  <div class="cert-shell">
    <header class="cert-top">
      <a class="cert-brand" href="../index.html">
        <img class="cert-brand__mark" src="__LOGO_FALLBACK__" alt="Zun Synthesis Academy logo" data-logo>
        <span class="cert-brand__text">
          <span class="cert-brand__name">Zun Synthesis Academy</span>
          <span class="cert-brand__sub">Demo certificate</span>
        </span>
      </a>
      <nav class="cert-tools" aria-label="Display controls">
        <span class="cert-status cert-status--warn" style="margin:0">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"
            stroke-linejoin="round" aria-hidden="true">
            <path d="M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />
          </svg>
          Demo / sample only
        </span>
        <button id="themeToggle" class="cert-btn" type="button" aria-label="Change theme" title="Theme"></button>
      </nav>
    </header>

    <section class="vc-state">
      <div class="cert-tools" style="justify-content:center;margin-bottom:14px" role="group" aria-label="Demo certificate preset">
        <button type="button" class="cert-btn cert-btn--primary" data-preset="default">Default (ZSA-2026-NGS001)</button>
        <button type="button" class="cert-btn" data-preset="free">Free / Participation (2 Signs)</button>
        <button type="button" class="cert-btn" data-preset="paid">Paid / Completion (3 Signs)</button>
      </div>
      <div class="cert-stage">
        <div class="cert-fit">
        <div id="certSheet" class="cert-sheet" role="img"
          aria-label="Demo Certificate of Completion for Md Nafizur Rahman">
          <div class="cert-sheet__shadow"></div>
          <div class="cert-paper">
            <div class="cert-frame-layer" data-cert-frame aria-hidden="true"></div>

            <div class="cert-body">
              <!-- 3-column Header -->
              <div class="cert-head">
                <div class="cert-collab" data-cert="collab" hidden>
                  <span class="cert-collab__label">In Collaboration With</span>
                  <div class="cert-collab__logos" data-cert="collab-logos"></div>
                </div>

                <div class="cert-head__center">
                  <img class="cert-head__logo" src="__LOGO_FALLBACK__" alt="Zun Synthesis Academy" data-logo>
                  <script>document.currentScript.previousElementSibling.src = window.ZSA_CERT_LOGO_DATA_URI || document.currentScript.previousElementSibling.src;</script>
                  <span class="cert-head__name">Zun Synthesis Academy</span>
                  <span class="cert-head__tagline">Academy of Life Sciences, Research &amp; Training</span>
                </div>

                <div class="cert-head__meta">
                  <span class="cert-head__meta-item">Credential ID:<span class="cert-head__meta-value" data-cert="id">ZSA-2026-NGS001</span></span>
                  <span class="cert-head__meta-item">Issue Date:<span class="cert-head__meta-value cert-head__meta-value--sans" data-cert="date">18 December 2026</span></span>
                </div>
              </div>

              <!-- Main body -->
              <div class="cert-main">
                <h1 class="cert-title" data-cert="heading">Certificate of Completion</h1>
                <div class="cert-title__rule" aria-hidden="true"></div>

                <p class="cert-presented">This is proudly presented to</p>
                <p class="cert-recipient" data-cert="recipient">Md Nafizur Rahman</p>

                <p class="cert-completed" data-cert="phrase">for successfully completing the specialized professional program in</p>
                <p class="cert-course" data-cert="course">Next Generation Sequencing</p>
                <p class="cert-desc" data-cert="description" hidden></p>
              </div>

              <!-- Footer: Direct Signatures (1-3) + optional Seal + QR (right) -->
              <div class="cert-foot">
                <div class="cert-sigs-wrap">
                  <div class="cert-sigs-grid" data-cert="signatures"></div>
                </div>

                <div class="cert-seal" data-cert="seal" hidden></div>

                <div class="cert-qr" data-cert="qr-wrap">
                  <span class="cert-qr__label">Scan to Verify</span>
                  <span class="cert-qr__frame">
                    <canvas class="cert-qr__canvas" data-cert="qr" width="232" height="232"
                      aria-label="QR code pointing to verify.html?id=ZSA-2026-NGS001"></canvas>
                  </span>
                </div>

                <div class="cert-free-date" data-cert="free-date" hidden>
                  <span class="cert-free-date__value" data-cert="free-date-value">18 December 2026</span>
                  <span class="cert-free-date__line"></span>
                  <span class="cert-free-date__label">Issue Date</span>
                  <span class="cert-free-date__sub">Zun Synthesis Academy</span>
                </div>
              </div>
            </div>
          </div>
        </div>
        </div>

        <div class="cert-actions cert-tools" style="justify-content:center">
          <button id="btnPdf" class="cert-btn cert-btn--primary" type="button">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"
              stroke-linejoin="round" aria-hidden="true">
              <path d="M12 3v12M7 10l5 5 5-5M5 21h14" />
            </svg>
            Download PDF
          </button>
          <button id="btnPng" class="cert-btn cert-btn--gold" type="button">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"
              stroke-linejoin="round" aria-hidden="true">
              <rect x="3" y="3" width="18" height="18" rx="3" />
              <circle cx="8.5" cy="8.5" r="1.5" />
              <path d="m21 15-5-5L5 21" />
            </svg>
            Download PNG
          </button>
          <button id="btnPrint" class="cert-btn" type="button">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"
              stroke-linejoin="round" aria-hidden="true">
              <path d="M6 9V2h12v7M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
              <rect x="6" y="14" width="12" height="8" />
            </svg>
            Print
          </button>
        </div>
        <span class="vc-source">Standalone demo file &mdash; no server required</span>
      </div>

      <p class="vc-note">
        Local demo certificate for design review. The recipient, signatures and QR target are sample data; the QR
        encodes <code>verify.html?id=ZSA-2026-NGS001</code> relative to this file, so it resolves next to this demo
        page. Open the live online page at <a href="../app/static/verify.html?id=ZSA-2026-NGS001">/verify.html</a>
        to test it against Supabase.
      </p>
    </section>
  </div>

  <script>
__CERT_JS__
  </script>
  <script>
    (function () {
      "use strict";

      var PRESETS = {
        default: {
          verify_code: "ZSA-2026-NGS001",
          student_name: "Md Nafizur Rahman",
          course_title: "Next Generation Sequencing",
          course_description: "An intensive specialized training program covering sequence QC, alignment, variant calling, and reproducible life science research synthesis.",
          issue_date: "2026-12-18",
          program_tier: "paid",
          certificate_type: "completion",
          show_seal: false,
          collaboration_logos: [],
          signatories: [
            { name: "Md. Nafizur Rahman", title: "Founder & Director" },
            { name: "ZSA Instructor", title: "Course Instructor" }
          ],
          status: "valid"
        },
        free: {
          verify_code: "ZSA-2026-FR001",
          student_name: "Md Nafizur Rahman",
          course_title: "Introductory Research Methodology Webinar",
          course_description: "",
          issue_date: "2026-12-18",
          program_tier: "free",
          certificate_type: "participation",
          show_seal: false,
          collaboration_logos: [],
          signatories: [
            { name: "Md. Nafizur Rahman", title: "Founder & Director" },
            { name: "Session Lead", title: "Zun Synthesis Academy" }
          ],
          status: "valid"
        },
        paid: {
          verify_code: "ZSA-2026-PD001",
          student_name: "Md Nafizur Rahman",
          course_title: "Applied Bioinformatics & NGS Pipeline Analysis",
          course_description: "Hands-on training covering sequence QC, alignment, variant calling, and reproducible reporting.",
          issue_date: "2026-12-18",
          program_tier: "paid",
          certificate_type: "completion",
          show_seal: false,
          collaboration_logos: [],
          signatories: [
            { name: "Md. Nafizur Rahman", title: "Founder & Director" },
            { name: "ZSA Faculty", title: "Lead Instructor" },
            { name: "Program Convener", title: "Zun Synthesis Academy" }
          ],
          status: "valid"
        }
      };

      var DEMO = PRESETS.default;

      window.ZSA_CERT.initTheme(document.getElementById("themeToggle"));
      window.ZSA_CERT.applyInlineLogo();

      var verifyBase = (function () {
        try {
          return new URL("verify.html", window.location.href).href;
        } catch (_) {
          return "verify.html";
        }
      })();

      function applyPreset(key) {
        DEMO = PRESETS[key] || PRESETS.default;
        document.querySelectorAll("[data-preset]").forEach(function (btn) {
          btn.classList.toggle("cert-btn--primary", btn.dataset.preset === key);
        });
        window.ZSA_CERT.renderSheet(document, DEMO, { verifyBaseUrl: verifyBase });
      }

      document.querySelectorAll("[data-preset]").forEach(function (btn) {
        btn.addEventListener("click", function () { applyPreset(btn.dataset.preset); });
      });

      applyPreset("default");
      window.ZSA_CERT.observeFit(document.getElementById("certSheet"));

      var sheet = document.getElementById("certSheet");
      var btnPdf = document.getElementById("btnPdf");
      var btnPng = document.getElementById("btnPng");
      var btnPrint = document.getElementById("btnPrint");

      function exportAs(kind, button) {
        var original = button.innerHTML;
        button.disabled = true;
        button.textContent = kind === "pdf" ? "Preparing PDF…" : "Preparing PNG…";
        var fn = kind === "pdf" ? window.ZSA_CERT.exportPDF : window.ZSA_CERT.exportPNG;
        fn(sheet, DEMO)
          .then(function (filename) { window.ZSA_CERT.toast("Downloaded " + filename); })
          .catch(function (err) {
            console.error("[ZSA demo export]", err);
            window.ZSA_CERT.toast("Export failed: " + (err.message || "please try again"));
          })
          .finally(function () {
            button.disabled = false;
            button.innerHTML = original;
          });
      }

      btnPdf.addEventListener("click", function () { exportAs("pdf", btnPdf); });
      btnPng.addEventListener("click", function () { exportAs("png", btnPng); });
      btnPrint.addEventListener("click", function () { window.print(); });
    })();
  </script>
</body>

</html>
'@

# Use an inline transparent placeholder so opening the demo from file:// or a
# static server never requests a broken relative logo URL. applyInlineLogo()
# immediately swaps both marked images to the embedded academy logo above.
$logoUri = 'data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs='
$html = $html.Replace('__BUILT__', $built).Replace('__CSS__', $css).Replace('__LOGO_JS__', $logoJs).Replace('__CERT_LOGO_JS__', $certLogoJs).Replace('__FRAME_JS__', $frameJs).Replace('__CERT_JS__', $certJs).Replace('__LOGO_FALLBACK__', $logoUri)

[System.IO.File]::WriteAllText($outPath, $html, (New-Object System.Text.UTF8Encoding($false)))
Write-Output "Built $outPath ($($html.Length) chars)"
