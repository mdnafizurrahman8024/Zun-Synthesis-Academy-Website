"""New program launch broadcast and public unsubscribe routes.

Endpoints:
  * POST /api/programs/announce-launch
      Admin Supabase Bearer JWT required. Resolves audience ('all_accounts',
      'past_enrolled', or 'admin_test'), deduplicates via public.email_logs,
      throttles sends gently for Gmail SMTP safety, and logs every attempt.
  * GET /api/email/unsubscribe?token=<unsubscribe_token>
      Public token-based unsubscribe endpoint returning a branded HTML page.

Scale upgrade note:
  When the registered learner base approaches Gmail's daily sending cap
  (~450-500/day), swap the synchronous loop below with a background queue
  (e.g., Celery / ARQ / Supabase Edge cron) backed by a transactional email
  API such as Resend, Postmark, or Amazon SES while keeping the exact same
  public.email_logs deduplication key.
"""

from __future__ import annotations

from datetime import datetime, timezone
from html import escape
import os
import time
from typing import Literal, Optional
from urllib import parse as urlparse

from fastapi import APIRouter, Header, HTTPException, Query, Request, status
from fastapi.responses import HTMLResponse
from pydantic import BaseModel, Field

from app.routes.bulk_certificates import _require_supabase_admin_with_user, _supabase_json
from app.services.mailer import (
    OFFICIAL_EMAIL,
    active_email_provider,
    build_program_launch_email,
    email_delivery_configured,
    is_http_email_provider,
    log_email_attempt,
    send_program_launch_email,
    site_base_url,
)
from app.settings import settings

router = APIRouter(tags=["announcements"])


def _env(name: str, default: str = "") -> str:
    import app.settings  # noqa: F401
    return (os.getenv(name) or default).strip()


class AnnounceLaunchPayload(BaseModel):
    program_id: str = Field(min_length=1, max_length=120)
    audience: Literal["all_accounts", "past_enrolled", "admin_test"] = "all_accounts"
    dry_run: bool = False
    custom_subject: Optional[str] = Field(default=None, max_length=200)
    custom_intro: Optional[str] = Field(default=None, max_length=1200)
    chunk_size: int = Field(default=12, ge=1, le=25)
    max_batch: Optional[int] = Field(default=None, ge=1, le=500)
    delay_seconds: float = Field(default=0.4, ge=0.0, le=3.0)


def _fetch_program(supabase_url: str, anon_key: str, token: str, program_id: str) -> Optional[dict]:
    headers = {
        "apikey": anon_key,
        "Authorization": f"Bearer {token}",
        "Content-Type": "application/json",
    }
    q = urlparse.quote(program_id.strip(), safe="")
    rows = _supabase_json(
        f"{supabase_url}/rest/v1/programs?or=(id.eq.{q},slug.eq.{q})&select=*&limit=1",
        headers=headers,
    )
    if isinstance(rows, list) and rows:
        return rows[0]
    return None


def _fetch_already_sent_emails(supabase_url: str, anon_key: str, token: str, program_key: str) -> set[str]:
    headers = {
        "apikey": anon_key,
        "Authorization": f"Bearer {token}",
        "Content-Type": "application/json",
    }
    q = urlparse.quote(program_key, safe="")
    try:
        rows = _supabase_json(
            f"{supabase_url}/rest/v1/email_logs?email_type=eq.program_launch&status=eq.sent&related_id=eq.{q}&select=recipient_email",
            headers=headers,
        )
        if isinstance(rows, list):
            return {str(r.get("recipient_email") or "").strip().lower() for r in rows if r.get("recipient_email")}
    except Exception:
        pass
    return set()


def _fetch_audience(supabase_url: str, anon_key: str, token: str, audience: str) -> list[dict]:
    headers = {
        "apikey": anon_key,
        "Authorization": f"Bearer {token}",
        "Content-Type": "application/json",
    }
    rows = _supabase_json(
        f"{supabase_url}/rest/v1/rpc/get_launch_email_recipients",
        method="POST",
        headers=headers,
        body={"p_audience": audience},
    )
    if not isinstance(rows, list):
        return []
    seen = set()
    cleaned = []
    for row in rows:
        email = str(row.get("email") or "").strip()
        lower = email.lower()
        if not email or "@" not in email or lower in seen:
            continue
        seen.add(lower)
        cleaned.append({
            "email": email,
            "full_name": str(row.get("full_name") or email.split("@")[0]).strip(),
            "unsubscribe_token": str(row.get("unsubscribe_token") or "").strip(),
        })
    return cleaned


def _mark_program_notified(supabase_url: str, anon_key: str, token: str, program_uuid: str) -> None:
    headers = {
        "apikey": anon_key,
        "Authorization": f"Bearer {token}",
        "Content-Type": "application/json",
        "Prefer": "return=minimal",
    }
    q = urlparse.quote(program_uuid, safe="")
    try:
        _supabase_json(
            f"{supabase_url}/rest/v1/programs?id=eq.{q}",
            method="PATCH",
            headers=headers,
            body={
                "launch_notified": True,
                "launch_notified_at": datetime.now(timezone.utc).isoformat(),
            },
        )
    except Exception:
        pass


@router.post("/api/programs/announce-launch")
def announce_program_launch(
    body: AnnounceLaunchPayload,
    request: Request,
    authorization: Optional[str] = Header(default=None),
) -> dict:
    token, supabase_url, anon_key, admin_user = _require_supabase_admin_with_user(authorization)
    admin_id = str(admin_user.get("id") or "") or None
    admin_email = str(admin_user.get("email") or "").strip()
    admin_name = str(((admin_user.get("user_metadata") or {}).get("full_name")) or "ZSA Admin").strip()

    program = _fetch_program(supabase_url, anon_key, token, body.program_id)
    if not program:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Program not found.")

    program_key = str(program.get("id") or body.program_id)
    base_url = site_base_url(str(request.base_url).rstrip("/"))
    cta_raw = str(program.get("cta_url") or "").strip()
    explore_url = cta_raw if cta_raw.startswith(("https://", "http://")) else f"{base_url}/#programs"
    dashboard_url = f"{base_url}/#programs"

    custom_subject = (body.custom_subject or "").strip()
    custom_intro = (body.custom_intro or "").strip()

    # Build preview subject once so dry_run returns the rendered subject.
    preview_mail = build_program_launch_email(
        recipient_name=admin_name,
        recipient_email=admin_email or OFFICIAL_EMAIL,
        program=program,
        explore_url=explore_url,
        dashboard_url=dashboard_url,
        unsubscribe_url=f"{base_url}/api/email/unsubscribe?token=preview",
        custom_subject=custom_subject,
        custom_intro=custom_intro,
    )
    rendered_subject = str(preview_mail["Subject"])

    if body.audience == "admin_test":
        if not admin_email or "@" not in admin_email:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Admin account has no valid email address.")
        recipients = [{"email": admin_email, "full_name": admin_name, "unsubscribe_token": ""}]
        already_sent_skipped = 0
        eligible_total = 1
        pending = recipients
    else:
        all_eligible = _fetch_audience(supabase_url, anon_key, token, body.audience)
        sent_set = _fetch_already_sent_emails(supabase_url, anon_key, token, program_key)
        eligible_total = len(all_eligible)
        pending = [r for r in all_eligible if r["email"].lower() not in sent_set]
        already_sent_skipped = eligible_total - len(pending)

    effective_cap = body.chunk_size
    if body.max_batch is not None and not settings.is_serverless:
        effective_cap = min(body.max_batch, 25 if is_http_email_provider() else body.max_batch)
    batch = pending[:effective_cap]
    remaining = max(0, len(pending) - len(batch))
    warning = ""
    if not is_http_email_provider() and len(pending) > 400:
        warning = (
            f"{len(pending)} recipients remain eligible, which is near/above Gmail's typical daily limit (~450–500 emails/day). "
            f"Sending in safe batches of {effective_cap}."
        )

    if body.dry_run:
        return {
            "dry_run": True,
            "provider": active_email_provider(),
            "program_id": program_key,
            "program_title": program.get("title"),
            "audience": body.audience,
            "subject": rendered_subject,
            "eligible_total": eligible_total,
            "already_sent_skipped": already_sent_skipped,
            "attempted": len(batch),
            "sent": 0,
            "failed": 0,
            "remaining": remaining,
            "warning": warning,
            "failures": [],
        }

    if not email_delivery_configured():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Email provider is not configured. Set BREVO_API_KEY, RESEND_API_KEY, or SMTP credentials.",
        )

    log_type = "test_launch" if body.audience == "admin_test" else "program_launch"
    use_http = is_http_email_provider()
    sent_count = 0
    failed_count = 0
    failures: list[dict] = []

    for idx, rec in enumerate(batch):
        if idx > 0 and not use_http and body.delay_seconds > 0:
            time.sleep(body.delay_seconds)

        unsub_url = (
            f"{base_url}/api/email/unsubscribe?token={urlparse.quote(rec['unsubscribe_token'], safe='')}"
            if rec.get("unsubscribe_token")
            else ""
        )
        try:
            send_program_launch_email(
                recipient_name=rec["full_name"],
                recipient_email=rec["email"],
                program=program,
                explore_url=explore_url,
                dashboard_url=dashboard_url,
                unsubscribe_url=unsub_url,
                custom_subject=custom_subject,
                custom_intro=custom_intro,
            )
            log_email_attempt(
                supabase_url=supabase_url,
                anon_key=anon_key,
                auth_token=token,
                email_type=log_type,
                recipient_email=rec["email"],
                recipient_name=rec["full_name"],
                subject=rendered_subject,
                related_table="programs",
                related_id=program_key,
                status="sent",
                triggered_by=admin_id,
            )
            sent_count += 1
        except Exception as exc:
            err_msg = str(exc)[:300]
            log_email_attempt(
                supabase_url=supabase_url,
                anon_key=anon_key,
                auth_token=token,
                email_type=log_type,
                recipient_email=rec["email"],
                recipient_name=rec["full_name"],
                subject=rendered_subject,
                related_table="programs",
                related_id=program_key,
                status="failed",
                error_message=err_msg,
                triggered_by=admin_id,
            )
            failed_count += 1
            failures.append({"email": rec["email"], "error": err_msg})

    if body.audience == "all_accounts" and sent_count > 0:
        _mark_program_notified(supabase_url, anon_key, token, program_key)

    return {
        "dry_run": False,
        "provider": active_email_provider(),
        "program_id": program_key,
        "program_title": program.get("title"),
        "audience": body.audience,
        "subject": rendered_subject,
        "eligible_total": eligible_total,
        "already_sent_skipped": already_sent_skipped,
        "attempted": len(batch),
        "sent": sent_count,
        "failed": failed_count,
        "remaining": remaining + failed_count,
        "warning": warning,
        "failures": failures,
    }


def _unsubscribe_html(title: str, message: str, back_url: str, ok: bool) -> str:
    accent = "#0E7470" if ok else "#b91c1c"
    return (
        '<!doctype html><html lang="en"><head><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width,initial-scale=1">'
        f'<title>{escape(title)} | Zun Synthesis Academy</title></head>'
        '<body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;'
        'padding:24px;background:#f7f5ef;font-family:Inter,Segoe UI,Arial,sans-serif;color:#0B2545;">'
        '<div style="max-width:520px;width:100%;background:#FCFBF6;border:1px solid #dfd7c4;'
        f'border-top:4px solid {accent};border-radius:16px;padding:32px;text-align:center;box-shadow:0 12px 32px rgba(11,37,69,.08);">'
        '<p style="margin:0 0 8px;font-size:11px;letter-spacing:2px;text-transform:uppercase;color:#0E7470;font-weight:700;">Zun Synthesis Academy</p>'
        f'<h1 style="margin:0 0 12px;font-size:22px;color:#0B2545;">{escape(title)}</h1>'
        f'<p style="margin:0 0 22px;font-size:14px;line-height:1.65;color:#334155;">{escape(message)}</p>'
        f'<a href="{escape(back_url)}" style="display:inline-block;padding:11px 22px;border-radius:999px;'
        'background:#0E7470;color:#fff;text-decoration:none;font-weight:700;font-size:14px;">Return to Zun Synthesis Academy</a>'
        '</div></body></html>'
    )


@router.get("/api/email/unsubscribe", response_class=HTMLResponse)
def unsubscribe_launch_emails(
    request: Request,
    token: str = Query(default="", max_length=200),
) -> HTMLResponse:
    base_url = site_base_url(str(request.base_url).rstrip("/"))
    cleaned = token.strip()
    if len(cleaned) < 16:
        return HTMLResponse(
            status_code=status.HTTP_400_BAD_REQUEST,
            content=_unsubscribe_html(
                "Invalid Unsubscribe Link",
                "This unsubscribe link is incomplete or invalid. If you want to manage your email preferences, sign in to your ZSA Dashboard.",
                base_url,
                ok=False,
            ),
        )

    supabase_url = _env("SUPABASE_URL").rstrip("/")
    anon_key = _env("SUPABASE_PUBLISHABLE_KEY")
    if not supabase_url or not anon_key:
        return HTMLResponse(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            content=_unsubscribe_html(
                "Temporarily Unavailable",
                "We could not process your unsubscribe request right now. Please try again later or email zunsynthesisacademy@gmail.com.",
                base_url,
                ok=False,
            ),
        )

    headers = {
        "apikey": anon_key,
        "Content-Type": "application/json",
    }
    try:
        res = _supabase_json(
            f"{supabase_url}/rest/v1/rpc/unsubscribe_by_token",
            method="POST",
            headers=headers,
            body={"p_token": cleaned},
        )
    except Exception:
        return HTMLResponse(
            status_code=status.HTTP_502_BAD_GATEWAY,
            content=_unsubscribe_html(
                "Could Not Process Request",
                "Please try again later or manage launch email preferences inside your ZSA Dashboard.",
                base_url,
                ok=False,
            ),
        )

    if res is True:
        return HTMLResponse(
            status_code=status.HTTP_200_OK,
            content=_unsubscribe_html(
                "Unsubscribed Successfully",
                "You have been unsubscribed from new program launch announcements. Essential enrollment, payment, and certificate emails will still be delivered. You can re-enable launch updates anytime in your Dashboard profile.",
                base_url,
                ok=True,
            ),
        )

    return HTMLResponse(
        status_code=status.HTTP_404_NOT_FOUND,
        content=_unsubscribe_html(
            "Link Not Found or Already Used",
            "We could not find an active subscription matching this token. You can update your preferences anytime inside your ZSA Dashboard.",
            base_url,
            ok=False,
        ),
    )
