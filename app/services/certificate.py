"""Certificate rendering service for Zun Synthesis Academy.

The certificate is built as a single self-contained SVG master template
(1600 x 1131 viewBox, i.e. landscape A4 proportions) and can be returned as
SVG directly or rasterised to PNG / PDF.

Rasterisation strategy
----------------------
1. Prefer headless Chrome / Edge (available on most desktops, renders the SVG
   with the system fonts and honours CSS ``mix-blend-mode`` for the seal).
2. Fall back to CairoSVG when the native Cairo library is present.

Both rasterisers receive a fully self-contained SVG document: every image
reference (academy logo, partner logos, signatures, seal) is inlined as a
base64 data URI before rendering.
"""

from __future__ import annotations

import base64
from datetime import datetime
import mimetypes
from io import BytesIO
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
from html import escape, unescape

from PIL import Image

from app.settings import settings

NAVY, TEAL, GOLD = "#0B2545", "#0E7470", "#C98A1C"
PAPER = "#FCFBF6"
INK = "#1F2733"
GREY = "#5A6675"

WIDTH, HEIGHT = 1600, 1131

CATEGORY_LABELS = {
    "course": "COURSE",
    "training": "TRAINING",
    "seminar": "SEMINAR",
    "workshop": "WORKSHOP",
    "internship": "INTERNSHIP",
}

CATEGORY_BENGALI = {
    "course": "কোর্স",
    "training": "প্রশিক্ষণ",
    "seminar": "সেমিনার",
    "workshop": "কর্মশালা",
    "internship": "ইন্টার্নশিপ",
}

# Title / intro / body copy per program category. The central block adapts
# its wording to the program category rather than hardcoding "course".
CATEGORY_COPY = {
    "course": {
        "title": "CERTIFICATE OF COMPLETION",
        "presented": "This is proudly presented to",
        "line": "for successfully completing the course in",
        "fallback": "A comprehensive learning journey through the Academy of Life Sciences, Research & Training.",
    },
    "training": {
        "title": "CERTIFICATE OF TRAINING",
        "presented": "This is proudly presented to",
        "line": "for successfully completing the professional training in",
        "fallback": "Hands-on professional training completed with the Academy of Life Sciences, Research & Training.",
    },
    "seminar": {
        "title": "CERTIFICATE OF PARTICIPATION",
        "presented": "This is proudly presented to",
        "line": "for active participation in the seminar on",
        "fallback": "Presented in recognition of active participation in this Academy seminar.",
    },
    "workshop": {
        "title": "CERTIFICATE OF PARTICIPATION",
        "presented": "This is proudly presented to",
        "line": "for active participation in the workshop on",
        "fallback": "Presented in recognition of hands-on participation in this Academy workshop.",
    },
    "internship": {
        "title": "CERTIFICATE OF INTERNSHIP",
        "presented": "This is proudly presented to",
        "line": "for successfully completing the internship in",
        "fallback": "Completed a supervised internship programme with the Academy of Life Sciences, Research & Training.",
    },
}


# ---------------------------------------------------------------------------
# Small utilities
# ---------------------------------------------------------------------------

def _e(value) -> str:
    return escape(str(value or ""))


def plain_text(value: str | None) -> str:
    """Strip HTML tags/entities to plain text (for certificate descriptions)."""
    text = re.sub(r"<(script|style)[^>]*>.*?</\1>", " ", str(value or ""), flags=re.I | re.S)
    text = re.sub(r"<[^>]+>", " ", text)
    text = unescape(text)
    return re.sub(r"\s+", " ", text).strip()


def _clamp_text(text: str, limit: int) -> str:
    if len(text) <= limit:
        return text
    return text[: max(0, limit - 1)].rsplit(" ", 1)[0].rstrip(",;:.") + "…"


def _fit_font_size(text: str, max_width: float, max_size: float, min_size: float, avg_char: float = 0.56) -> float:
    """Estimate a font size so ``text`` fits ``max_width`` pixels."""
    if not text:
        return max_size
    size = max_width / (len(text) * avg_char)
    return max(min_size, min(max_size, size))


def _format_date(value: datetime | None) -> str:
    if value is None:
        return ""
    return value.strftime("%d %B %Y").upper()


def _wrap_text(text: str, max_chars: int, max_lines: int) -> list[str]:
    """Greedy word-wrap into at most ``max_lines`` lines, ellipsising overflow."""
    text = re.sub(r"\s+", " ", str(text or "")).strip()
    if not text:
        return []
    words = text.split(" ")
    lines: list[str] = []
    current = ""
    index = 0
    while index < len(words):
        word = words[index]
        candidate = f"{current} {word}".strip()
        if len(candidate) > max_chars and current:
            lines.append(current)
            current = word
        else:
            current = candidate
        if len(lines) == max_lines:
            # Still words left: mark the final line as truncated.
            lines[-1] = _clamp_text(lines[-1] + "…", max_chars) if not lines[-1].endswith("…") else lines[-1]
            return lines[:max_lines]
        index += 1
    if current:
        lines.append(current)
    return lines[:max_lines]


def _asset_available(url: str) -> bool:
    """True when an image URL can actually be drawn (local file, data URI or http)."""
    url = str(url or "").strip()
    if not url:
        return False
    if url.startswith(("data:", "http://", "https://")):
        return True
    return _resolve_asset(url) is not None


# ---------------------------------------------------------------------------
# Image resolution & inlining
# ---------------------------------------------------------------------------

def _resolve_asset(url: str) -> Path | None:
    """Map a stored asset URL to a file inside the project, if it is local."""
    if not url:
        return None
    url = str(url).strip()
    if url.startswith("data:"):
        return None
    if url.startswith("/uploads/"):
        candidate = settings.media_dir / Path(url.removeprefix("/uploads/")).name
    elif url.startswith("uploads/") or url.startswith(str(settings.media_dir)):
        candidate = Path(url)
    elif url.startswith("/"):
        candidate = settings.static_dir / Path(url).name
    else:
        return None
    try:
        if candidate.is_file():
            return candidate
    except OSError:
        return None
    return None


def _is_safe_remote(url: str) -> bool:
    return url.startswith(("https://", "http://"))


def _data_uri_from_bytes(raw: bytes, mime: str) -> str:
    if mime == "image/webp":
        converted = BytesIO()
        Image.open(BytesIO(raw)).convert("RGBA").save(converted, format="PNG")
        raw, mime = converted.getvalue(), "image/png"
    return f"data:{mime};base64,{base64.b64encode(raw).decode('ascii')}"


def _inline_asset(url: str) -> str:
    """Return a renderer-safe href for an asset URL.

    Local files are inlined as data URIs. Remote https URLs are left intact
    (Chrome can load them; CairoSVG simply skips them). Anything else is
    dropped so a certificate never references a broken local path.
    """
    url = str(url or "").strip()
    if not url:
        return ""
    if url.startswith("data:"):
        return url
    target = _resolve_asset(url)
    if target is not None:
        try:
            mime = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
            return _data_uri_from_bytes(target.read_bytes(), mime)
        except Exception:  # unreadable/corrupt upload - omit rather than fail
            return ""
    if _is_safe_remote(url):
        return url
    return ""


def _inline_svg_assets(svg: str) -> str:
    """Replace href="..." attributes with data URIs (used for rasterisation)."""
    def replace(match: re.Match) -> str:
        href = match.group(1)
        inlined = _inline_asset(href)
        return f'href="{inlined}"' if inlined else 'href=""'

    return re.sub(r'href="([^"]+)"', replace, svg)


# ---------------------------------------------------------------------------
# SVG building blocks
# ---------------------------------------------------------------------------

def _bordered_frame() -> str:
    """The four-sided DNA double-helix ribbon border.

    Uses the artwork extracted from the reference master template
    (``app/static/certificate-frame.png``): chamfered ribbon corners, DNA
    double-helix segments woven into all four sides, and diamond centre
    accents. The interior is transparent so dynamic content shows through.
    """
    return f'<image href="/certificate-frame.png" x="0" y="0" width="{WIDTH}" height="{HEIGHT}" preserveAspectRatio="none"/>'


def _qr_svg(url: str, x: float, y: float, size: float, dark: str = "#111111") -> str:
    """Return a compact SVG QR code for ``url`` positioned at (x, y)."""
    import qrcode
    import qrcode.image.svg

    qr = qrcode.QRCode(box_size=10, border=2, error_correction=qrcode.constants.ERROR_CORRECT_M)
    qr.add_data(url)
    qr.make(fit=True)
    data = qr.make_image(image_factory=qrcode.image.svg.SvgPathImage).to_string(encoding="unicode")
    # Extract the inner path markup and let it scale to the requested size.
    view = re.search(r'viewBox="([^"]+)"', data)
    view_box = view.group(1).strip() if view else "0 0 41 41"
    body = re.sub(r"^.*?<svg[^>]*>", "", data, flags=re.S)
    body = re.sub(r"</svg>\s*$", "", body, flags=re.S)
    body = re.sub(r'fill="#[0-9a-fA-F]{3,6}"', f'fill="{dark}"', body)
    body = re.sub(r'stroke="#[0-9a-fA-F]{3,6}"', "", body)
    inner = re.search(r"<path\b.*?(?:/>|</path>)", body, flags=re.S)
    path = inner.group(0) if inner else ""
    if not path:
        return ""
    # Normalise any hard-coded width/height attributes inside the path.
    path = re.sub(r'\s(?:width|height)="[^"]*"', "", path)
    return (
        f'<svg x="{x:.1f}" y="{y:.1f}" width="{size:.1f}" height="{size:.1f}" viewBox="{view_box}" '
        f'preserveAspectRatio="xMidYMid meet" shape-rendering="crispEdges">{path}</svg>'
    )


# ---------------------------------------------------------------------------
# Main certificate SVG
# ---------------------------------------------------------------------------

def certificate_svg(certificate, student, course, branding=None, base_url="") -> str:
    """Build the full master-template certificate as an SVG string."""
    branding = branding or {}
    revoked = bool(getattr(certificate, "revoked", False))
    verified = bool(certificate.verified) and not revoked
    category = (certificate.category or "course").lower()
    if category not in CATEGORY_COPY:
        category = "course"
    copy = CATEGORY_COPY[category]

    credential = certificate.verification_code or ""
    issued = _format_date(certificate.issued_at)
    if not issued:
        issued = datetime.now().strftime("%d %B %Y").upper()
    verify_url = f"{base_url.rstrip('/')}/verify/{credential}" if base_url else f"/verify/{credential}"

    # ---- background ------------------------------------------------------
    parts: list[str] = [
        f'<rect width="{WIDTH}" height="{HEIGHT}" fill="{PAPER}"/>',
        # Subtle paper vignette.
        f'<rect x="0" y="0" width="{WIDTH}" height="{HEIGHT}" fill="url(#paper)"/>',
        "<defs>",
        f'<radialGradient id="paper" cx="50%" cy="46%" r="72%"><stop offset="62%" stop-color="{PAPER}" stop-opacity="0"/>'
        f'<stop offset="100%" stop-color="#EFEADB" stop-opacity=".55"/></radialGradient>',
        "</defs>",
    ]

    # ---- border ----------------------------------------------------------
    parts.append(_bordered_frame())

    # ---- top-left: collaboration logos ----------------------------------
    partners = [item for item in (branding.get("partner_logos") or []) if isinstance(item, dict) and item.get("url")][:3]
    if partners:
        parts.append(
            f'<text x="150" y="122" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="700" '
            f'letter-spacing=".6" fill="{NAVY}">IN COLLABORATION WITH</text>'
        )
        slot_w, slot_h = 128, 48
        gap = 14
        total_w = len(partners) * slot_w + (len(partners) - 1) * gap
        start_x = max(122, 150 + (420 - total_w) / 2 - 20)
        for index, item in enumerate(partners):
            href = _e(item.get("url"))
            x = start_x + index * (slot_w + gap)
            parts.append(
                f'<image href="{href}" x="{x:.1f}" y="134" width="{slot_w}" height="{slot_h}" '
                f'preserveAspectRatio="xMidYMid meet"/>'
            )

    # ---- top-centre: academy logo + wordmark ----------------------------
    # /zsa-mark.png carries the ZSA emblem, the "ZUN SYNTHESIS ACADEMY"
    # wordmark and the tagline, so no extra text is drawn beneath it.
    parts.append(
        '<image href="/zsa-mark.png" x="690" y="40" width="220" height="189" preserveAspectRatio="xMidYMid meet">'
        '<title>ZUN SYNTHESIS ACADEMY — Academy of Life Sciences, Research &amp; Training</title></image>'
    )

    # ---- top-right: credential id + issue date (paid only for the ID) ----
    if verified:
        id_size = 15 if len(credential) <= 26 else 12
        parts.append(
            f'<g text-anchor="end" font-family="Arial,Helvetica,sans-serif" font-size="{id_size}" fill="{INK}">'
            f'<text x="1478" y="104">CREDENTIAL ID: {_e(credential)}</text>'
            f'<text x="1478" y="132">ISSUE DATE: {_e(issued)}</text></g>'
        )
    else:
        parts.append(
            f'<g text-anchor="end" font-family="Arial,Helvetica,sans-serif" font-size="15" fill="{INK}">'
            f'<text x="1478" y="118">ISSUE DATE: {_e(issued)}</text></g>'
        )

    # ---- centre block ----------------------------------------------------
    title_font = _fit_font_size(copy["title"], 960, 54, 34, avg_char=0.68)
    parts.append(
        f'<text x="800" y="330" text-anchor="middle" font-family="Georgia,\'Times New Roman\',serif" '
        f'font-size="{title_font:.0f}" font-weight="700" letter-spacing=".8" fill="{NAVY}">{_e(copy["title"])}</text>'
    )
    parts.append(f'<path d="M420 352H1180" stroke="{GOLD}" stroke-width="2"/>')
    parts.append(f'<path d="M540 361H1060" stroke="{GOLD}" stroke-width="1" opacity=".7"/>')
    parts.append(
        f'<text x="800" y="408" text-anchor="middle" font-family="Arial,Helvetica,sans-serif" font-size="21" '
        f'font-style="italic" fill="{INK}">{_e(copy["presented"])}</text>'
    )

    recipient = str(student.full_name or "").strip()
    name_size = _fit_font_size(recipient, 1080, 64, 30, avg_char=0.52)
    parts.append(
        f'<text x="800" y="494" text-anchor="middle" font-family="Georgia,\'Times New Roman\',serif" '
        f'font-size="{name_size:.0f}" font-style="italic" font-weight="600" fill="{NAVY}">{_e(recipient)}</text>'
    )
    parts.append(
        f'<text x="800" y="545" text-anchor="middle" font-family="Arial,Helvetica,sans-serif" font-size="19" '
        f'fill="{INK}">{_e(copy["line"])}</text>'
    )

    program_title = re.sub(r"\s+", " ", str(course.title or "")).strip()
    # Program titles that fit on one line get a single centred line; longer
    # titles wrap onto two lines at a readable size and push the description
    # down, keeping the whole centre block above the signature heading (y=846).
    program_max_chars = 62
    if len(program_title) <= program_max_chars:
        program_lines = [program_title] if program_title else []
    else:
        program_lines = _wrap_text(program_title, program_max_chars, 2)
    if len(program_lines) <= 1:
        program_size = _fit_font_size(program_title, 1000, 38, 22, avg_char=0.56)
    else:
        longest = max(len(line) for line in program_lines)
        program_size = _fit_font_size("x" * longest, 1000, 30, 20, avg_char=0.56)
    program_y = 603
    for line_index, line in enumerate(program_lines):
        parts.append(
            f'<text x="800" y="{program_y + line_index * int(program_size + 8)}" text-anchor="middle" '
            f'font-family="Georgia,\'Times New Roman\',serif" font-size="{program_size:.0f}" font-weight="700" '
            f'fill="#111827">{_e(line)}</text>'
        )
    program_bottom = program_y + (len(program_lines) - 1) * int(program_size + 8) if program_lines else program_y - 40

    description = plain_text(certificate.description) or (copy["fallback"] if verified else "")
    description_lines = _wrap_text(description, 92, 2)
    description_y = max(652, program_bottom + 40)
    for line_index, line in enumerate(description_lines):
        parts.append(
            f'<text x="800" y="{description_y + line_index * 30}" text-anchor="middle" '
            f'font-family="Arial,Helvetica,sans-serif" font-size="18" fill="#374151">{_e(line)}</text>'
        )

    # ---- bottom: signatures, seal, verification block --------------------
    signers = [s for s in (certificate.signatories or []) if isinstance(s, dict) and (s.get("name") or s.get("signature_url") or s.get("signature_text"))][:3]
    if signers:
        parts.append(
            f'<text x="150" y="846" font-family="Arial,Helvetica,sans-serif" font-size="17" font-weight="600" '
            f'letter-spacing=".8" fill="{INK}">AUTHORIZED SIGNATURES</text>'
        )
        # Left-to-right slots, leaving the right-hand block clear for QR/date.
        slot_left = 150
        slot_right = 1150
        slot_w = (slot_right - slot_left) / max(len(signers), 1)
        for index, signer in enumerate(signers):
            cx = slot_left + slot_w * index + slot_w / 2
            sig_url = str(signer.get("signature_url") or "").strip()
            # Only draw a signature image when it resolves to a real asset;
            # otherwise fall back to the cursive text / signer name so a broken
            # upload never leaves an empty slot on the certificate.
            if sig_url and _asset_available(sig_url):
                img_w = min(260, slot_w - 40)
                img_h = 62
                parts.append(
                    f'<image href="{_e(sig_url)}" x="{cx - img_w / 2:.1f}" y="862" width="{img_w}" height="{img_h}" '
                    f'preserveAspectRatio="xMidYMid meet"/>'
                )
            else:
                cursive = signer.get("signature_text") or signer.get("name") or ""
                text_size = _fit_font_size(cursive, slot_w - 60, 36, 18, avg_char=0.5)
                parts.append(
                    f'<text x="{cx:.1f}" y="912" text-anchor="middle" font-family="\'Segoe Script\',\'Brush Script MT\',cursive" '
                    f'font-size="{text_size:.0f}" font-style="italic" fill="{NAVY}">{_e(cursive)}</text>'
                )
            parts.append(
                f'<line x1="{cx - min(140, slot_w / 2 - 20):.1f}" y1="942" x2="{cx + min(140, slot_w / 2 - 20):.1f}" y2="942" '
                f'stroke="#9AA1A9" stroke-width="1.2"/>'
            )
            signer_name = str(signer.get("name") or "")
            name_size = _fit_font_size(signer_name, slot_w - 24, 17, 12, avg_char=0.56)
            parts.append(
                f'<text x="{cx:.1f}" y="968" text-anchor="middle" font-family="Arial,Helvetica,sans-serif" font-size="{name_size:.0f}" '
                f'font-weight="700" fill="{NAVY}">{_e(signer_name)}</text>'
            )
            signer_title = str(signer.get("title") or "")
            if signer_title:
                title_size = _fit_font_size(signer_title, slot_w - 24, 14, 11, avg_char=0.56)
                parts.append(
                    f'<text x="{cx:.1f}" y="990" text-anchor="middle" font-family="Arial,Helvetica,sans-serif" '
                    f'font-size="{title_size:.0f}" fill="{GREY}">{_e(signer_title)}</text>'
                )

    # Official seal overlay (multiply blend). Sits between the signature columns
    # (which end at x=1150) and the QR / date block (which starts at x=1200), so
    # the two never overlap.
    seal_url = str(certificate.seal_url or branding.get("seal_url") or "").strip()
    if seal_url and _asset_available(seal_url):
        seal_size = 110 if verified else 130
        seal_x = 1152 if verified else 1150
        parts.append(
            f'<image href="{_e(seal_url)}" x="{seal_x}" y="856" width="{seal_size}" height="{seal_size}" opacity=".9" '
            f'style="mix-blend-mode:multiply" preserveAspectRatio="xMidYMid meet"/>'
        )

    # Right-hand block: paid/verified gets QR; free gets only the date.
    if verified:
        parts.append(
            f'<text x="1340" y="846" text-anchor="middle" font-family="Arial,Helvetica,sans-serif" font-size="16" '
            f'font-weight="600" letter-spacing=".8" fill="{INK}">SCAN TO VERIFY</text>'
        )
        parts.append(_qr_svg(verify_url, 1280, 860, 120))
        parts.append(
            f'<text x="1340" y="1000" text-anchor="middle" font-family="Arial,Helvetica,sans-serif" font-size="11" '
            f'letter-spacing=".6" fill="{GREY}">VERIFY ONLINE</text>'
        )
    else:
        parts.append(
            f'<g text-anchor="middle" font-family="Arial,Helvetica,sans-serif">'
            f'<text x="1340" y="906" font-size="15" letter-spacing=".8" fill="{GREY}">ISSUE DATE</text>'
            f'<text x="1340" y="936" font-size="18" font-weight="700" fill="{NAVY}">{_e(issued)}</text></g>'
        )

    # Revoked certificates carry a visible diagonal watermark so they can never
    # be mistaken for a valid credential.
    if revoked:
        parts.append(
            f'<g opacity=".32" transform="rotate(-28 800 585)" text-anchor="middle">'
            f'<text x="800" y="575" font-family="Arial,Helvetica,sans-serif" font-size="150" font-weight="800" '
            f'letter-spacing="14" fill="#B42318">REVOKED</text></g>'
        )

    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{WIDTH}" height="{HEIGHT}" '
        f'viewBox="0 0 {WIDTH} {HEIGHT}">{"".join(parts)}</svg>'
    )


# ---------------------------------------------------------------------------
# Rasterisation
# ---------------------------------------------------------------------------

def _find_chromium() -> str | None:
    """Locate a headless-capable Chromium browser, if installed."""
    env_override = (settings.chromium_path or "").strip()
    candidates: list[str] = []
    if env_override:
        candidates.append(env_override)
    for name in ("chrome", "google-chrome", "chromium", "chromium-browser", "microsoft-edge", "msedge"):
        found = shutil.which(name)
        if found:
            candidates.append(found)
    if os.name == "nt":
        for base in (os.environ.get("PROGRAMFILES", r"C:\Program Files"),
                     os.environ.get("PROGRAMFILES(X86)", r"C:\Program Files (x86)"),
                     os.environ.get("LOCALAPPDATA", "")):
            if not base:
                continue
            candidates.extend([
                str(Path(base) / "Google/Chrome/Application/chrome.exe"),
                str(Path(base) / "Chromium/Application/chrome.exe"),
                str(Path(base) / "Microsoft/Edge/Application/msedge.exe"),
            ])
    else:
        candidates.extend([
            "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
            "/Applications/Chromium.app/Contents/MacOS/Chromium",
            "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
            "/usr/bin/google-chrome",
            "/usr/bin/chromium",
            "/usr/bin/chromium-browser",
        ])
    for candidate in candidates:
        if candidate and Path(candidate).is_file():
            return candidate
    return None


def _render_with_chromium(svg: str, output_format: str) -> bytes | None:
    """Rasterise an SVG document with headless Chromium. Returns None on failure."""
    chrome = _find_chromium()
    if not chrome:
        return None
    with tempfile.TemporaryDirectory(prefix="zsa-cert-") as tmp:
        tmp_dir = Path(tmp)
        html = tmp_dir / "certificate.html"
        html.write_text(
            "<!doctype html><html><head><meta charset='utf-8'>"
            "<style>@page{size:1600px 1131px;margin:0}html,body{margin:0;padding:0;background:#FCFBF6;}"
            "svg{display:block}</style></head><body>" + svg + "</body></html>",
            encoding="utf-8",
        )
        base_args = [
            chrome,
            "--headless=new",
            "--disable-gpu",
            "--no-sandbox",
            "--hide-scrollbars",
            "--disable-extensions",
            "--disable-background-networking",
            "--allow-file-access-from-files",
            "--user-data-dir=" + str(tmp_dir / "profile"),
            "--window-size=1600,1131",
        ]
        if output_format == "png":
            output = tmp_dir / "certificate.png"
            args = base_args + ["--force-device-scale-factor=1.5", f"--screenshot={output}", html.as_uri()]
            try:
                subprocess.run(args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=60, check=False)
            except (OSError, subprocess.SubprocessError):
                return None
            if output.is_file() and output.stat().st_size > 0:
                return output.read_bytes()
            return None
        output = tmp_dir / "certificate.pdf"
        args = base_args + ["--no-pdf-header-footer", f"--print-to-pdf={output}", html.as_uri()]
        try:
            subprocess.run(args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=60, check=False)
        except (OSError, subprocess.SubprocessError):
            return None
        if output.is_file() and output.stat().st_size > 0:
            return output.read_bytes()
        return None


def _render_with_cairosvg(svg: str, output_format: str) -> bytes | None:
    try:
        import cairosvg
    except Exception:
        return None
    try:
        options = {"bytestring": svg.encode("utf-8")}
        if output_format == "pdf":
            return cairosvg.svg2pdf(**options)
        return cairosvg.svg2png(**options, output_width=2400)
    except Exception:
        return None


def render_certificate(certificate, student, course, branding=None, base_url="", output_format="svg") -> bytes:
    """Render a certificate in SVG, PNG or PDF format."""
    output_format = (output_format or "svg").lower()
    svg = certificate_svg(certificate, student, course, branding, base_url)
    if output_format == "svg":
        return svg.encode("utf-8")
    if output_format not in {"png", "pdf"}:
        raise ValueError("Unsupported certificate format")
    inlined = _inline_svg_assets(svg)
    # Prefer Chromium (system fonts, mix-blend-mode); fall back to CairoSVG.
    rendered = _render_with_chromium(inlined, output_format)
    if rendered:
        return rendered
    rendered = _render_with_cairosvg(inlined, output_format)
    if rendered:
        return rendered
    if output_format == "pdf":
        # Last resort: the SVG itself renders in any browser's print dialog.
        return inlined.encode("utf-8")
    raise RuntimeError(
        "PNG rendering is unavailable on this machine: install Google Chrome, Chromium or Microsoft Edge, "
        "or set CHROMIUM_PATH to a browser executable."
    )
