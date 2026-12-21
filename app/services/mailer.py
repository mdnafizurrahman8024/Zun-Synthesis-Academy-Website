"""Unified outbound email engine for Zun Synthesis Academy (ZSA).

All credentials are read strictly from environment variables (never hardcoded
or logged):

- ``SITE_BASE_URL`` — public origin used in email links (Dashboard, Verify,
  Enroll, Unsubscribe).
- ``CONTACT_RECIPIENT_EMAIL`` — contact form destination (defaults to
  ``zunsynthesisacademy@gmail.com``).
- ``SMTP_HOST`` / ``SMTP_PORT`` — SMTP server (e.g. ``smtp.gmail.com:587``).
- ``SMTP_USERNAME`` (or ``SMTP_USER``) / ``SMTP_PASSWORD`` — SMTP credentials.
  Use a Gmail App Password, never the account password.
- ``SMTP_FROM_EMAIL`` — From header (defaults to ``SMTP_USERNAME``).
- ``SMTP_USE_TLS`` — ``true`` (default) to STARTTLS.
- ``CONTACT_INBOX_FILE`` — local dev fallback for the contact form.
"""

from __future__ import annotations

from datetime import datetime, timezone
from email import policy
from email.message import EmailMessage
from email.utils import formataddr, getaddresses
from html import escape
import json
import logging
import os
from pathlib import Path
import smtplib
from urllib import error as urlerror
from urllib import request as urlrequest

logger = logging.getLogger(__name__)

# Serialize with SMTP policy so every line ends in CRLF (RFC 5322).
_MAIL_POLICY = policy.SMTP

OFFICIAL_EMAIL = "zunsynthesisacademy@gmail.com"


def _env(name: str, default: str = "") -> str:
    import app.settings  # noqa: F401 — loads .env lazily

    return (os.getenv(name) or default).strip()


def contact_recipient() -> str:
    return _env("CONTACT_RECIPIENT_EMAIL", OFFICIAL_EMAIL)


def smtp_username() -> str:
    return _env("SMTP_USERNAME") or _env("SMTP_USER")


def from_address() -> str:
    return _env("EMAIL_FROM") or _env("SMTP_FROM_EMAIL") or smtp_username() or OFFICIAL_EMAIL


def site_base_url(fallback: str = "") -> str:
    raw = _env("SITE_BASE_URL") or fallback or "https://zunsynthesisacademy.com"
    return raw.rstrip("/")


def smtp_configured() -> bool:
    return bool(_env("SMTP_HOST") and smtp_username() and _env("SMTP_PASSWORD"))


def active_email_provider() -> str:
    """Resolve outbound email transport: 'brevo', 'resend', 'smtp', or 'none'."""
    choice = _env("EMAIL_PROVIDER", "auto").lower()
    has_brevo = bool(_env("BREVO_API_KEY"))
    has_resend = bool(_env("RESEND_API_KEY"))
    has_smtp = smtp_configured()

    if choice == "brevo":
        return "brevo" if has_brevo else "none"
    if choice == "resend":
        return "resend" if has_resend else "none"
    if choice == "smtp":
        return "smtp" if has_smtp else "none"
    if has_brevo:
        return "brevo"
    if has_resend:
        return "resend"
    if has_smtp:
        return "smtp"
    return "none"


def email_delivery_configured() -> bool:
    return active_email_provider() != "none"


def is_http_email_provider() -> bool:
    return active_email_provider() in {"brevo", "resend"}


def _extract_email_parts(mail: EmailMessage) -> dict:
    to_addrs = getaddresses(mail.get_all("To", []))
    to_name, to_email = to_addrs[0] if to_addrs else ("", "")
    reply_addrs = getaddresses(mail.get_all("Reply-To", []))
    reply_name, reply_email = reply_addrs[0] if reply_addrs else ("", "")
    plain_part = mail.get_body(preferencelist=("plain",))
    html_part = mail.get_body(preferencelist=("html",))
    headers = {}
    if mail["List-Unsubscribe"]:
        headers["List-Unsubscribe"] = str(mail["List-Unsubscribe"])
    return {
        "subject": str(mail["Subject"] or ""),
        "to_name": to_name,
        "to_email": to_email,
        "reply_name": reply_name,
        "reply_email": reply_email,
        "text": plain_part.get_content() if plain_part else "",
        "html": html_part.get_content() if html_part else "",
        "headers": headers,
    }


def _build_brevo_payload(mail: EmailMessage) -> dict:
    parts = _extract_email_parts(mail)
    to_entry = {"email": parts["to_email"]}
    if parts["to_name"]:
        to_entry["name"] = parts["to_name"]
    payload: dict = {
        "sender": {"name": "Zun Synthesis Academy", "email": from_address()},
        "to": [to_entry],
        "subject": parts["subject"],
    }
    if parts["html"]:
        payload["htmlContent"] = parts["html"]
    if parts["text"]:
        payload["textContent"] = parts["text"]
    if parts["reply_email"]:
        reply_entry = {"email": parts["reply_email"]}
        if parts["reply_name"]:
            reply_entry["name"] = parts["reply_name"]
        payload["replyTo"] = reply_entry
    if parts["headers"]:
        payload["headers"] = parts["headers"]
    return payload


def _build_resend_payload(mail: EmailMessage) -> dict:
    parts = _extract_email_parts(mail)
    payload: dict = {
        "from": formataddr(("Zun Synthesis Academy", from_address())),
        "to": [parts["to_email"]],
        "subject": parts["subject"],
    }
    if parts["html"]:
        payload["html"] = parts["html"]
    if parts["text"]:
        payload["text"] = parts["text"]
    if parts["reply_email"]:
        payload["reply_to"] = parts["reply_email"]
    if parts["headers"]:
        payload["headers"] = parts["headers"]
    return payload


def _send_via_brevo(mail: EmailMessage, timeout: int = 15) -> None:
    api_key = _env("BREVO_API_KEY")
    if not api_key:
        raise RuntimeError("BREVO_API_KEY is not configured.")
    payload = _build_brevo_payload(mail)
    req = urlrequest.Request(
        "https://api.brevo.com/v3/smtp/email",
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "api-key": api_key,
            "Content-Type": "application/json",
            "Accept": "application/json",
        },
        method="POST",
    )
    try:
        with urlrequest.urlopen(req, timeout=timeout):
            return
    except urlerror.HTTPError as exc:
        logger.error("Brevo HTTP email failed with status %s.", exc.code)
        raise RuntimeError(f"Brevo email API returned HTTP {exc.code}.") from exc
    except Exception as exc:
        logger.error("Brevo HTTP email error: %s", type(exc).__name__)
        raise RuntimeError("Could not reach the Brevo email API.") from exc


def _send_via_resend(mail: EmailMessage, timeout: int = 15) -> None:
    api_key = _env("RESEND_API_KEY")
    if not api_key:
        raise RuntimeError("RESEND_API_KEY is not configured.")
    payload = _build_resend_payload(mail)
    req = urlrequest.Request(
        "https://api.resend.com/emails",
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
            "Accept": "application/json",
        },
        method="POST",
    )
    try:
        with urlrequest.urlopen(req, timeout=timeout):
            return
    except urlerror.HTTPError as exc:
        logger.error("Resend HTTP email failed with status %s.", exc.code)
        raise RuntimeError(f"Resend email API returned HTTP {exc.code}.") from exc
    except Exception as exc:
        logger.error("Resend HTTP email error: %s", type(exc).__name__)
        raise RuntimeError("Could not reach the Resend email API.") from exc


def _send_email_message(mail: EmailMessage, timeout: int = 20) -> str:
    provider = active_email_provider()
    if provider == "brevo":
        _send_via_brevo(mail, timeout=min(timeout, 15))
        return "brevo"
    if provider == "resend":
        _send_via_resend(mail, timeout=min(timeout, 15))
        return "resend"
    if provider == "smtp":
        host = _env("SMTP_HOST")
        port = int(_env("SMTP_PORT", "587") or 587)
        use_tls = _env("SMTP_USE_TLS", "true").lower() in {"1", "true", "yes"}
        with smtplib.SMTP(host, port, timeout=timeout) as server:
            if use_tls:
                server.starttls()
            server.login(smtp_username(), _env("SMTP_PASSWORD"))
            server.send_message(mail)
        return "smtp"
    raise RuntimeError(
        "No email provider is configured. Set BREVO_API_KEY, RESEND_API_KEY, or SMTP credentials."
    )


def _format_bdt(amount: float | int | str | None) -> str:
    try:
        num = float(amount or 0)
    except (TypeError, ValueError):
        num = 0.0
    if num.is_integer():
        return f"BDT {int(num):,}"
    return f"BDT {num:,.2f}"


def _render_email_shell(
    *,
    kicker: str = "Zun Synthesis Academy",
    heading: str,
    recipient_name: str,
    badge_text: str = "",
    badge_bg: str = "#e6f4f3",
    badge_color: str = "#0E7470",
    intro_html: str,
    details: list[tuple[str, str]] | None = None,
    extra_html: str = "",
    cta_label: str = "",
    cta_url: str = "",
    note_html: str = "",
    unsubscribe_url: str = "",
) -> str:
    badge_html = (
        f'<span style="display:inline-block;margin:0 0 10px;padding:4px 10px;border-radius:999px;'
        f'background:{badge_bg};color:{badge_color};font-size:11px;font-weight:700;'
        f'letter-spacing:0.6px;text-transform:uppercase;">{escape(badge_text)}</span>'
        if badge_text
        else ""
    )

    details_html = ""
    if details:
        rows = "".join(
            f'<tr>'
            f'<td style="padding:5px 12px 5px 0;font-size:13px;color:#526277;vertical-align:top;white-space:nowrap;"><strong>{escape(k)}:</strong></td>'
            f'<td style="padding:5px 0;font-size:13px;color:#0B2545;vertical-align:top;">{v}</td>'
            f'</tr>'
            for k, v in details
        )
        details_html = (
            '<div style="background:#ffffff;border:1px solid #e6decb;border-radius:10px;padding:12px 16px;margin:0 0 20px;">'
            f'<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="width:100%;border-collapse:collapse;">{rows}</table>'
            '</div>'
        )

    cta_html = (
        f'<p style="margin:0 0 22px;">'
        f'<a href="{escape(cta_url)}" style="display:inline-block;background:#0E7470;color:#ffffff;'
        f'text-decoration:none;font-weight:700;font-size:14px;padding:12px 24px;border-radius:999px;">'
        f'{escape(cta_label)}</a></p>'
        if cta_label and cta_url
        else ""
    )

    note_block = (
        f'<div style="margin:0 0 14px;font-size:12.5px;line-height:1.6;color:#4a5a6e;'
        f'border-top:1px solid #e6decb;padding-top:14px;">{note_html}</div>'
        if note_html
        else '<div style="border-top:1px solid #e6decb;margin-top:14px;padding-top:14px;"></div>'
    )

    unsub_html = (
        f'<p style="margin:8px 0 0;font-size:11.5px;color:#6c7b8d;">'
        f'You received this announcement because you have an account at Zun Synthesis Academy with launch updates enabled. '
        f'<a href="{escape(unsubscribe_url)}" style="color:#0E7470;text-decoration:underline;">Unsubscribe from new program announcements</a>.'
        f'</p>'
        if unsubscribe_url
        else ""
    )

    return (
        '<!doctype html><html><body style="margin:0;padding:24px 12px;background:#f7f5ef;'
        'font-family:Inter,Segoe UI,Arial,sans-serif;color:#0B2545;">'
        '<div style="max-width:600px;margin:0 auto;background:#FCFBF6;border:1px solid #dfd7c4;'
        'border-top:4px solid #C98A1C;border-radius:14px;overflow:hidden;">'
        '<div style="padding:26px 28px 24px;">'
        f'<p style="margin:0 0 6px;font-size:11px;letter-spacing:2px;text-transform:uppercase;color:#0E7470;font-weight:700;">{escape(kicker)}</p>'
        f'{badge_html}'
        f'<h1 style="margin:0 0 14px;font-size:21px;line-height:1.3;color:#0B2545;">{escape(heading)}</h1>'
        f'<p style="margin:0 0 12px;font-size:14px;line-height:1.6;">Hello <strong>{escape(recipient_name)}</strong>,</p>'
        f'<div style="margin:0 0 18px;font-size:14px;line-height:1.65;color:#1d2e44;">{intro_html}</div>'
        f'{details_html}'
        f'{extra_html}'
        f'{cta_html}'
        f'{note_block}'
        '<p style="margin:0;font-size:12px;line-height:1.5;color:#5c6b7c;">'
        'Zun Synthesis Academy &mdash; Academy of Life Sciences, Research &amp; Training<br>'
        f'Questions? Reply or contact us at <a href="mailto:{OFFICIAL_EMAIL}" style="color:#0E7470;text-decoration:none;">{OFFICIAL_EMAIL}</a>.'
        '</p>'
        f'{unsub_html}'
        '</div></div></body></html>'
    )


def log_email_attempt(
    *,
    supabase_url: str,
    anon_key: str,
    auth_token: str,
    email_type: str,
    recipient_email: str,
    recipient_name: str = "",
    subject: str = "",
    related_table: str = "",
    related_id: str = "",
    status: str = "sent",
    error_message: str | None = None,
    triggered_by: str | None = None,
) -> bool:
    """Append a row to public.email_logs via Supabase REST (non-fatal)."""
    if not supabase_url or not anon_key or not auth_token or not recipient_email:
        return False
    payload = {
        "email_type": email_type,
        "recipient_email": recipient_email.strip(),
        "recipient_name": (recipient_name or "").strip() or None,
        "subject": (subject or "").strip()[:300] or None,
        "related_table": (related_table or "").strip() or None,
        "related_id": (related_id or "").strip() or None,
        "status": status if status in {"sent", "failed", "skipped"} else "failed",
        "error_message": (error_message or "")[:500] or None,
        "triggered_by": triggered_by or None,
    }
    headers = {
        "apikey": anon_key,
        "Authorization": f"Bearer {auth_token}",
        "Content-Type": "application/json",
        "Prefer": "return=minimal",
    }
    req = urlrequest.Request(
        f"{supabase_url.rstrip('/')}/rest/v1/email_logs",
        data=json.dumps(payload).encode("utf-8"),
        headers=headers,
        method="POST",
    )
    try:
        with urlrequest.urlopen(req, timeout=10):
            return True
    except Exception:
        return False


def _build_message(name: str, email: str, message: str, ip_hint: str = "", account_status: str = "Guest") -> EmailMessage:
    recipient = contact_recipient()
    sender = _env("SMTP_FROM_EMAIL") or smtp_username() or OFFICIAL_EMAIL
    mail = EmailMessage(policy=_MAIL_POLICY)
    mail["Subject"] = f"[Zun Synthesis Academy] Contact from {name} ({account_status})"
    mail["From"] = formataddr(("Zun Synthesis Academy Website", sender))
    mail["To"] = recipient
    mail["Reply-To"] = formataddr((name, email))
    received = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    plain = (
        "New message from the Zun Synthesis Academy website contact form.\n\n"
        f"Name: {name}\n"
        f"Email: {email}\n"
        f"Account Status: {account_status}\n"
        f"Received: {received}\n"
        + (f"Source: {ip_hint}\n" if ip_hint else "")
        + f"\nMessage:\n{message}\n"
    )
    mail.set_content(plain)
    badge_bg = "#e6f4f3" if account_status == "Verified Account" else "#f1f5f9"
    badge_color = "#0E7470" if account_status == "Verified Account" else "#475569"
    mail.add_alternative(
        "<!doctype html><html><body style=\"font-family:Arial,sans-serif;color:#0B2545\">"
        "<h2 style=\"color:#0E7470;margin-bottom:10px\">New website contact message</h2>"
        f"<p><span style=\"display:inline-block;padding:3px 10px;border-radius:999px;background:{badge_bg};color:{badge_color};font-size:11px;font-weight:700;\">{escape(account_status)}</span></p>"
        f"<p><strong>Name:</strong> {escape(name)}<br>"
        f"<strong>Email:</strong> {escape(email)}<br>"
        f"<strong>Account Status:</strong> {escape(account_status)}<br>"
        f"<strong>Received:</strong> {received}</p>"
        f"<div style=\"white-space:pre-wrap;border-left:4px solid #C98A1C;padding-left:12px\">{escape(message)}</div>"
        "</body></html>",
        subtype="html",
    )
    return mail


def _append_inbox(name: str, email: str, message: str) -> bool:
    default_path = "/tmp/contact_inbox.txt" if (os.getenv("VERCEL") or os.getenv("VERCEL_ENV")) else str(Path.cwd() / "contact_inbox.txt")
    path = _env("CONTACT_INBOX_FILE") or default_path
    try:
        stamp = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
        with open(path, "a", encoding="utf-8") as handle:
            handle.write(f"\n=== {stamp} ===\nFrom: {name} <{email}>\n{message}\n")
        return True
    except OSError:
        return False


def send_contact_email(name: str, email: str, message: str, account_status: str = "Guest") -> dict:
    mail = _build_message(name, email, message, account_status=account_status)
    provider = active_email_provider()
    if provider != "none":
        try:
            transport = _send_email_message(mail, timeout=18)
        except smtplib.SMTPAuthenticationError as exc:
            logger.error("Contact SMTP authentication failed (check SMTP_USERNAME / SMTP_PASSWORD).")
            raise RuntimeError("Email server authentication failed. Please contact zunsynthesisacademy@gmail.com directly.") from exc
        except (smtplib.SMTPException, OSError, RuntimeError) as exc:
            logger.error("Contact email delivery failed via %s: %s", provider, type(exc).__name__)
            raise RuntimeError("Could not send the message right now due to an email server error.") from exc
        return {"delivered": True, "transport": transport}
    if _env("SMTP_HOST") and smtp_username() and not _env("SMTP_PASSWORD"):
        logger.warning("Contact SMTP_PASSWORD is not set and no HTTP email API key is configured.")
        raise RuntimeError("Email sending is not configured yet (set BREVO_API_KEY, RESEND_API_KEY, or SMTP_PASSWORD).")
    if _append_inbox(name, email, message):
        return {"delivered": True, "transport": "inbox"}
    return {"delivered": False, "transport": "none"}


def build_certificate_email(
    *,
    recipient_name: str,
    recipient_email: str,
    course_title: str,
    verify_code: str,
    issue_date: str,
    program_tier: str,
    certificate_type: str,
    verify_url: str,
) -> EmailMessage:
    tier_label = "Paid Program" if str(program_tier).lower() == "paid" else "Free Program"
    type_label = str(certificate_type or "participation").replace("_", " ").title()

    mail = EmailMessage(policy=_MAIL_POLICY)
    mail["Subject"] = f"Your Zun Synthesis Academy Certificate — {course_title} ({verify_code})"
    mail["From"] = formataddr(("Zun Synthesis Academy", from_address()))
    mail["To"] = recipient_email
    mail["Reply-To"] = OFFICIAL_EMAIL

    plain = (
        f"Hello {recipient_name},\n\n"
        f"Congratulations! Your Zun Synthesis Academy certificate for \"{course_title}\" is now ready.\n\n"
        f"Certificate Type: {type_label} ({tier_label})\n"
        f"Credential ID: {verify_code}\n"
        f"Issue Date: {issue_date}\n\n"
        f"View & download your certificate (PDF / PNG):\n{verify_url}\n\n"
        "Account Dashboard Sync:\n"
        "If you already have — or later create and verify — a Zun Synthesis Academy account using "
        "this same email address, this certificate will automatically appear in your Dashboard under "
        "\"My Certificates\".\n\n"
        "Warm regards,\nZun Synthesis Academy\n"
        f"{OFFICIAL_EMAIL}\n"
    )
    mail.set_content(plain)
    html = _render_email_shell(
        heading="Your Certificate Is Ready",
        recipient_name=recipient_name,
        badge_text=f"{type_label} · {tier_label}",
        badge_bg="#fef3c7" if str(program_tier).lower() == "paid" else "#e6f4f3",
        badge_color="#92400e" if str(program_tier).lower() == "paid" else "#0E7470",
        intro_html=f'Congratulations! Your official certificate for <strong>{escape(course_title)}</strong> has been issued and added to our verification registry.',
        details=[
            ("Certificate Type", escape(f"{type_label} ({tier_label})")),
            ("Credential ID", f'<code style="font-family:monospace;color:#0E7470;font-weight:700;">{escape(verify_code)}</code>'),
            ("Issue Date", escape(issue_date)),
        ],
        cta_label="View & Download Certificate (PDF / PNG)",
        cta_url=verify_url,
        note_html=(
            "If you already have &mdash; or later create and verify &mdash; a Zun Synthesis Academy account using this same email address, "
            "this certificate will automatically appear inside your Dashboard under <strong>My Certificates</strong>."
        ),
    )
    mail.add_alternative(html, subtype="html")
    return mail


def send_certificate_email(
    *,
    recipient_name: str,
    recipient_email: str,
    course_title: str,
    verify_code: str,
    issue_date: str,
    program_tier: str,
    certificate_type: str,
    verify_url: str,
) -> dict:
    mail = build_certificate_email(
        recipient_name=recipient_name,
        recipient_email=recipient_email,
        course_title=course_title,
        verify_code=verify_code,
        issue_date=issue_date,
        program_tier=program_tier,
        certificate_type=certificate_type,
        verify_url=verify_url,
    )
    _send_email_message(mail)
    return {"sent": True, "verify_code": verify_code, "subject": str(mail["Subject"])}


def infer_payment_event_type(payment_row: dict) -> str:
    method = str(payment_row.get("payment_method") or "").lower()
    st = str(payment_row.get("status") or "").lower()
    if method == "free" and st == "approved":
        return "free_enrollment_confirmed"
    if method == "waiver":
        return "waiver_approved" if st == "approved" else "waiver_rejected"
    return "payment_approved" if st == "approved" else "payment_rejected"


def build_payment_lifecycle_email(
    *,
    event_type: str,
    payment: dict,
    dashboard_url: str,
    schedule_text: str = "",
    highlights: str = "",
) -> EmailMessage:
    name = str(payment.get("student_name") or "Learner").strip()
    email = str(payment.get("student_email") or "").strip()
    program_title = str(payment.get("program_title") or "ZSA Program").strip()
    method = str(payment.get("payment_method") or "").upper()
    ref_code = str(payment.get("reference_code") or "").strip()
    trx_id = str(payment.get("trx_id") or "").strip()
    amount_bdt = payment.get("amount_bdt")
    program_fee_bdt = payment.get("program_fee_bdt")
    admin_note = str(payment.get("admin_note") or "").strip()
    waiver_kind_raw = str(payment.get("approved_waiver_type") or payment.get("waiver_type") or "full").lower()
    waiver_kind = "Full Waiver" if waiver_kind_raw == "full" else "Partial Waiver"

    details: list[tuple[str, str]] = [("Program", escape(program_title))]
    extra_html = ""
    badge_text = ""
    badge_bg = "#e6f4f3"
    badge_color = "#0E7470"
    cta_label = "Open My Dashboard"
    cta_url = dashboard_url

    if event_type == "free_enrollment_confirmed":
        subject = f"Enrollment Confirmed — {program_title}"
        heading = "Your Free Enrollment Is Confirmed"
        badge_text = "Approved · Free Enrollment"
        intro_plain = f"You are officially enrolled in \"{program_title}\". Your enrollment is now active in your ZSA Dashboard."
        intro_html = f'You are officially enrolled in <strong>{escape(program_title)}</strong>. Your seat is confirmed and synced to your Dashboard under <strong>My Enrollments</strong>.'
        if ref_code:
            details.append(("Reference Code", f'<code style="font-family:monospace;color:#0E7470;font-weight:700;">{escape(ref_code)}</code>'))
        if schedule_text:
            details.append(("Schedule", escape(schedule_text)))
        if highlights:
            extra_html = f'<p style="margin:0 0 16px;font-size:13px;line-height:1.6;color:#334155;"><strong>Program Highlights:</strong><br>{escape(highlights).replace(chr(10), "<br>")}</p>'
        note_html = "Keep an eye on your email and Dashboard for session links, resources, and certificate updates."

    elif event_type == "payment_approved":
        subject = f"Payment Verified & Enrollment Approved — {program_title}"
        heading = "Your Payment Has Been Verified"
        badge_text = "Approved · Paid Program"
        intro_plain = f"Great news! Your payment for \"{program_title}\" has been verified and your enrollment is now approved."
        intro_html = f'Great news! Your payment for <strong>{escape(program_title)}</strong> has been verified and your enrollment is now <strong>approved</strong>.'
        if method:
            details.append(("Payment Method", escape(method)))
        if ref_code:
            details.append(("Reference Code", f'<code style="font-family:monospace;color:#0E7470;font-weight:700;">{escape(ref_code)}</code>'))
        if trx_id:
            details.append(("Transaction ID", f'<code style="font-family:monospace;">{escape(trx_id)}</code>'))
        if amount_bdt is not None:
            details.append(("Amount Verified", escape(_format_bdt(amount_bdt))))
        if admin_note:
            details.append(("Next Steps / Note", escape(admin_note).replace("\n", "<br>")))
        note_html = "You can view your enrollment status and download your certificate once issued from your Dashboard."

    elif event_type == "payment_rejected":
        subject = f"Payment Verification Update — {program_title}"
        heading = "Action Needed on Your Payment"
        badge_text = "Verification Unsuccessful"
        badge_bg = "#fee2e2"
        badge_color = "#b91c1c"
        intro_plain = f"We could not verify your payment submission for \"{program_title}\" at this time."
        intro_html = f'We were unable to verify your payment submission for <strong>{escape(program_title)}</strong> at this time.'
        if method:
            details.append(("Payment Method", escape(method)))
        if ref_code:
            details.append(("Reference Code", f'<code style="font-family:monospace;">{escape(ref_code)}</code>'))
        if trx_id:
            details.append(("Transaction ID", f'<code style="font-family:monospace;">{escape(trx_id)}</code>'))
        if program_fee_bdt is not None:
            details.append(("Program Fee", escape(_format_bdt(program_fee_bdt))))
        if admin_note:
            details.append(("Reason / Note", escape(admin_note).replace("\n", "<br>")))
        cta_label = "Check My Enrollments"
        note_html = (
            f'If this was caused by an incomplete amount, missing transfer charge, or a TrxID typo, '
            f'please resubmit your corrected details from the site or reply to <a href="mailto:{OFFICIAL_EMAIL}" style="color:#0E7470;">{OFFICIAL_EMAIL}</a>.'
        )

    elif event_type == "waiver_approved":
        subject = f"Scholarship Waiver Approved ({waiver_kind}) — {program_title}"
        heading = "Congratulations! Your Fee Waiver Is Approved"
        badge_text = f"Approved · {waiver_kind}"
        badge_bg = "#fef3c7"
        badge_color = "#92400e"
        intro_plain = f"Congratulations! Your scholarship / fee waiver application for \"{program_title}\" has been approved ({waiver_kind})."
        intro_html = f'Congratulations! Your scholarship / fee waiver application for <strong>{escape(program_title)}</strong> has been <strong>approved</strong>.'
        details.append(("Approved Type", escape(waiver_kind)))
        if ref_code:
            details.append(("Reference Code", f'<code style="font-family:monospace;color:#0E7470;font-weight:700;">{escape(ref_code)}</code>'))
        if admin_note:
            details.append(("Joining Instructions", escape(admin_note).replace("\n", "<br>")))
        note_html = "Your scholarship status is now visible inside your Dashboard under <strong>My Enrollments</strong>."

    elif event_type == "waiver_rejected":
        subject = f"Scholarship Waiver Application Update — {program_title}"
        heading = "Update on Your Fee Waiver Application"
        badge_text = "Not Selected for This Cohort"
        badge_bg = "#f1f5f9"
        badge_color = "#475569"
        intro_plain = f"Thank you for applying for a fee waiver for \"{program_title}\". Unfortunately, we could not approve your request for this cohort."
        intro_html = f'Thank you for your interest in <strong>{escape(program_title)}</strong>. After carefully reviewing our available waiver seats, we are unable to approve your fee waiver request for this cohort.'
        if ref_code:
            details.append(("Reference Code", f'<code style="font-family:monospace;">{escape(ref_code)}</code>'))
        if admin_note:
            details.append(("Review Note", escape(admin_note).replace("\n", "<br>")))
        note_html = (
            f'We warmly encourage you to join our free workshops or apply again in future cohorts. '
            f'If you have questions, reply to <a href="mailto:{OFFICIAL_EMAIL}" style="color:#0E7470;">{OFFICIAL_EMAIL}</a>.'
        )

    else:
        raise ValueError(f"Unsupported payment email event_type: {event_type}")

    plain_lines = [
        f"Hello {name},",
        "",
        intro_plain,
        "",
    ]
    for label, html_val in details:
        # Strip minimal inline tags for plain text copy
        clean_val = (
            html_val.replace("<br>", "\n")
            .replace('<code style="font-family:monospace;color:#0E7470;font-weight:700;">', "")
            .replace('<code style="font-family:monospace;">', "")
            .replace("</code>", "")
            .replace("&amp;", "&")
            .replace("&lt;", "<")
            .replace("&gt;", ">")
            .replace("&quot;", '"')
            .replace("&#x27;", "'")
        )
        plain_lines.append(f"{label}: {clean_val}")
    if admin_note and all(k not in ("Next Steps / Note", "Reason / Note", "Joining Instructions", "Review Note") for k, _ in details):
        plain_lines.append(f"Note: {admin_note}")
    plain_lines += [
        "",
        f"{cta_label}: {cta_url}",
        "",
        f"Warm regards,\nZun Synthesis Academy\n{OFFICIAL_EMAIL}",
    ]

    mail = EmailMessage(policy=_MAIL_POLICY)
    mail["Subject"] = subject
    mail["From"] = formataddr(("Zun Synthesis Academy", from_address()))
    mail["To"] = email
    mail["Reply-To"] = OFFICIAL_EMAIL
    mail.set_content("\n".join(plain_lines))
    mail.add_alternative(
        _render_email_shell(
            heading=heading,
            recipient_name=name,
            badge_text=badge_text,
            badge_bg=badge_bg,
            badge_color=badge_color,
            intro_html=intro_html,
            details=details,
            extra_html=extra_html,
            cta_label=cta_label,
            cta_url=cta_url,
            note_html=note_html,
        ),
        subtype="html",
    )
    return mail


def send_payment_lifecycle_email(
    *,
    event_type: str,
    payment: dict,
    dashboard_url: str,
    schedule_text: str = "",
    highlights: str = "",
) -> dict:
    mail = build_payment_lifecycle_email(
        event_type=event_type,
        payment=payment,
        dashboard_url=dashboard_url,
        schedule_text=schedule_text,
        highlights=highlights,
    )
    _send_email_message(mail)
    return {"sent": True, "subject": str(mail["Subject"]), "event_type": event_type}


def build_program_launch_email(
    *,
    recipient_name: str,
    recipient_email: str,
    program: dict,
    explore_url: str,
    dashboard_url: str,
    unsubscribe_url: str = "",
    custom_subject: str = "",
    custom_intro: str = "",
) -> EmailMessage:
    title = str(program.get("title") or "New ZSA Program").strip()
    tier = str(program.get("tier") or "free").lower()
    is_paid = tier == "paid"
    fee_bdt = program.get("fee_bdt") or 0
    schedule = str(program.get("schedule_text") or "").strip()
    desc = str(program.get("description") or "").strip()
    highlights = str(program.get("highlights") or "").strip()

    tier_badge = f"PAID · {_format_bdt(fee_bdt)}" if is_paid else "FREE PROGRAM"
    subject = custom_subject.strip() if custom_subject and custom_subject.strip() else f"New Program Launch: {title} — Zun Synthesis Academy"
    intro_text = (
        custom_intro.strip()
        if custom_intro and custom_intro.strip()
        else f"We are excited to announce our newly opened program: {title}."
    )

    details: list[tuple[str, str]] = [
        ("Program", escape(title)),
        ("Fee", escape(_format_bdt(fee_bdt) if is_paid else "Free (BDT 0)")),
    ]
    if schedule:
        details.append(("Schedule", escape(schedule)))
    if is_paid:
        details.append(("Scholarship Waiver", "Full & Partial fee waiver applications are open"))

    extra_parts = []
    if desc:
        extra_parts.append(f'<p style="margin:0 0 12px;font-size:13.5px;line-height:1.65;color:#1d2e44;">{escape(desc)}</p>')
    if highlights:
        bullet_lines = [line.strip().lstrip("-•* ").strip() for line in highlights.splitlines() if line.strip()]
        if bullet_lines:
            li_html = "".join(f'<li style="margin:4px 0;">{escape(b)}</li>' for b in bullet_lines)
            extra_parts.append(
                '<div style="margin:0 0 16px;font-size:13px;color:#334155;">'
                '<strong style="color:#0B2545;">What you will learn:</strong>'
                f'<ul style="margin:6px 0 0 18px;padding:0;">{li_html}</ul></div>'
            )

    plain_lines = [
        f"Hello {recipient_name},",
        "",
        intro_text,
        "",
        f"Program: {title}",
        f"Tier / Fee: {tier_badge}",
    ]
    if schedule:
        plain_lines.append(f"Schedule: {schedule}")
    if is_paid:
        plain_lines.append("Scholarship / Fee Waiver applications are open for this paid program.")
    if desc:
        plain_lines += ["", desc]
    if highlights:
        plain_lines += ["", "Highlights:", highlights]
    plain_lines += [
        "",
        f"Explore & Enroll: {explore_url}",
        f"Your Dashboard: {dashboard_url}",
        "",
        f"Zun Synthesis Academy\n{OFFICIAL_EMAIL}",
    ]
    if unsubscribe_url:
        plain_lines += ["", f"Unsubscribe from new program announcements: {unsubscribe_url}"]

    mail = EmailMessage(policy=_MAIL_POLICY)
    mail["Subject"] = subject
    mail["From"] = formataddr(("Zun Synthesis Academy", from_address()))
    mail["To"] = recipient_email
    mail["Reply-To"] = OFFICIAL_EMAIL
    if unsubscribe_url:
        mail["List-Unsubscribe"] = f"<{unsubscribe_url}>"
    mail.set_content("\n".join(plain_lines))
    mail.add_alternative(
        _render_email_shell(
            kicker="Zun Synthesis Academy · New Launch",
            heading=title,
            recipient_name=recipient_name,
            badge_text=tier_badge,
            badge_bg="#fef3c7" if is_paid else "#e6f4f3",
            badge_color="#92400e" if is_paid else "#0E7470",
            intro_html=escape(intro_text).replace("\n", "<br>"),
            details=details,
            extra_html="".join(extra_parts),
            cta_label="Explore & Enroll",
            cta_url=explore_url,
            note_html=(
                f'Sign in to your <a href="{escape(dashboard_url)}" style="color:#0E7470;font-weight:600;">ZSA Dashboard</a> '
                'anytime to track your enrollments, waiver status, and issued certificates.'
            ),
            unsubscribe_url=unsubscribe_url,
        ),
        subtype="html",
    )
    return mail


def send_program_launch_email(
    *,
    recipient_name: str,
    recipient_email: str,
    program: dict,
    explore_url: str,
    dashboard_url: str,
    unsubscribe_url: str = "",
    custom_subject: str = "",
    custom_intro: str = "",
) -> dict:
    mail = build_program_launch_email(
        recipient_name=recipient_name,
        recipient_email=recipient_email,
        program=program,
        explore_url=explore_url,
        dashboard_url=dashboard_url,
        unsubscribe_url=unsubscribe_url,
        custom_subject=custom_subject,
        custom_intro=custom_intro,
    )
    _send_email_message(mail)
    return {"sent": True, "subject": str(mail["Subject"])}
