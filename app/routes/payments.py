"""Payment, enrollment, and scholarship waiver email notification routes.

Endpoints:
  * POST /api/payments/notify-free-enrollment
      Authenticated student JWT. Verifies ownership, payment_method='free',
      status='approved', and notification_sent=false before sending.
  * POST /api/payments/notify
      Admin JWT. Infers or validates event_type for ANY payment, free
      enrollment, or waiver row, supports dry_run, patches notification
      status on public.payments, and logs to public.email_logs.
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Literal, Optional
from urllib import parse as urlparse
import uuid

from fastapi import APIRouter, Header, HTTPException, Request, status
from pydantic import BaseModel, Field

from app.routes.bulk_certificates import (
    _require_supabase_admin_with_user,
    _supabase_json,
    _verify_supabase_bearer,
)
from app.services.mailer import (
    build_payment_lifecycle_email,
    email_delivery_configured,
    infer_payment_event_type,
    log_email_attempt,
    send_payment_lifecycle_email,
    site_base_url,
)

router = APIRouter(prefix="/api/payments", tags=["payments-notifications"])

ALLOWED_EVENTS = {
    "free_enrollment_confirmed",
    "payment_approved",
    "payment_rejected",
    "waiver_approved",
    "waiver_rejected",
}


class FreeEnrollNotifyPayload(BaseModel):
    payment_id: str = Field(min_length=8, max_length=80)


class PaymentNotifyPayload(BaseModel):
    payment_id: str = Field(min_length=8, max_length=80)
    event_type: Optional[
        Literal[
            "free_enrollment_confirmed",
            "payment_approved",
            "payment_rejected",
            "waiver_approved",
            "waiver_rejected",
        ]
    ] = None
    dry_run: bool = False


def _validate_uuid(raw: str, label: str = "payment_id") -> str:
    try:
        return str(uuid.UUID(raw.strip()))
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Invalid {label}.",
        ) from exc


def _fetch_payment(supabase_url: str, anon_key: str, token: str, payment_id: str) -> Optional[dict]:
    headers = {
        "apikey": anon_key,
        "Authorization": f"Bearer {token}",
        "Content-Type": "application/json",
    }
    q = urlparse.quote(payment_id, safe="")
    rows = _supabase_json(
        f"{supabase_url}/rest/v1/payments?id=eq.{q}&select=*&limit=1",
        headers=headers,
    )
    if isinstance(rows, list) and rows:
        return rows[0]
    return None


def _fetch_program_details(supabase_url: str, anon_key: str, token: str, program_id: str) -> dict:
    if not program_id:
        return {}
    headers = {
        "apikey": anon_key,
        "Authorization": f"Bearer {token}",
        "Content-Type": "application/json",
    }
    q = urlparse.quote(str(program_id), safe="")
    try:
        rows = _supabase_json(
            f"{supabase_url}/rest/v1/programs?or=(slug.eq.{q},id.eq.{q})&select=schedule_text,highlights&limit=1",
            headers=headers,
        )
        if isinstance(rows, list) and rows:
            return rows[0]
    except Exception:
        pass
    return {}


def _patch_payment_notification(
    *,
    supabase_url: str,
    anon_key: str,
    token: str,
    payment_id: str,
    sent: bool,
    error_message: str | None,
) -> None:
    headers = {
        "apikey": anon_key,
        "Authorization": f"Bearer {token}",
        "Content-Type": "application/json",
        "Prefer": "return=minimal",
    }
    q = urlparse.quote(payment_id, safe="")
    payload = {
        "notification_sent": sent,
        "notification_sent_at": datetime.now(timezone.utc).isoformat() if sent else None,
        "notification_error": None if sent else (error_message or "")[:300],
    }
    try:
        _supabase_json(
            f"{supabase_url}/rest/v1/payments?id=eq.{q}",
            method="PATCH",
            headers=headers,
            body=payload,
        )
    except Exception:
        pass


def _mark_free_notified_rpc(
    *,
    supabase_url: str,
    anon_key: str,
    token: str,
    payment_id: str,
    sent: bool,
    error_message: str | None,
    subject: str | None,
) -> None:
    headers = {
        "apikey": anon_key,
        "Authorization": f"Bearer {token}",
        "Content-Type": "application/json",
    }
    try:
        _supabase_json(
            f"{supabase_url}/rest/v1/rpc/mark_free_enrollment_notified",
            method="POST",
            headers=headers,
            body={
                "p_payment_id": payment_id,
                "p_sent": sent,
                "p_error": None if sent else (error_message or "")[:300],
                "p_subject": (subject or "")[:300] or None,
            },
        )
    except Exception:
        pass


@router.post("/notify-free-enrollment")
def notify_free_enrollment(
    body: FreeEnrollNotifyPayload,
    request: Request,
    authorization: Optional[str] = Header(default=None),
) -> dict:
    payment_id = _validate_uuid(body.payment_id)
    token, supabase_url, anon_key, user = _verify_supabase_bearer(authorization)
    user_id = str(user.get("id") or "")

    row = _fetch_payment(supabase_url, anon_key, token, payment_id)
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Enrollment record not found.")

    if str(row.get("user_id") or "") != user_id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You can only notify your own enrollment.")

    if str(row.get("payment_method") or "").lower() != "free" or str(row.get("status") or "").lower() != "approved":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Only approved free enrollments are eligible for instant confirmation emails.",
        )

    if bool(row.get("notification_sent")):
        return {
            "sent": True,
            "skipped": True,
            "reason": "Confirmation email was already sent.",
            "payment_id": payment_id,
        }

    prog = _fetch_program_details(supabase_url, anon_key, token, str(row.get("program_id") or ""))
    base_url = site_base_url(str(request.base_url).rstrip("/"))
    dashboard_url = f"{base_url}/#programs"

    mail_preview = build_payment_lifecycle_email(
        event_type="free_enrollment_confirmed",
        payment=row,
        dashboard_url=dashboard_url,
        schedule_text=str(prog.get("schedule_text") or ""),
        highlights=str(prog.get("highlights") or ""),
    )
    subject = str(mail_preview["Subject"])

    if not email_delivery_configured():
        err_msg = "Email provider is not configured on the server."
        _mark_free_notified_rpc(
            supabase_url=supabase_url,
            anon_key=anon_key,
            token=token,
            payment_id=payment_id,
            sent=False,
            error_message=err_msg,
            subject=subject,
        )
        return {"sent": False, "payment_id": payment_id, "event_type": "free_enrollment_confirmed", "error": err_msg}

    try:
        send_payment_lifecycle_email(
            event_type="free_enrollment_confirmed",
            payment=row,
            dashboard_url=dashboard_url,
            schedule_text=str(prog.get("schedule_text") or ""),
            highlights=str(prog.get("highlights") or ""),
        )
        _mark_free_notified_rpc(
            supabase_url=supabase_url,
            anon_key=anon_key,
            token=token,
            payment_id=payment_id,
            sent=True,
            error_message=None,
            subject=subject,
        )
        return {"sent": True, "payment_id": payment_id, "event_type": "free_enrollment_confirmed", "subject": subject}
    except Exception as exc:
        err_msg = str(exc)[:300]
        _mark_free_notified_rpc(
            supabase_url=supabase_url,
            anon_key=anon_key,
            token=token,
            payment_id=payment_id,
            sent=False,
            error_message=err_msg,
            subject=subject,
        )
        return {"sent": False, "payment_id": payment_id, "event_type": "free_enrollment_confirmed", "error": err_msg}


@router.post("/notify")
def notify_payment_status(
    body: PaymentNotifyPayload,
    request: Request,
    authorization: Optional[str] = Header(default=None),
) -> dict:
    payment_id = _validate_uuid(body.payment_id)
    token, supabase_url, anon_key, admin_user = _require_supabase_admin_with_user(authorization)
    admin_id = str(admin_user.get("id") or "") or None

    row = _fetch_payment(supabase_url, anon_key, token, payment_id)
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Payment / enrollment record not found.")

    event_type = body.event_type or infer_payment_event_type(row)
    if event_type not in ALLOWED_EVENTS:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Unsupported notification event_type.")

    if not body.event_type and str(row.get("status") or "").lower() == "pending":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Approve or reject this row before sending a decision email.",
        )

    recipient_email = str(row.get("student_email") or "").strip()
    if not recipient_email or "@" not in recipient_email:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Record has no valid student_email.")

    prog = _fetch_program_details(supabase_url, anon_key, token, str(row.get("program_id") or ""))
    base_url = site_base_url(str(request.base_url).rstrip("/"))
    dashboard_url = f"{base_url}/#programs"

    mail_obj = build_payment_lifecycle_email(
        event_type=event_type,
        payment=row,
        dashboard_url=dashboard_url,
        schedule_text=str(prog.get("schedule_text") or ""),
        highlights=str(prog.get("highlights") or ""),
    )
    subject = str(mail_obj["Subject"])

    if body.dry_run:
        return {
            "dry_run": True,
            "sent": True,
            "payment_id": payment_id,
            "event_type": event_type,
            "recipient_email": recipient_email,
            "subject": subject,
        }

    if not email_delivery_configured():
        err_msg = "Email provider is not configured on the server."
        _patch_payment_notification(
            supabase_url=supabase_url,
            anon_key=anon_key,
            token=token,
            payment_id=payment_id,
            sent=False,
            error_message=err_msg,
        )
        log_email_attempt(
            supabase_url=supabase_url,
            anon_key=anon_key,
            auth_token=token,
            email_type=event_type,
            recipient_email=recipient_email,
            recipient_name=str(row.get("student_name") or ""),
            subject=subject,
            related_table="payments",
            related_id=payment_id,
            status="failed",
            error_message=err_msg,
            triggered_by=admin_id,
        )
        return {
            "dry_run": False,
            "sent": False,
            "payment_id": payment_id,
            "event_type": event_type,
            "subject": subject,
            "error": err_msg,
        }

    try:
        send_payment_lifecycle_email(
            event_type=event_type,
            payment=row,
            dashboard_url=dashboard_url,
            schedule_text=str(prog.get("schedule_text") or ""),
            highlights=str(prog.get("highlights") or ""),
        )
        _patch_payment_notification(
            supabase_url=supabase_url,
            anon_key=anon_key,
            token=token,
            payment_id=payment_id,
            sent=True,
            error_message=None,
        )
        log_email_attempt(
            supabase_url=supabase_url,
            anon_key=anon_key,
            auth_token=token,
            email_type=event_type,
            recipient_email=recipient_email,
            recipient_name=str(row.get("student_name") or ""),
            subject=subject,
            related_table="payments",
            related_id=payment_id,
            status="sent",
            triggered_by=admin_id,
        )
        return {
            "dry_run": False,
            "sent": True,
            "payment_id": payment_id,
            "event_type": event_type,
            "recipient_email": recipient_email,
            "subject": subject,
            "error": None,
        }
    except Exception as exc:
        err_msg = str(exc)[:300]
        _patch_payment_notification(
            supabase_url=supabase_url,
            anon_key=anon_key,
            token=token,
            payment_id=payment_id,
            sent=False,
            error_message=err_msg,
        )
        log_email_attempt(
            supabase_url=supabase_url,
            anon_key=anon_key,
            auth_token=token,
            email_type=event_type,
            recipient_email=recipient_email,
            recipient_name=str(row.get("student_name") or ""),
            subject=subject,
            related_table="payments",
            related_id=payment_id,
            status="failed",
            error_message=err_msg,
            triggered_by=admin_id,
        )
        return {
            "dry_run": False,
            "sent": False,
            "payment_id": payment_id,
            "event_type": event_type,
            "recipient_email": recipient_email,
            "subject": subject,
            "error": err_msg,
        }
