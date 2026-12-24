import re

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import FileResponse, HTMLResponse, PlainTextResponse, Response
from fastapi.templating import Jinja2Templates

from app.settings import settings

router = APIRouter()
templates = Jinja2Templates(directory=str(settings.templates_dir))
SITE = "https://www.zunsynthesisacademy.me"
PUBLIC_PAGES = ("/", "/seminars/layer-farming-excellence", "/partners/pranimedix", "/statistics", "/verify", "/community", "/privacy", "/terms")


@router.get("/robots.txt", include_in_schema=False)
async def robots() -> PlainTextResponse:
    return PlainTextResponse(f"User-agent: *\nDisallow: /admin\nDisallow: /api/\nSitemap: {SITE}/sitemap.xml\n")


@router.get("/sitemap.xml", include_in_schema=False)
async def sitemap() -> Response:
    urls = "".join(f"<url><loc>{SITE}{path}</loc></url>" for path in PUBLIC_PAGES)
    return Response(
        f'<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">{urls}</urlset>',
        media_type="application/xml",
    )


@router.get("/", response_class=HTMLResponse, include_in_schema=False)
@router.get("/index.html", response_class=HTMLResponse, include_in_schema=False)
async def home(request: Request) -> HTMLResponse:
    return templates.TemplateResponse(
        request=request,
        name="index.html",
        context={},
    )


@router.get("/statistics", response_class=HTMLResponse)
@router.get("/statistics.html", response_class=HTMLResponse, include_in_schema=False)
async def statistics(request: Request) -> HTMLResponse:
    return templates.TemplateResponse(request=request, name="statistics.html", context={})


@router.get("/admin.html", response_class=HTMLResponse, include_in_schema=False)
async def admin_html(request: Request) -> HTMLResponse:
    return templates.TemplateResponse(request=request, name="admin.html", context={})


@router.get("/verify", include_in_schema=False)
@router.get("/verify.html", include_in_schema=False)
async def verify_page() -> FileResponse:
    return FileResponse(settings.static_dir / "verify.html")


@router.get("/privacy", include_in_schema=False)
@router.get("/privacy.html", include_in_schema=False)
async def privacy_page() -> FileResponse:
    return FileResponse(settings.static_dir / "privacy.html")


@router.get("/terms", include_in_schema=False)
@router.get("/terms.html", include_in_schema=False)
async def terms_page() -> FileResponse:
    return FileResponse(settings.static_dir / "terms.html")


@router.get("/community", include_in_schema=False)
async def community_page() -> FileResponse:
    return FileResponse(settings.static_dir / "community.html")


@router.get("/community.html", include_in_schema=False)
async def community_html() -> FileResponse:
    return FileResponse(settings.static_dir / "community.html")


@router.get("/category", include_in_schema=False)
async def category_page() -> FileResponse:
    return FileResponse(settings.static_dir / "category.html")


@router.get("/category.html", include_in_schema=False)
async def category_html() -> FileResponse:
    return FileResponse(settings.static_dir / "category.html")


@router.get("/seminars/layer-farming-excellence", include_in_schema=False)
@router.get("/layer-farming-excellence.html", include_in_schema=False)
async def layer_farming_seminar_page() -> FileResponse:
    return FileResponse(settings.static_dir / "layer-farming-excellence.html")


@router.get("/partners/pranimedix", include_in_schema=False)
@router.get("/pranimedix.html", include_in_schema=False)
async def pranimedix_page() -> FileResponse:
    return FileResponse(settings.static_dir / "pranimedix.html")


@router.get("/partners/{slug}", include_in_schema=False)
async def partner_page(slug: str) -> FileResponse:
    """Any other partner; zsa-partners.js fills the page from Admin > Partners."""
    if not re.fullmatch(r"[a-z0-9]+(-[a-z0-9]+)*", slug) or len(slug) > 60:
        raise HTTPException(status_code=404)
    return FileResponse(settings.static_dir / "partner.html")
