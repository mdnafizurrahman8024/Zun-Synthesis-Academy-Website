from html import escape

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.responses import HTMLResponse
from fastapi.templating import Jinja2Templates
from sqlalchemy import or_, select
from sqlalchemy.orm import Session, selectinload

from app.database import get_db
from app.models import Certificate, ContentItem, Enrollment, FinancialAidRequest, PaymentHistory, StudentUser, UserProfile
from app.schemas.courses import UserProfileUpdate
from app.security import require_student
from app.services.certificate import CATEGORY_BENGALI, CATEGORY_LABELS, render_certificate
from app.settings import settings

router = APIRouter(prefix="/api/students/me", tags=["student dashboard"])
public_router = APIRouter(tags=["certificate verification"])
templates = Jinja2Templates(directory=str(settings.templates_dir))


@router.get("/dashboard")
def dashboard(student: StudentUser = Depends(require_student), db: Session = Depends(get_db)) -> dict:
    if student.profile is None:
        student.profile = UserProfile()
        db.commit()
        db.refresh(student)
    enrollments = db.scalars(
        select(Enrollment)
        .where(Enrollment.student_id == student.id)
        .options(selectinload(Enrollment.course), selectinload(Enrollment.progress))
        .order_by(Enrollment.created_at.desc())
    ).all()
    payments = db.scalars(
        select(PaymentHistory)
        .where(PaymentHistory.student_id == student.id)
        .options(selectinload(PaymentHistory.course))
        .order_by(PaymentHistory.created_at.desc())
    ).all()
    # Only certificates bound to the authenticated learner account are shown.
    # Email matching is safe here because the email comes from the verified JWT
    # subject's database row (not from a caller-controlled query parameter).
    certificates = db.scalars(
        select(Certificate)
        .join(Certificate.student)
        .where(
            or_(
                Certificate.student_id == student.id,
                StudentUser.email == student.email,
            )
        )
        .options(selectinload(Certificate.course), selectinload(Certificate.student))
        .order_by(Certificate.issued_at.desc())
    ).unique().all()
    aid_requests = db.scalars(
        select(FinancialAidRequest)
        .where(FinancialAidRequest.student_id == student.id)
        .options(selectinload(FinancialAidRequest.course))
        .order_by(FinancialAidRequest.created_at.desc())
    ).all()
    return {
        "student": {"id": student.id, "full_name": student.full_name, "email": student.email},
        "profile": {"bio": student.profile.bio, "program_interest": student.profile.program_interest, "timezone": student.profile.timezone},
        "courses": [
            {
                "enrollment_id": item.id,
                "course": {"id": item.course.id, "title": item.course.title, "slug": item.course.slug, "status": item.course.status, "schedule": item.course.schedule},
                "progress_percent": item.progress.progress_percent if item.progress else 0,
                "completed": bool(item.progress and item.progress.progress_percent >= 100),
                "enrolled_at": item.created_at.isoformat(),
            }
            for item in enrollments
        ],
        "payments": [
            {
                "id": item.id,
                "course_title": item.course.title,
                "invoice_number": item.invoice_number,
                "amount_cents": item.amount_cents,
                "currency": item.currency,
                "status": item.status,
                "created_at": item.created_at.isoformat(),
                "paid_at": item.paid_at.isoformat() if item.paid_at else None,
            }
            for item in payments
        ],
        "certificates": [
            {
                "id": item.id,
                "course_title": item.course.title,
                "category": item.category,
                "verified": item.verified,
                "revoked": bool(getattr(item, "revoked", False)),
                "verification_code": item.verification_code,
                "credential_id": item.verification_code if item.verified else None,
                "issued_at": item.issued_at.isoformat(),
                "verify_url": f"/verify.html?id={item.verification_code}" if item.verified and not getattr(item, "revoked", False) else None,
            }
            for item in certificates
        ],
        "financial_aid": [
            {
                "id": item.id,
                "course_title": item.course.title,
                "requested_amount_cents": item.requested_amount_cents,
                "status": item.status,
                "review_note": item.review_note,
                "created_at": item.created_at.isoformat(),
            }
            for item in aid_requests
        ],
    }


@router.patch("/profile")
def update_profile(
    body: UserProfileUpdate,
    student: StudentUser = Depends(require_student),
    db: Session = Depends(get_db),
) -> dict:
    profile = student.profile
    if profile is None:
        profile = UserProfile(student_id=student.id)
        db.add(profile)
    for field, value in body.model_dump(exclude_unset=True).items():
        setattr(profile, field, value)
    db.commit()
    return {"bio": profile.bio, "program_interest": profile.program_interest, "timezone": profile.timezone}


@router.get("/payments/{payment_id}/invoice")
def download_invoice(
    payment_id: int,
    student: StudentUser = Depends(require_student),
    db: Session = Depends(get_db),
) -> Response:
    payment = db.scalar(
        select(PaymentHistory)
        .where(PaymentHistory.id == payment_id, PaymentHistory.student_id == student.id)
        .options(selectinload(PaymentHistory.course))
    )
    if not payment:
        raise HTTPException(status_code=404, detail="Invoice not found")
    invoice_html = f"""<!doctype html><html><head><meta charset="utf-8"><title>Invoice {escape(payment.invoice_number)}</title>
    <style>body{{font:16px Arial,sans-serif;max-width:760px;margin:48px auto;padding:24px;color:#172033}}header{{border-bottom:3px solid #0ea5e9;padding-bottom:20px}}table{{width:100%;border-collapse:collapse;margin-top:32px}}td,th{{padding:14px;border-bottom:1px solid #ddd;text-align:left}}.total{{font-size:1.3rem;font-weight:bold}}</style></head><body>
    <header><h1>Zun Synthesis Academy</h1><p>Payment invoice</p></header><p><strong>Invoice:</strong> {escape(payment.invoice_number)}</p>
    <p><strong>Student:</strong> {escape(student.full_name)} · {escape(student.email)}</p><p><strong>Date:</strong> {escape(payment.created_at.isoformat())}</p>
    <table><tr><th>Course</th><th>Status</th><th>Amount</th></tr><tr><td>{escape(payment.course.title)}</td><td>{escape(payment.status)}</td><td>{escape(payment.currency)} {payment.amount_cents / 100:.2f}</td></tr></table>
    <p class="total">Total: {escape(payment.currency)} {payment.amount_cents / 100:.2f}</p><p>This is an account invoice record. Mock payments are not proof of a real payment.</p></body></html>"""
    return HTMLResponse(
        invoice_html,
        headers={"Content-Disposition": f'attachment; filename="{payment.invoice_number}.html"'},
    )


@router.get("/certificates/{certificate_id}/download")
def download_certificate(
    certificate_id: int,
    request: Request,
    format: str = Query(default="svg", pattern="^(svg|png|pdf)$"),
    student: StudentUser = Depends(require_student),
    db: Session = Depends(get_db),
) -> Response:
    certificate = db.scalar(
        select(Certificate)
        .join(Certificate.student)
        .where(
            Certificate.id == certificate_id,
            or_(Certificate.student_id == student.id, StudentUser.email == student.email),
        )
        .options(selectinload(Certificate.course), selectinload(Certificate.student))
    )
    if not certificate:
        raise HTTPException(status_code=404, detail="Certificate not found")
    branding = db.scalar(select(ContentItem).where(ContentItem.kind == "certificate", ContentItem.slug == "branding"))
    try:
        rendered = render_certificate(certificate, student, certificate.course, branding.payload if branding else {}, str(request.base_url), format)
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    mime = {"svg": "image/svg+xml", "png": "image/png", "pdf": "application/pdf"}[format]
    return Response(
        content=rendered,
        media_type=mime,
        headers={"Content-Disposition": f'attachment; filename="ZSA-Certificate-{certificate.id}.{format}"'},
    )


@public_router.get("/verify/{verification_code}", response_class=HTMLResponse)
@public_router.get("/api/certificates/{verification_code}", response_class=HTMLResponse, include_in_schema=False)
def verify_certificate(verification_code: str, request: Request, db: Session = Depends(get_db)) -> HTMLResponse:
    certificate = db.scalar(
        select(Certificate)
        .where(Certificate.verification_code == verification_code)
        .options(selectinload(Certificate.student), selectinload(Certificate.course))
    )
    context = {"request": request, "verified": False, "revoked": False, "credential_id": verification_code}
    if certificate is not None and getattr(certificate, "revoked", False):
        # A revoked credential is reported as revoked (and never as valid).
        context["revoked"] = True
        context["revocation_reason"] = getattr(certificate, "revocation_reason", "") or ""
    verified = bool(certificate and certificate.verified and not context["revoked"])
    if verified:
        category = (certificate.category or "course").lower()
        # Only public, non-sensitive fields are exposed on the verification page:
        # recipient name, category, program title, issue date and signatories.
        signatories = []
        for signer in (certificate.signatories or []):
            if not isinstance(signer, dict):
                continue
            entry = {
                "name": str(signer.get("name") or "").strip(),
                "title": str(signer.get("title") or "").strip(),
                "signature_url": str(signer.get("signature_url") or "").strip(),
                "signature_text": str(signer.get("signature_text") or "").strip(),
            }
            if entry["name"] or entry["signature_url"]:
                signatories.append(entry)
        context.update({
            "verified": True,
            "recipient_name": certificate.student.full_name if certificate.student else "",
            "program_title": certificate.course.title if certificate.course else "",
            "category": category,
            "category_bn": CATEGORY_BENGALI.get(category, category.title()),
            "category_en": (CATEGORY_LABELS.get(category, category) or category).title(),
            "issue_date": certificate.issued_at.strftime("%d %B %Y") if certificate.issued_at else "",
            "signatories": signatories[:3],
            "credential_id": certificate.verification_code,
        })
    response = templates.TemplateResponse(request=request, name="verify.html", context=context)
    if not verified:
        response.status_code = 404
    response.headers["Cache-Control"] = "no-store"
    return response
