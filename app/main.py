from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles
from starlette.middleware.httpsredirect import HTTPSRedirectMiddleware
from starlette.middleware.trustedhost import TrustedHostMiddleware
from contextlib import asynccontextmanager
import mimetypes

from app.database import init_db
from app.http_guard import HttpGuard
from app.routes.api import router as api_router
from app.routes.admin import router as admin_page_router
from app.routes.admin_users import router as admin_users_router
from app.routes.courses import router as courses_router
from app.routes.certificates import router as certificate_admin_router
from app.routes.bulk_certificates import router as bulk_certificates_router
from app.routes.payments import router as payments_router
from app.routes.announcements import router as announcements_router
from app.routes.pages import router as pages_router
from app.routes.students import router as students_router
from app.routes.media import router as media_router
from app.routes.student_dashboard import public_router as certificate_public_router
from app.routes.student_dashboard import router as student_dashboard_router
from app.services.default_content import seed_default_content
from app.settings import settings

mimetypes.add_type("image/webp", ".webp")  # not in every Python's own list


@asynccontextmanager
async def lifespan(_: FastAPI):
    if not settings.is_serverless and len(settings.jwt_secret) < 32:
        raise RuntimeError("Set JWT_SECRET to a random value of at least 32 characters before starting the server.")
    try:
        init_db()
        from app.database import SessionLocal

        with SessionLocal() as db:
            seed_default_content(db)
    except Exception:
        if not settings.is_serverless:
            raise
    yield


# The interactive API list is for development only.
app = FastAPI(
    title=settings.app_name,
    lifespan=lifespan,
    docs_url="/docs" if settings.expose_api_docs else None,
    redoc_url=None,
    openapi_url="/openapi.json" if settings.expose_api_docs else None,
)
if settings.allowed_hosts != ["*"]:
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=settings.allowed_hosts)
if settings.force_https:
    app.add_middleware(HTTPSRedirectMiddleware)
app.add_middleware(HttpGuard)  # added last, so it wraps every answer, redirects included
app.include_router(pages_router)
app.include_router(admin_page_router)
app.include_router(api_router)
app.include_router(admin_users_router)
app.include_router(media_router)
app.include_router(courses_router)
app.include_router(certificate_admin_router)
app.include_router(bulk_certificates_router)
app.include_router(payments_router)
app.include_router(announcements_router)
app.include_router(students_router)
app.include_router(student_dashboard_router)
app.include_router(certificate_public_router)

# Keep these mounts last so they do not intercept application routes.
try:
    settings.media_dir.mkdir(parents=True, exist_ok=True)
except OSError:
    pass
if settings.media_dir.is_dir():
    app.mount("/uploads", StaticFiles(directory=settings.media_dir), name="uploads")
if settings.static_dir.is_dir():
    app.mount("/", StaticFiles(directory=settings.static_dir), name="site-static")
