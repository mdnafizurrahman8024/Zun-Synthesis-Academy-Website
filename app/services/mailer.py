"""Outbound email for the academy contact form.

Sends visitor messages to the owner's private address configured through
environment variables. The owner's address is never exposed to the browser:
the frontend only talks to ``POST /api/contact``.

Environment variables (all optional except SMTP credentials in production):

- ``CONTACT_RECIPIENT_EMAIL`` — where contact messages are delivered
  (defaults to the owner's address).
- ``SMTP_HOST`` / ``SMTP_PORT`` — SMTP server (e.g. ``smtp.gmail.com:587``).
- ``SMTP_USERNAME`` / ``SMTP_PASSWORD`` — SMTP login. For Gmail use an App
  Password (not the account password).
- ``SMTP_FROM_EMAIL`` — From header (defaults to ``SMTP_USERNAME``).
- ``SMTP_USE_TLS`` — ``true`` (default) to STARTTLS on the connection.
- ``CONTACT_INBOX_FILE`` — optional file path where messages are also appended
  when SMTP is not configured (development / local mode).
"""

from __future__ import annotations

from datetime import datetime, timezone
from email import policy
from email.message import EmailMessage
from email.utils import formataddr
from html import escape
import os
from pathlib import Path
import smtplib


# Serialize with SMTP policy so every line ends in CRLF (RFC 5322). Without
# this, Python's default policy emits bare LF line endings and Gmail/Outlook
# can flag or reject the message (the red "malformed" warning).
_MAIL_POLICY = policy.SMTP


def _env(name: str, default: str = "") -> str:
    # Importing ``app.settings`` loads the project-root .env file as a side
    # effect. Do it here (lazily, inside ``_env``) so the mailer sees SMTP
    # credentials even when it is imported/run before anything else touched
    # the settings module.
    import app.settings  # noqa: F401

    return (os.getenv(name) or default).strip()


def contact_recipient() -> str:
    return _env("CONTACT_RECIPIENT_EMAIL", "zunsynthesisacademy@gmail.com")


def smtp_username() -> str:
    return _env("SMTP_USERNAME") or _env("SMTP_USER")


def smtp_configured() -> bool:
    return bool(_env("SMTP_HOST") and smtp_username() and _env("SMTP_PASSWORD"))


def _build_message(name: str, email: str, message: str, ip_hint: str = "") -> EmailMessage:
    recipient = contact_recipient()
    sender = _env("SMTP_FROM_EMAIL") or _env("SMTP_USERNAME") or recipient
    mail = EmailMessage(policy=_MAIL_POLICY)
    mail["Subject"] = f"[Zun Synthesis Academy] Contact message from {name}"
    mail["From"] = formataddr(("Zun Synthesis Academy Website", sender))
    mail["To"] = recipient
    mail["Reply-To"] = formataddr((name, email))
    received = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    plain = (
        "New message from the Zun Synthesis Academy website contact form.\n\n"
        f"Name: {name}\n"
        f"Email: {email}\n"
        f"Received: {received}\n"
        + (f"Source: {ip_hint}\n" if ip_hint else "")
        + f"\nMessage:\n{message}\n"
    )
    mail.set_content(plain)
    mail.add_alternative(
        "<!doctype html><html><body style=\"font-family:Arial,sans-serif;color:#0B2545\">"
        "<h2 style=\"color:#0E7470\">New website contact message</h2>"
        f"<p><strong>Name:</strong> {escape(name)}<br>"
        f"<strong>Email:</strong> {escape(email)}<br>"
        f"<strong>Received:</strong> {received}</p>"
        f"<div style=\"white-space:pre-wrap;border-left:4px solid #C98A1C;padding-left:12px\">{escape(message)}</div>"
        "</body></html>",
        subtype="html",
    )
    return mail


def _append_inbox(name: str, email: str, message: str) -> bool:
    """Development fallback: store the message in a local inbox file."""
    path = _env("CONTACT_INBOX_FILE")
    if not path:
        path = str(Path.cwd() / "contact_inbox.txt")
    try:
        stamp = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
        with open(path, "a", encoding="utf-8") as handle:
            handle.write(f"\n=== {stamp} ===\nFrom: {name} <{email}>\n{message}\n")
        return True
    except OSError:
        return False


def send_contact_email(name: str, email: str, message: str) -> dict:
    """Deliver a contact message to the owner's inbox.

    Returns ``{"delivered": bool, "transport": "smtp" | "inbox" | "none"}``.
    Raises ``RuntimeError`` only when SMTP is configured but the send fails.
    """
    mail = _build_message(name, email, message)
    if smtp_configured():
        host = _env("SMTP_HOST")
        port = int(_env("SMTP_PORT", "587") or 587)
        use_tls = _env("SMTP_USE_TLS", "true").lower() in {"1", "true", "yes"}
        try:
            with smtplib.SMTP(host, port, timeout=20) as server:
                if use_tls:
                    server.starttls()
                server.login(smtp_username(), _env("SMTP_PASSWORD"))
                server.send_message(mail)
        except (smtplib.SMTPException, OSError) as exc:
            raise RuntimeError(f"Could not send the email right now: {exc}") from exc
        return {"delivered": True, "transport": "smtp"}
    # No SMTP credentials configured — fall back to a local inbox file so the
    # message is never lost in development/local mode.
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
    sender = _env("SMTP_FROM_EMAIL") or smtp_username() or "zunsynthesisacademy@gmail.com"
    tier_label = "Paid Program" if str(program_tier).lower() == "paid" else "Free Program"
    type_label = str(certificate_type or "participation").replace("_", " ").title()

    mail = EmailMessage(policy=_MAIL_POLICY)
    mail["Subject"] = f"Your Zun Synthesis Academy Certificate — {course_title} ({verify_code})"
    mail["From"] = formataddr(("Zun Synthesis Academy", sender))
    mail["To"] = recipient_email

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
        "Warm regards,\n"
        "Zun Synthesis Academy\n"
        "Academy of Life Sciences, Research & Training\n"
    )
    mail.set_content(plain)

    html = (
        "<!doctype html><html><body style=\"margin:0;padding:24px;background:#f7f5ef;font-family:Inter,Arial,sans-serif;color:#0B2545;\">"
        "<div style=\"max-width:600px;margin:0 auto;background:#FCFBF6;border:1px solid #dfd7c4;border-top:4px solid #C98A1C;border-radius:14px;padding:28px 32px;\">"
        "<p style=\"margin:0 0 4px;font-size:11px;letter-spacing:2px;text-transform:uppercase;color:#0E7470;font-weight:700;\">Zun Synthesis Academy</p>"
        "<h1 style=\"margin:0 0 14px;font-size:22px;color:#0B2545;\">Your Certificate Is Ready</h1>"
        f"<p style=\"margin:0 0 14px;font-size:14px;line-height:1.6;\">Hello <strong>{escape(recipient_name)}</strong>,</p>"
        f"<p style=\"margin:0 0 18px;font-size:14px;line-height:1.6;\">Congratulations! Your official certificate for <strong>{escape(course_title)}</strong> has been issued and added to our verification registry.</p>"
        "<div style=\"background:#ffffff;border:1px solid #e6decb;border-radius:10px;padding:14px 16px;margin:0 0 20px;font-size:13px;line-height:1.7;\">"
        f"<div><strong>Certificate Type:</strong> {escape(type_label)} ({escape(tier_label)})</div>"
        f"<div><strong>Credential ID:</strong> <code style=\"font-family:monospace;color:#0E7470;font-weight:700;\">{escape(verify_code)}</code></div>"
        f"<div><strong>Issue Date:</strong> {escape(issue_date)}</div>"
        "</div>"
        f"<p style=\"margin:0 0 22px;\"><a href=\"{escape(verify_url)}\" style=\"display:inline-block;background:#0E7470;color:#ffffff;text-decoration:none;font-weight:700;font-size:14px;padding:12px 22px;border-radius:999px;\">View &amp; Download Certificate (PDF / PNG)</a></p>"
        "<p style=\"margin:0 0 10px;font-size:12.5px;line-height:1.6;color:#4a5a6e;border-top:1px solid #e6decb;padding-top:14px;\">"
        "If you already have — or later create and verify — a Zun Synthesis Academy account using this same email address, "
        "this certificate will automatically appear inside your Dashboard under <strong>My Certificates</strong>."
        "</p>"
        "<p style=\"margin:14px 0 0;font-size:12px;color:#5c6b7c;\">Zun Synthesis Academy — Academy of Life Sciences, Research &amp; Training</p>"
        "</div></body></html>"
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
    """Send an issued certificate email via configured SMTP (never logs secrets)."""
    if not smtp_configured():
        raise RuntimeError("SMTP is not configured on the server.")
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
    host = _env("SMTP_HOST")
    port = int(_env("SMTP_PORT", "587") or 587)
    use_tls = _env("SMTP_USE_TLS", "true").lower() in {"1", "true", "yes"}
    with smtplib.SMTP(host, port, timeout=25) as server:
        if use_tls:
            server.starttls()
        server.login(smtp_username(), _env("SMTP_PASSWORD"))
        server.send_message(mail)
    return {"sent": True, "verify_code": verify_code}
