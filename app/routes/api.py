from datetime import datetime, timedelta, timezone
import logging
import re
import time

from typing import Literal, Optional
from uuid import UUID
from urllib import parse as urlparse

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, Response, status
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import AdminUser, ContentItem, VisitEvent
from app.security import require_admin
from app.schemas.content import AdminLogin, ContentCreate, ContentUpdate, TrackVisit
from app.routes.bulk_certificates import _supabase_json, _verify_supabase_bearer
from app.services.auth import verify_password
from app.services.mailer import send_contact_email
from app.services.review_alert import send_review_alert
from app.services.review_translate import NotAvailable, translate_review
from app.services.tokens import create_access_token
from app.settings import settings

router = APIRouter(prefix="/api")
logger = logging.getLogger(__name__)

# Simple in-memory throttle for the public contact form: max 5 messages per IP
# every 10 minutes. Keeps the endpoint from being used to spam the owner inbox.
_CONTACT_WINDOW_SECONDS = 600
_CONTACT_MAX_PER_WINDOW = 5
_contact_attempts: dict[str, list[float]] = {}


class ContactInput(BaseModel):
    name: str = Field(default="", max_length=120)
    email: str = Field(default="", max_length=320)
    message: str = Field(min_length=5, max_length=4000)

    @field_validator("name", "email", "message", mode="before")
    @classmethod
    def _strip(cls, value):
        return value.strip() if isinstance(value, str) else value


def _resolve_verified_sender(authorization: Optional[str]) -> Optional[tuple[str, str]]:
    """Return (full_name, email) if a valid Supabase Bearer JWT is provided."""
    if not authorization or not authorization.lower().startswith("bearer "):
        return None
    try:
        token, supabase_url, anon_key, user = _verify_supabase_bearer(authorization)
    except HTTPException:
        return None

    email = str(user.get("email") or "").strip().lower()
    if not email or "@" not in email:
        return None

    meta = user.get("user_metadata") or {}
    full_name = str(meta.get("full_name") or meta.get("name") or "").strip()
    user_id = str(user.get("id") or "").strip()
    if user_id:
        try:
            q = urlparse.quote(user_id, safe="")
            rows = _supabase_json(
                f"{supabase_url}/rest/v1/profiles?id=eq.{q}&select=full_name&limit=1",
                headers={
                    "apikey": anon_key,
                    "Authorization": f"Bearer {token}",
                    "Content-Type": "application/json",
                },
            )
            if isinstance(rows, list) and rows and rows[0].get("full_name"):
                full_name = str(rows[0]["full_name"]).strip()
        except Exception:
            pass

    if not full_name:
        full_name = email.split("@", 1)[0]
    return full_name, email


def _client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for", "").split(",")[0].strip()
    if forwarded:
        return forwarded
    return request.client.host if request.client else "unknown"


@router.post("/contact", status_code=202)
def send_contact_message(
    body: ContactInput,
    request: Request,
    authorization: Optional[str] = Header(default=None),
) -> dict:
    """Forward a visitor's contact form message to zunsynthesisacademy@gmail.com.

    When a valid Supabase Bearer JWT is attached, the sender's email and name
    are read directly from the verified account / public.profiles.
    """
    verified = _resolve_verified_sender(authorization)
    if verified:
        sender_name, sender_email = verified
        account_status = "Verified Account"
    else:
        sender_name = body.name.strip()
        sender_email = body.email.strip().lower()
        if len(sender_name) < 2:
            raise HTTPException(status_code=422, detail="Please enter your name (at least 2 characters).")
        if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", sender_email):
            raise HTTPException(status_code=422, detail="Please enter a valid email address.")
        account_status = "Guest"

    ip = _client_ip(request)
    now = time.monotonic()
    recent = [stamp for stamp in _contact_attempts.get(ip, []) if now - stamp < _CONTACT_WINDOW_SECONDS]
    if len(recent) >= _CONTACT_MAX_PER_WINDOW:
        raise HTTPException(status_code=429, detail="Too many messages sent. Please try again later.")
    try:
        result = send_contact_email(sender_name, sender_email, body.message, account_status=account_status)
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc) or "The message could not be sent right now. Please try again later.")
    if not result.get("delivered"):
        raise HTTPException(status_code=503, detail="The message could not be delivered right now. Please try again later.")
    recent.append(now)
    _contact_attempts[ip] = recent
    return {"accepted": True, "account_status": account_status}


class ReviewAlertInput(BaseModel):
    site: Literal["pranimedix", "zsa"]
    token: UUID


@router.post("/review-alert", status_code=202)
def review_alert(body: ReviewAlertInput) -> dict:
    """Called by the databases, never by a page. The answer says nothing about the token."""
    try:
        send_review_alert(body.site, body.token)
    except Exception as exc:  # the comment is safe in the database and in the admin panel
        logger.error("Review alert failed: %s", type(exc).__name__)
    return {"accepted": True}


@router.get("/review-translation")
def review_translation(site: Literal["pranimedix", "zsa"], id: UUID, to: Literal["bn", "en"], v: str = Query(pattern="^[0-9a-f]{16}$")) -> JSONResponse:
    """Public words of a public review, so any page may read the answer. `v` changes with the text, so it can be kept long."""
    open_to_all = {"access-control-allow-origin": "*"}
    try:
        text = translate_review(site, id, to, v)
    except NotAvailable:
        return JSONResponse({"detail": "No translation right now."}, 503, open_to_all)
    except Exception as exc:
        logger.error("Review translation failed: %s", type(exc).__name__)
        return JSONResponse({"detail": "No translation right now."}, 503, open_to_all)
    if text is None:
        return JSONResponse({"detail": "Not found."}, 404, open_to_all)
    # A day only, so that a review that was taken down does not live on here.
    return JSONResponse({"text": text}, 200, {**open_to_all, "cache-control": "public, max-age=3600, s-maxage=86400"})


def serialize_content(item: ContentItem) -> dict:
    return {
        "id": item.id,
        "kind": item.kind,
        "slug": item.slug,
        "payload": item.payload,
        "updated_at": item.updated_at.isoformat() if item.updated_at else None,
    }


@router.post("/admin/login")
def admin_login(body: AdminLogin, db: Session = Depends(get_db)) -> dict:
    email = body.email.strip().lower()
    password = body.password
    admin = db.scalar(select(AdminUser).where(AdminUser.email == email))
    if not admin or not admin.is_active or not isinstance(password, str) or not verify_password(password, admin.password_hash):
        raise HTTPException(status_code=401, detail="Invalid email or password")
    return {
        "access_token": create_access_token(admin.email, role=admin.role),
        "token_type": "bearer",
        "expires_in": settings.jwt_expire_minutes * 60,
        "admin": {"email": admin.email, "role": admin.role},
    }


@router.get("/admin/me")
def current_admin(admin: AdminUser = Depends(require_admin)) -> dict:
    return {"id": admin.id, "email": admin.email, "role": admin.role}


@router.get("/content")
def public_content(kind: str | None = None, db: Session = Depends(get_db)) -> list[dict]:
    query = select(ContentItem).order_by(ContentItem.id)
    if kind:
        query = query.where(ContentItem.kind == kind)
    return [serialize_content(item) for item in db.scalars(query).all()]


@router.post("/analytics/track", status_code=202)
def track_visit(body: TrackVisit, db: Session = Depends(get_db)) -> dict:
    path = body.page_path.strip()
    if not path.startswith("/") or path.startswith("//"):
        path = "/"
    # Deliberately store only a page path and server timestamp: no IP, cookies,
    # user agent, or other visitor identifier is collected.
    db.add(VisitEvent(page_path=path[:300]))
    db.commit()
    return {"accepted": True}


@router.get("/admin/content")
def list_content(_: AdminUser = Depends(require_admin), db: Session = Depends(get_db)) -> list[dict]:
    return [serialize_content(item) for item in db.scalars(select(ContentItem).order_by(ContentItem.id)).all()]


@router.post("/admin/content", status_code=201)
def create_content(body: ContentCreate, _: AdminUser = Depends(require_admin), db: Session = Depends(get_db)) -> dict:
    item = ContentItem(kind=body.kind, slug=body.slug, payload=body.payload)
    db.add(item)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="That slug already exists for this content kind")
    db.refresh(item)
    return serialize_content(item)


@router.put("/admin/content/{item_id}")
def update_content(item_id: int, body: ContentUpdate, _: AdminUser = Depends(require_admin), db: Session = Depends(get_db)) -> dict:
    item = db.get(ContentItem, item_id)
    if not item:
        raise HTTPException(status_code=404, detail="Content item not found")
    for field in ("kind", "slug", "payload"):
        value = getattr(body, field)
        if value is not None:
            setattr(item, field, value)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="That slug already exists for this content kind")
    db.refresh(item)
    return serialize_content(item)


@router.delete("/admin/content/{item_id}", status_code=204, response_class=Response)
def delete_content(item_id: int, _: AdminUser = Depends(require_admin), db: Session = Depends(get_db)) -> Response:
    item = db.get(ContentItem, item_id)
    if not item:
        raise HTTPException(status_code=404, detail="Content item not found")
    db.delete(item)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/admin/analytics")
def analytics(_: AdminUser = Depends(require_admin), db: Session = Depends(get_db)) -> dict:
    now = datetime.now(timezone.utc).replace(tzinfo=None)
    last_hour = now - timedelta(hours=1)
    last_day = now - timedelta(days=1)
    total_hour = db.scalar(select(func.count()).select_from(VisitEvent).where(VisitEvent.occurred_at >= last_hour)) or 0
    total_day = db.scalar(select(func.count()).select_from(VisitEvent).where(VisitEvent.occurred_at >= last_day)) or 0
    popular = db.execute(
        select(VisitEvent.page_path, func.count().label("views"))
        .where(VisitEvent.occurred_at >= last_day)
        .group_by(VisitEvent.page_path)
        .order_by(func.count().desc())
        .limit(10)
    ).all()
    latest = db.scalars(select(VisitEvent).order_by(VisitEvent.occurred_at.desc()).limit(20)).all()
    return {
        "window": "rolling 24 hours",
        "visits_last_hour": total_hour,
        "visits_last_24_hours": total_day,
        "popular_pages": [{"page_path": path, "views": count} for path, count in popular],
        "recent_visits": [{"page_path": visit.page_path, "occurred_at": visit.occurred_at.isoformat()} for visit in latest],
    }
