from fastapi import APIRouter, Request
from fastapi.responses import FileResponse, HTMLResponse
from fastapi.templating import Jinja2Templates

from app.settings import settings

router = APIRouter()
templates = Jinja2Templates(directory=str(settings.templates_dir))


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
