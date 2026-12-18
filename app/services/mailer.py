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
    return _env("CONTACT_RECIPIENT_EMAIL", "mdnafizurrahman8024@gmail.com")


def smtp_configured() -> bool:
    return bool(_env("SMTP_HOST") and _env("SMTP_USERNAME") and _env("SMTP_PASSWORD"))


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
                server.login(_env("SMTP_USERNAME"), _env("SMTP_PASSWORD"))
                server.send_message(mail)
        except (smtplib.SMTPException, OSError) as exc:
            raise RuntimeError(f"Could not send the email right now: {exc}") from exc
        return {"delivered": True, "transport": "smtp"}
    # No SMTP credentials configured — fall back to a local inbox file so the
    # message is never lost in development/local mode.
    if _append_inbox(name, email, message):
        return {"delivered": True, "transport": "inbox"}
    return {"delivered": False, "transport": "none"}
