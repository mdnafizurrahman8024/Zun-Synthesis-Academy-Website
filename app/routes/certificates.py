import uuid
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from app.database import get_db
from app.models import Certificate, ContentItem, Course, CourseProgress, Enrollment, Signatory, StudentUser
from app.security import require_admin
from app.services.certificate import render_certificate

router = APIRouter(prefix="/api/admin", tags=["certificate management"])

MAX_SIGNATORIES = 3


class RevocationInput(BaseModel):
    revoke: bool = True
    reason: str = Field(default="", max_length=300)

    @field_validator("reason", mode="before")
    @classmethod
    def _strip(cls, value):
        return value.strip() if isinstance(value, str) else ""


class SignatoryInput(BaseModel):
    name: str = Field(min_length=2, max_length=160)
    title: str = Field(default="", max_length=200)
    signature_url: str = Field(default="", max_length=500)
    signature_text: str = Field(default="", max_length=160)
    is_default: bool = False

    @field_validator("name", "title", "signature_url", "signature_text", mode="before")
    @classmethod
    def _strip(cls, value):
        return value.strip() if isinstance(value, str) else value


class BrandingInput(BaseModel):
    partner_logos: list[dict] = Field(default_factory=list, max_length=MAX_SIGNATORIES)
    seal_url: str = Field(default="", max_length=500)

    @field_validator("partner_logos")
    @classmethod
    def _clean_logos(cls, value: list[dict]) -> list[dict]:
        cleaned = []
        for item in value:
            if isinstance(item, dict):
                url = str(item.get("url", "")).strip()
                if url:
                    cleaned.append({"url": url})
        return cleaned[:MAX_SIGNATORIES]

    @field_validator("seal_url", mode="before")
    @classmethod
    def _strip_seal(cls, value):
        return value.strip() if isinstance(value, str) else ""


class CertificateDesignInput(BaseModel):
    signatory_ids: list[int] = Field(default_factory=list, max_length=MAX_SIGNATORIES)
    guest_signers: list[SignatoryInput] = Field(default_factory=list, max_length=MAX_SIGNATORIES)
    seal_url: str | None = Field(default=None, max_length=500)


def _signatory(s: Signatory) -> dict:
    return {
        "id": s.id,
        "name": s.name,
        "title": s.title,
        "signature_url": s.signature_url,
        "signature_text": s.signature_text,
        "is_default": s.is_default,
    }


def _snapshot(s: Signatory) -> dict:
    return {
        "name": s.name,
        "title": s.title,
        "signature_url": s.signature_url,
        "signature_text": s.signature_text,
    }


def _resolve_signatories(body: CertificateDesignInput, db: Session) -> list[dict]:
    """Turn saved signatory IDs + inline guest signers into certificate snapshots."""
    unique_ids = list(dict.fromkeys(body.signatory_ids))
    if len(unique_ids) + len(body.guest_signers) > MAX_SIGNATORIES:
        raise HTTPException(status_code=422, detail="A certificate can show up to three signatories")
    selected = db.scalars(select(Signatory).where(Signatory.id.in_(unique_ids))).all() if unique_ids else []
    if len(selected) != len(unique_ids):
        raise HTTPException(status_code=422, detail="One or more saved signatories were not found")
    by_id = {s.id: s for s in selected}
    snapshots = [_snapshot(by_id[sid]) for sid in unique_ids if sid in by_id]
    snapshots.extend(guest.model_dump(exclude={"is_default"}) for guest in body.guest_signers)
    return snapshots[:MAX_SIGNATORIES]


def _default_seal(db: Session) -> str:
    branding = db.scalar(select(ContentItem).where(ContentItem.kind == "certificate", ContentItem.slug == "branding"))
    return ((branding.payload or {}).get("seal_url", "") if branding else "") or ""


def _branding(db: Session) -> dict:
    item = db.scalar(select(ContentItem).where(ContentItem.kind == "certificate", ContentItem.slug == "branding"))
    return item.payload if item and item.payload else {"partner_logos": [], "seal_url": ""}


def _ensure_default_capacity(db: Session, signatory_id: int | None = None) -> None:
    query = select(func.count()).select_from(Signatory).where(Signatory.is_default.is_(True))
    if signatory_id is not None:
        query = query.where(Signatory.id != signatory_id)
    if (db.scalar(query) or 0) >= MAX_SIGNATORIES:
        raise HTTPException(status_code=422, detail="Choose up to three default signatories")


# ---------------------------------------------------------------------------
# Signatory library
# ---------------------------------------------------------------------------

@router.get("/certificate-signatories")
def list_signatories(_: object = Depends(require_admin), db: Session = Depends(get_db)) -> list[dict]:
    return [_signatory(s) for s in db.scalars(select(Signatory).order_by(Signatory.id)).all()]


@router.post("/certificate-signatories", status_code=201)
def create_signatory(body: SignatoryInput, _: object = Depends(require_admin), db: Session = Depends(get_db)) -> dict:
    if body.is_default:
        _ensure_default_capacity(db)
    signer = Signatory(**body.model_dump())
    db.add(signer)
    db.commit()
    db.refresh(signer)
    return _signatory(signer)


@router.put("/certificate-signatories/{signatory_id}")
def update_signatory(signatory_id: int, body: SignatoryInput, _: object = Depends(require_admin), db: Session = Depends(get_db)) -> dict:
    signer = db.get(Signatory, signatory_id)
    if not signer:
        raise HTTPException(status_code=404, detail="Signatory not found")
    if body.is_default:
        _ensure_default_capacity(db, signatory_id=signatory_id)
    for key, value in body.model_dump().items():
        setattr(signer, key, value)
    db.commit()
    db.refresh(signer)
    return _signatory(signer)


@router.delete("/certificate-signatories/{signatory_id}", status_code=204)
def delete_signatory(signatory_id: int, _: object = Depends(require_admin), db: Session = Depends(get_db)) -> Response:
    signer = db.get(Signatory, signatory_id)
    if not signer:
        raise HTTPException(status_code=404, detail="Signatory not found")
    db.delete(signer)
    db.commit()
    return Response(status_code=204)


# ---------------------------------------------------------------------------
# Certificate branding (partner logos, seal)
# ---------------------------------------------------------------------------

@router.get("/certificate-branding")
def get_branding(_: object = Depends(require_admin), db: Session = Depends(get_db)) -> dict:
    return _branding(db)


@router.put("/certificate-branding")
def save_branding(body: BrandingInput, _: object = Depends(require_admin), db: Session = Depends(get_db)) -> dict:
    item = db.scalar(select(ContentItem).where(ContentItem.kind == "certificate", ContentItem.slug == "branding"))
    payload = body.model_dump()
    if not item:
        item = ContentItem(kind="certificate", slug="branding", payload=payload)
        db.add(item)
    else:
        item.payload = payload
    db.commit()
    db.refresh(item)
    return item.payload


# ---------------------------------------------------------------------------
# Per-certificate design & issuance
# ---------------------------------------------------------------------------

def _load_certificate(db: Session, certificate_id: int) -> Certificate:
    cert = db.scalar(
        select(Certificate)
        .where(Certificate.id == certificate_id)
        .options(selectinload(Certificate.student), selectinload(Certificate.course))
    )
    if not cert:
        raise HTTPException(status_code=404, detail="Certificate not found")
    return cert


def _design_response(cert: Certificate) -> dict:
    return {
        "id": cert.id,
        "credential_id": cert.verification_code if cert.verified else None,
        "verified": cert.verified,
        "revoked": bool(getattr(cert, "revoked", False)),
        "revoked_at": cert.revoked_at.isoformat() if getattr(cert, "revoked_at", None) else None,
        "revocation_reason": getattr(cert, "revocation_reason", "") or "",
        "signatories": cert.signatories,
        "seal_url": cert.seal_url,
    }


@router.put("/certificates/{certificate_id}/design")
def design_certificate(certificate_id: int, body: CertificateDesignInput, _: object = Depends(require_admin), db: Session = Depends(get_db)) -> dict:
    cert = _load_certificate(db, certificate_id)
    cert.signatories = _resolve_signatories(body, db)
    if body.seal_url is not None:
        cert.seal_url = body.seal_url.strip()
    db.commit()
    db.refresh(cert)
    return _design_response(cert)


@router.post("/certificates/{certificate_id}/revoke")
def revoke_certificate(certificate_id: int, body: RevocationInput, _: object = Depends(require_admin), db: Session = Depends(get_db)) -> dict:
    """Revoke (or restore) a certificate. Revoked paid certificates stop verifying."""
    cert = _load_certificate(db, certificate_id)
    cert.revoked = body.revoke
    cert.revoked_at = datetime.now(timezone.utc) if body.revoke else None
    cert.revocation_reason = body.reason if body.revoke else ""
    db.commit()
    db.refresh(cert)
    return _design_response(cert)


@router.post("/enrollments/{enrollment_id}/issue-certificate", status_code=201)
def issue_certificate(enrollment_id: int, body: CertificateDesignInput, _: object = Depends(require_admin), db: Session = Depends(get_db)) -> dict:
    enrollment = db.scalar(
        select(Enrollment)
        .where(Enrollment.id == enrollment_id)
        .options(selectinload(Enrollment.course), selectinload(Enrollment.student), selectinload(Enrollment.progress))
    )
    if not enrollment:
        raise HTTPException(status_code=404, detail="Enrollment not found")
    if not enrollment.progress or enrollment.progress.progress_percent < 100:
        raise HTTPException(status_code=409, detail="Mark the program complete before issuing a certificate")
    signatories = _resolve_signatories(body, db)
    cert = db.scalar(select(Certificate).where(Certificate.enrollment_id == enrollment_id))
    if cert is None:
        course = enrollment.course
        cert = Certificate(
            enrollment_id=enrollment.id,
            student_id=enrollment.student_id,
            course_id=enrollment.course_id,
            verification_code=uuid.uuid4().hex,
            category=course.category or "course",
            description=course.certificate_description or course.description,
            verified=bool(enrollment.amount_paid_cents and enrollment.amount_paid_cents > 0),
            signatories=[],
            seal_url="",
        )
        db.add(cert)
        db.flush()
    cert.signatories = signatories
    if body.seal_url is not None:
        cert.seal_url = body.seal_url.strip()
    elif not cert.seal_url:
        cert.seal_url = _default_seal(db)
    db.commit()
    db.refresh(cert)
    return _design_response(cert)


@router.get("/certificates/{certificate_id}/preview")
def preview_certificate(
    certificate_id: int,
    request: Request,
    format: str = Query(default="svg", pattern="^(svg|png|pdf)$"),
    _: object = Depends(require_admin),
    db: Session = Depends(get_db),
) -> Response:
    cert = _load_certificate(db, certificate_id)
    try:
        rendered = render_certificate(cert, cert.student, cert.course, _branding(db), str(request.base_url), format)
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    mime = {"svg": "image/svg+xml", "png": "image/png", "pdf": "application/pdf"}[format]
    disposition = "attachment" if format != "svg" else "inline"
    headers = {"Content-Disposition": f'{disposition}; filename="ZSA-Certificate-{cert.id}.{format}"'}
    return Response(content=rendered, media_type=mime, headers=headers)


# ---------------------------------------------------------------------------
# Program breakdown (admin)
# ---------------------------------------------------------------------------

@router.get("/certificate-breakdown")
def certificate_breakdown(_: object = Depends(require_admin), db: Session = Depends(get_db)) -> dict:
    """Per-program aggregate counts for the admin Certificates & Program Breakdown panel.

    Returns counts only — never participant names or contact details.
    """
    courses = db.scalars(select(Course).order_by(Course.id)).all()
    enrollments_by_course = dict(
        db.execute(
            select(Enrollment.course_id, func.count(Enrollment.id))
            .where(Enrollment.status == "enrolled")
            .group_by(Enrollment.course_id)
        ).all()
    )
    scholarships_by_course = dict(
        db.execute(
            select(Enrollment.course_id, func.count(Enrollment.id))
            .where(Enrollment.status == "enrolled", Enrollment.aid_amount_cents > 0)
            .group_by(Enrollment.course_id)
        ).all()
    )
    certificates_by_course = dict(
        db.execute(select(Certificate.course_id, func.count(Certificate.id)).group_by(Certificate.course_id)).all()
    )
    verified_by_course = dict(
        db.execute(
            select(Certificate.course_id, func.count(Certificate.id))
            .where(Certificate.verified.is_(True), Certificate.revoked.is_(False))
            .group_by(Certificate.course_id)
        ).all()
    )
    revoked_by_course = dict(
        db.execute(
            select(Certificate.course_id, func.count(Certificate.id))
            .where(Certificate.revoked.is_(True))
            .group_by(Certificate.course_id)
        ).all()
    )
    programs = []
    for course in courses:
        programs.append({
            "course_id": course.id,
            "program": course.title,
            "category": course.category or "course",
            "status": course.status,
            "enrollments": int(enrollments_by_course.get(course.id, 0)),
            "certificates_issued": int(certificates_by_course.get(course.id, 0)),
            "certificates_verified": int(verified_by_course.get(course.id, 0)),
            "certificates_revoked": int(revoked_by_course.get(course.id, 0)),
            "scholarships": int(scholarships_by_course.get(course.id, 0)),
        })
    return {
        "totals": {
            "programs": len(programs),
            "enrollments": int(sum(enrollments_by_course.values())),
            "certificates_issued": int(sum(certificates_by_course.values())),
            "certificates_verified": int(sum(verified_by_course.values())),
            "certificates_revoked": int(sum(revoked_by_course.values())),
            "scholarships": int(sum(scholarships_by_course.values())),
        },
        "programs": programs,
    }


# ---------------------------------------------------------------------------
# Offline / seminar batch issuance
# ---------------------------------------------------------------------------

class BatchAttendee(BaseModel):
    name: str = Field(min_length=2, max_length=160)
    email: str = Field(default="", max_length=320)
    verified: bool = False

    @field_validator("name", "email", mode="before")
    @classmethod
    def _strip(cls, value):
        return value.strip() if isinstance(value, str) else value


class BatchIssueInput(BaseModel):
    course_id: int
    attendees: list[BatchAttendee] = Field(default_factory=list, max_length=200)
    signatory_ids: list[int] = Field(default_factory=list, max_length=MAX_SIGNATORIES)
    guest_signers: list[SignatoryInput] = Field(default_factory=list, max_length=MAX_SIGNATORIES)
    verified: bool = False
    seal_url: str | None = Field(default=None, max_length=500)


def _offline_email(name: str) -> str:
    slug = "".join(ch for ch in name.lower() if ch.isalnum())[:24] or "attendee"
    return f"offline-{slug}-{uuid.uuid4().hex[:8]}@offline.zsa.local"


@router.post("/certificates/batch-issue")
def batch_issue_certificates(body: BatchIssueInput, _: object = Depends(require_admin), db: Session = Depends(get_db)) -> dict:
    """Issue certificates to an offline/seminar attendee list.

    Each attendee is matched by email when provided (otherwise a private
    placeholder account is created), enrolled in the selected program with
    progress at 100%, and issued a certificate using the supplied/default
    signatories. ``verified`` marks the batch as paid/verified (QR + credential
    ID on the certificate).
    """
    course = db.get(Course, body.course_id)
    if not course:
        raise HTTPException(status_code=404, detail="Program not found")
    if not body.attendees:
        raise HTTPException(status_code=422, detail="Add at least one attendee")
    signatories = _resolve_signatories(
        CertificateDesignInput(signatory_ids=body.signatory_ids, guest_signers=body.guest_signers, seal_url=body.seal_url),
        db,
    )
    if not signatories:
        default_signers = db.scalars(select(Signatory).where(Signatory.is_default.is_(True)).order_by(Signatory.id).limit(MAX_SIGNATORIES)).all()
        signatories = [_snapshot(s) for s in default_signers]
    seal_url = (body.seal_url if body.seal_url is not None else _default_seal(db)).strip()
    description = course.certificate_description or course.description

    results = []
    issued = 0
    for attendee in body.attendees:
        email = (attendee.email or "").strip().lower()
        if email and "@" not in email:
            results.append({"name": attendee.name, "email": email, "status": "error", "detail": "Invalid email"})
            continue
        if not email:
            email = _offline_email(attendee.name)
        student = db.scalar(select(StudentUser).where(StudentUser.email == email))
        if student is None:
            # Placeholder password hash; offline attendees are not given a login.
            student = StudentUser(full_name=attendee.name, email=email, password_hash="!offline")
            db.add(student)
            db.flush()
        enrollment = db.scalar(
            select(Enrollment).where(Enrollment.student_id == student.id, Enrollment.course_id == course.id)
        )
        if enrollment is None:
            enrollment = Enrollment(
                student_id=student.id,
                course_id=course.id,
                status="enrolled",
                payment_status="mock_paid" if (attendee.verified or body.verified) else "free",
                amount_paid_cents=1 if (attendee.verified or body.verified) else 0,
            )
            db.add(enrollment)
            db.flush()
        if enrollment.progress is None:
            enrollment.progress = CourseProgress(progress_percent=100, completed_at=datetime.now(timezone.utc))
        else:
            enrollment.progress.progress_percent = 100
            enrollment.progress.completed_at = enrollment.progress.completed_at or datetime.now(timezone.utc)
        cert = db.scalar(select(Certificate).where(Certificate.enrollment_id == enrollment.id))
        is_verified = bool(attendee.verified or body.verified)
        if cert is None:
            cert = Certificate(
                enrollment_id=enrollment.id,
                student_id=student.id,
                course_id=course.id,
                verification_code=uuid.uuid4().hex,
                category=course.category or "course",
                description=description,
                verified=is_verified,
                signatories=signatories,
                seal_url=seal_url,
            )
            db.add(cert)
            db.flush()
        else:
            if not cert.signatories:
                cert.signatories = signatories
            if not cert.seal_url:
                cert.seal_url = seal_url
        issued += 1
        results.append({
            "name": attendee.name,
            "email": email,
            "enrollment_id": enrollment.id,
            "certificate_id": cert.id,
            "credential_id": cert.verification_code if cert.verified and not cert.revoked else None,
            "verified": cert.verified,
            "status": "issued",
        })
    db.commit()
    return {"course_id": course.id, "program": course.title, "issued": issued, "results": results}
