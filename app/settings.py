from pathlib import Path
import os
import secrets


PROJECT_ROOT = Path(__file__).resolve().parent.parent


def _load_dotenv(path: Path) -> None:
    """Load ``KEY=VALUE`` lines from a .env file (zero-dependency).

    Existing process environment variables always win, so hosting-provider
    config overrides the file. Quoted values are unquoted and ``#`` comments
    (whole-line or trailing after whitespace) are ignored.
    """
    if not path.is_file():
        return
    try:
        lines = path.read_text(encoding="utf-8-sig").splitlines()
    except OSError:
        return
    for raw in lines:
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("export "):
            line = line[len("export "):].strip()
        if "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip()
        if not key:
            continue
        if len(value) >= 2 and value[0] == value[-1] and value[0] in {"'", '"'}:
            value = value[1:-1]
        elif " #" in value:
            value = value.split(" #", 1)[0].rstrip()
        os.environ.setdefault(key, value)


_load_dotenv(PROJECT_ROOT / ".env")


class Settings:
    app_name = "Zun Synthesis Academy"
    templates_dir = PROJECT_ROOT / "app" / "templates"
    static_dir = PROJECT_ROOT / "app" / "static"
    media_dir = Path(os.getenv("MEDIA_UPLOAD_DIR", str(static_dir / "uploads"))).resolve()
    allowed_hosts = [host.strip() for host in os.getenv("ALLOWED_HOSTS", "*").split(",") if host.strip()] or ["*"]
    force_https = os.getenv("FORCE_HTTPS", "false").lower() in {"1", "true", "yes"}
    database_url = os.getenv("DATABASE_URL", f"sqlite:///{(PROJECT_ROOT / 'academy.db').as_posix()}")
    # Directory for automatic pre-migration SQLite backups (and manual backups).
    backup_dir = Path(os.getenv("BACKUP_DIR", str(PROJECT_ROOT / "backups"))).resolve()
    jwt_secret = os.getenv("JWT_SECRET") or secrets.token_urlsafe(48)
    jwt_algorithm = "HS256"
    jwt_expire_minutes = int(os.getenv("JWT_EXPIRE_MINUTES", "30"))
    # Optional explicit path to a Chrome/Chromium/Edge binary used to rasterise
    # certificate SVG into PNG/PDF. Auto-detected when unset.
    chromium_path = os.getenv("CHROMIUM_PATH", "")


settings = Settings()
