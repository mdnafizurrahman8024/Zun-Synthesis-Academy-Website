from collections.abc import Generator
import shutil
from datetime import datetime, timezone
from pathlib import Path

from sqlalchemy import create_engine, event, inspect, select
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.settings import settings


class Base(DeclarativeBase):
    pass


engine = create_engine(
    settings.database_url,
    connect_args={"check_same_thread": False} if settings.database_url.startswith("sqlite") else {},
)
if settings.database_url.startswith("sqlite"):
    @event.listens_for(engine, "connect")
    def _enable_sqlite_foreign_keys(connection, _record) -> None:
        cursor = connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()

SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


def get_db() -> Generator[Session, None, None]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def backup_sqlite_database(reason: str = "pre-migration") -> Path | None:
    """Make a timestamped copy of the SQLite database before schema changes.

    Returns the backup path (or ``None`` for non-SQLite URLs / missing file).
    Backups are written next to the database as ``<name>.backup-<UTC>.db``.
    """
    url = settings.database_url
    if not url.startswith("sqlite"):
        return None
    raw_path = url.split("///", 1)[-1].split("?", 1)[0]
    if not raw_path or raw_path == ":memory:":
        return None
    source = Path(raw_path)
    if not source.is_file() or source.stat().st_size == 0:
        return None
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
    backup_dir = settings.backup_dir
    backup_dir.mkdir(parents=True, exist_ok=True)
    target = backup_dir / f"{source.stem}.{reason}-{stamp}{source.suffix}"
    shutil.copy2(source, target)
    return target


def _needs_column_migration(inspector) -> bool:
    """True when any additive column migration below would change the schema."""
    expected = {
        "admin_users": {"role", "is_active"},
        "courses": {"regular_price_cents", "offer_price_cents", "discount_badge_text", "category", "certificate_description"},
        "certificates": {"category", "description", "verified", "signatories", "seal_url", "revoked", "revoked_at", "revocation_reason"},
    }
    existing = set(inspector.get_table_names())
    for table, columns in expected.items():
        if table not in existing:
            continue
        present = {column["name"] for column in inspector.get_columns(table)}
        if columns - present:
            return True
    return False


def init_db() -> None:
    from app.models import AdminUser, Certificate, ContentItem, Course, CourseProgress, Enrollment, FinancialAidRequest, PaymentHistory, Signatory, StudentUser, UserProfile, VisitEvent  # noqa: F401

    Base.metadata.create_all(bind=engine)
    inspector = inspect(engine)
    tables = set(inspector.get_table_names())
    dialect = engine.dialect.name
    bool_default = "TRUE" if dialect == "postgresql" else "1"
    # Snapshot an existing SQLite database only when an additive migration is
    # actually needed, so routine restarts do not pile up backup files.
    if dialect == "sqlite" and tables and _needs_column_migration(inspector):
        try:
            backup_sqlite_database("pre-migration")
        except OSError:
            pass
    with engine.begin() as connection:
        if "admin_users" in tables:
            admin_columns = {column["name"] for column in inspect(connection).get_columns("admin_users")}
            if "role" not in admin_columns:
                connection.exec_driver_sql("ALTER TABLE admin_users ADD COLUMN role VARCHAR(20) NOT NULL DEFAULT 'admin'")
            if "is_active" not in admin_columns:
                connection.exec_driver_sql(f"ALTER TABLE admin_users ADD COLUMN is_active BOOLEAN NOT NULL DEFAULT {bool_default}")
        if "courses" in tables:
            course_columns = {column["name"] for column in inspect(connection).get_columns("courses")}
            if "regular_price_cents" not in course_columns:
                connection.exec_driver_sql("ALTER TABLE courses ADD COLUMN regular_price_cents INTEGER NOT NULL DEFAULT 0")
            if "offer_price_cents" not in course_columns:
                connection.exec_driver_sql("ALTER TABLE courses ADD COLUMN offer_price_cents INTEGER NULL")
            if "discount_badge_text" not in course_columns:
                connection.exec_driver_sql("ALTER TABLE courses ADD COLUMN discount_badge_text VARCHAR(60) NOT NULL DEFAULT ''")
            if "category" not in course_columns:
                connection.exec_driver_sql("ALTER TABLE courses ADD COLUMN category VARCHAR(20) NOT NULL DEFAULT 'course'")
            if "certificate_description" not in course_columns:
                connection.exec_driver_sql("ALTER TABLE courses ADD COLUMN certificate_description TEXT NOT NULL DEFAULT ''")
            connection.exec_driver_sql("UPDATE courses SET regular_price_cents = price_cents WHERE regular_price_cents = 0 AND price_cents > 0")
        if "certificates" in tables:
            certificate_columns = {column["name"] for column in inspect(connection).get_columns("certificates")}
            if "category" not in certificate_columns:
                connection.exec_driver_sql("ALTER TABLE certificates ADD COLUMN category VARCHAR(20) NOT NULL DEFAULT 'course'")
            if "description" not in certificate_columns:
                connection.exec_driver_sql("ALTER TABLE certificates ADD COLUMN description TEXT NOT NULL DEFAULT ''")
            if "verified" not in certificate_columns:
                connection.exec_driver_sql("ALTER TABLE certificates ADD COLUMN verified BOOLEAN NOT NULL DEFAULT 0")
            if "signatories" not in certificate_columns:
                connection.exec_driver_sql("ALTER TABLE certificates ADD COLUMN signatories JSON NOT NULL DEFAULT '[]'")
            if "seal_url" not in certificate_columns:
                connection.exec_driver_sql("ALTER TABLE certificates ADD COLUMN seal_url VARCHAR(500) NOT NULL DEFAULT ''")
            if "revoked" not in certificate_columns:
                connection.exec_driver_sql("ALTER TABLE certificates ADD COLUMN revoked BOOLEAN NOT NULL DEFAULT 0")
            if "revoked_at" not in certificate_columns:
                connection.exec_driver_sql("ALTER TABLE certificates ADD COLUMN revoked_at DATETIME NULL")
            if "revocation_reason" not in certificate_columns:
                connection.exec_driver_sql("ALTER TABLE certificates ADD COLUMN revocation_reason VARCHAR(300) NOT NULL DEFAULT ''")

    with SessionLocal() as db:
        has_super_admin = db.scalar(select(AdminUser.id).where(AdminUser.role == "super_admin").limit(1))
        if has_super_admin is None:
            first_admin = db.scalar(select(AdminUser).order_by(AdminUser.id).limit(1))
            if first_admin:
                first_admin.role = "super_admin"
                first_admin.is_active = True
                db.commit()
