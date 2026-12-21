"""Protected bulk certificate email delivery endpoint backed by Supabase JWT.

POST /api/certificates/send-bulk
  * Requires Authorization: Bearer <supabase_access_token>
  * Verifies the token against Supabase Auth (/auth/v1/user) and checks that
    the user has role IN ('admin', 'super_admin') in either app_metadata or
    public.profiles (using the caller's own token — no service_role key needed).
  * Sends individual HTML + plain-text emails via SMTP (.env config) with a
    gentle delay between recipients, and updates email_sent / email_sent_at /
    email_error on public.certificates.
"""

from __future__ import annotations

from datetime import datetime, timezone
import json
import os
import time
from typing import Optional
from urllib import error as urlerror
from urllib import parse as urlparse
from urllib import request as urlrequest

from fastapi import APIRouter, Header, HTTPException, Request, status
from pydantic import BaseModel, Field

from app.services.mailer import (
    active_email_provider,
    email_delivery_configured,
    is_http_email_provider,
    log_email_attempt,
    send_certificate_email,
    site_base_url,
)

router = APIRouter(prefix="/api/certificates", tags=["bulk-certificates"])


def _env(name: str, default: str = "") -> str:
    import app.settings  # noqa: F401
    return (os.getenv(name) or default).strip()


class BulkRecipient(BaseModel):
    verify_code: str = Field(min_length=3, max_length=120)
    student_name: str = Field(min_length=1, max_length=200)
    student_email: str = Field(min_length=3, max_length=320)
    course_title: str = Field(min_length=1, max_length=300)
    issue_date: str = Field(min_length=4, max_length=40)
    program_tier: str = Field(default="free", max_length=20)
    certificate_type: str = Field(default="participation", max_length=40)


class SendBulkPayload(BaseModel):
    recipients: list[BulkRecipient] = Field(min_length=1, max_length=200)
    verify_base_url: Optional[str] = Field(default=None, max_length=300)
    dry_run: bool = False
    chunk_size: int = Field(default=12, ge=1, le=25)
    delay_seconds: float = Field(default=0.25, ge=0.0, le=3.0)


def _supabase_json(url: str, *, method: str = "GET", headers: dict, body: dict | None = None):
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urlrequest.Request(url, data=data, headers=headers, method=method)
    with urlrequest.urlopen(req, timeout=15) as resp:
        raw = resp.read().decode("utf-8")
        return json.loads(raw) if raw else None


def _verify_supabase_bearer(authorization: Optional[str]) -> tuple[str, str, str, dict]:
    """Validate Supabase Bearer token and return (token, supabase_url, anon_key, user)."""
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing Supabase Bearer token.",
        )
    token = authorization.split(" ", 1)[1].strip()
    supabase_url = _env("SUPABASE_URL").rstrip("/")
    anon_key = _env("SUPABASE_PUBLISHABLE_KEY")
    if not supabase_url or not anon_key:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Supabase server configuration (SUPABASE_URL / SUPABASE_PUBLISHABLE_KEY) is missing.",
        )

    headers = {
        "apikey": anon_key,
        "Authorization": f"Bearer {token}",
        "Content-Type": "application/json",
    }

    try:
        user = _supabase_json(f"{supabase_url}/auth/v1/user", headers=headers)
    except urlerror.HTTPError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired Supabase session.",
        ) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Could not verify session with Supabase Auth.",
        ) from exc

    if not isinstance(user, dict) or not user.get("id"):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid Supabase user payload.",
        )
    return token, supabase_url, anon_key, user


def _require_supabase_admin_with_user(authorization: Optional[str]) -> tuple[str, str, str, dict]:
    """Validate Supabase Bearer token and ensure caller has admin/super_admin role."""
    token, supabase_url, anon_key, user = _verify_supabase_bearer(authorization)
    user_id = user.get("id")
    app_role = (user.get("app_metadata") or {}).get("role")
    is_admin = app_role in {"admin", "super_admin"}

    if not is_admin and user_id:
        headers = {
            "apikey": anon_key,
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
        }
        try:
            q = urlparse.quote(str(user_id), safe="")
            rows = _supabase_json(
                f"{supabase_url}/rest/v1/profiles?id=eq.{q}&select=role&limit=1",
                headers=headers,
            )
            if isinstance(rows, list) and rows and rows[0].get("role") in {"admin", "super_admin"}:
                is_admin = True
        except Exception:
            pass

    if not is_admin:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Admin role is required to perform this action.",
        )

    return token, supabase_url, anon_key, user


def _require_supabase_admin(authorization: Optional[str]) -> tuple[str, str]:
    token, supabase_url, _anon_key, _user = _require_supabase_admin_with_user(authorization)
    return token, supabase_url


def _patch_certificate_email_status(
    *,
    supabase_url: str,
    anon_key: str,
    token: str,
    verify_code: str,
    sent: bool,
    error_message: str | None,
) -> None:
    q = urlparse.quote(verify_code, safe="")
    payload = {
        "email_sent": sent,
        "email_sent_at": datetime.now(timezone.utc).isoformat() if sent else None,
        "email_error": error_message,
    }
    headers = {
        "apikey": anon_key,
        "Authorization": f"Bearer {token}",
        "Content-Type": "application/json",
        "Prefer": "return=minimal",
    }
    try:
        _supabase_json(
            f"{supabase_url}/rest/v1/certificates?verify_code=eq.{q}",
            method="PATCH",
            headers=headers,
            body=payload,
        )
    except Exception:
        # Non-fatal: email delivery result is still returned to the admin UI.
        pass


@router.post("/send-bulk")
def send_bulk_certificates(
    body: SendBulkPayload,
    request: Request,
    authorization: Optional[str] = Header(default=None),
) -> dict:
    token, supabase_url, anon_key, admin_user = _require_supabase_admin_with_user(authorization)
    admin_id = str(admin_user.get("id") or "") or None

    if not body.dry_run and not email_delivery_configured():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Email provider is not configured. Set BREVO_API_KEY, RESEND_API_KEY, or SMTP credentials.",
        )

    origin = site_base_url(str(request.base_url).rstrip("/"))
    verify_base = (body.verify_base_url or f"{origin}/verify.html").rstrip("?")
    use_http = is_http_email_provider()
    batch = body.recipients[: body.chunk_size]
    remaining = max(0, len(body.recipients) - len(batch))

    results = []
    sent_count = 0
    failed_count = 0

    for idx, item in enumerate(batch):
        sep = "&" if "?" in verify_base else "?"
        verify_url = f"{verify_base}{sep}id={urlparse.quote(item.verify_code, safe='')}"
        if body.dry_run:
            sent_count += 1
            results.append({
                "verify_code": item.verify_code,
                "email": item.student_email,
                "sent": True,
                "dry_run": True,
                "error": None,
            })
            continue

        if idx > 0 and not use_http and body.delay_seconds > 0:
            time.sleep(body.delay_seconds)

        try:
            send_res = send_certificate_email(
                recipient_name=item.student_name,
                recipient_email=item.student_email,
                course_title=item.course_title,
                verify_code=item.verify_code,
                issue_date=item.issue_date,
                program_tier=item.program_tier,
                certificate_type=item.certificate_type,
                verify_url=verify_url,
            )
            _patch_certificate_email_status(
                supabase_url=supabase_url,
                anon_key=anon_key,
                token=token,
                verify_code=item.verify_code,
                sent=True,
                error_message=None,
            )
            log_email_attempt(
                supabase_url=supabase_url,
                anon_key=anon_key,
                auth_token=token,
                email_type="certificate_issued",
                recipient_email=item.student_email,
                recipient_name=item.student_name,
                subject=send_res.get("subject", f"Your Zun Synthesis Academy Certificate — {item.course_title}"),
                related_table="certificates",
                related_id=item.verify_code,
                status="sent",
                triggered_by=admin_id,
            )
            sent_count += 1
            results.append({
                "verify_code": item.verify_code,
                "email": item.student_email,
                "sent": True,
                "error": None,
            })
        except Exception as exc:
            err_msg = str(exc)[:300]
            _patch_certificate_email_status(
                supabase_url=supabase_url,
                anon_key=anon_key,
                token=token,
                verify_code=item.verify_code,
                sent=False,
                error_message=err_msg,
            )
            log_email_attempt(
                supabase_url=supabase_url,
                anon_key=anon_key,
                auth_token=token,
                email_type="certificate_issued",
                recipient_email=item.student_email,
                recipient_name=item.student_name,
                subject=f"Your Zun Synthesis Academy Certificate — {item.course_title} ({item.verify_code})",
                related_table="certificates",
                related_id=item.verify_code,
                status="failed",
                error_message=err_msg,
                triggered_by=admin_id,
            )
            failed_count += 1
            results.append({
                "verify_code": item.verify_code,
                "email": item.student_email,
                "sent": False,
                "error": err_msg,
            })

    return {
        "dry_run": body.dry_run,
        "provider": active_email_provider(),
        "total": len(body.recipients),
        "attempted": len(batch),
        "remaining": remaining,
        "sent": sent_count,
        "failed": failed_count,
        "results": results,
    }
