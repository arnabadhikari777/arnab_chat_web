"""Central configuration. Every value comes from the environment (.env).

To change a limit or a folder name, edit ".env" -- never this file.
"""
import os
from pathlib import Path

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")


# ---- small parsers -------------------------------------------------------
def env_str(name: str, default: str = "") -> str:
    value = os.getenv(name)
    return default if value is None or value.strip() == "" else value.strip()


def env_int(name: str, default: int) -> int:
    try:
        return int(env_str(name, str(default)))
    except ValueError:
        return default


def env_bool(name: str, default: bool = False) -> bool:
    return env_str(name, "1" if default else "0").lower() in {"1", "true", "yes", "on"}


def env_mb(name: str, default_mb: int) -> int:
    """Read a size in MB and return bytes."""
    return env_int(name, default_mb) * 1024 * 1024


def env_list(name: str, default: str = "") -> list[str]:
    """Comma-separated list -> clean lowercase list (no dots, no blanks)."""
    raw = env_str(name, default)
    return [item.strip().lower().lstrip(".") for item in raw.split(",") if item.strip()]


def _default_db_url() -> str:
    return "sqlite:///" + str(BASE_DIR / "instance" / "chat.db")


def _absolute_sqlite_url(url: str) -> str:
    """A relative sqlite path ("sqlite:///instance/chat.db") is resolved against the working directory, which
    is NOT the project folder on PythonAnywhere: the app would quietly open a brand-new EMPTY database.
    Resolve it against the project folder instead. In-memory and absolute paths are left alone."""
    prefix = "sqlite:///"
    if not url.startswith(prefix):
        return url
    raw, sep, query = url[len(prefix):].partition("?")
    if not raw or raw == ":memory:" or raw.startswith("/") or (len(raw) > 1 and raw[1] == ":"):
        return url
    return prefix + str((BASE_DIR / raw).resolve()) + (sep + query if sep else "")


class Config:
    # ---- app ----
    APP_NAME = env_str("APP_NAME", "Goppo")
    APP_ENV = env_str("APP_ENV", "development")
    SECRET_KEY = env_str("SECRET_KEY")
    LOG_LEVEL = env_str("LOG_LEVEL", "INFO").upper()
    DEFAULT_LANGUAGE = env_str("DEFAULT_LANGUAGE", "en")
    SUPPORTED_LANGUAGES = env_list("SUPPORTED_LANGUAGES", "en,bn")

    # ---- database ----
    SQLALCHEMY_DATABASE_URI = _absolute_sqlite_url(env_str("DATABASE_URL", _default_db_url()))
    SQLALCHEMY_TRACK_MODIFICATIONS = False
    # When a SQLite database is behind the code (a missed `flask db upgrade`), back it up and apply the additive migration at start-up.
    AUTO_DB_UPGRADE = env_bool("AUTO_DB_UPGRADE", True)

    # ---- sessions & cookies ----
    PERMANENT_SESSION_LIFETIME = env_int("SESSION_LIFETIME_DAYS", 14) * 24 * 3600
    SESSION_COOKIE_HTTPONLY = True
    SESSION_COOKIE_SAMESITE = "Lax"
    SESSION_COOKIE_SECURE = env_bool("SESSION_COOKIE_SECURE", APP_ENV == "production")
    REMEMBER_COOKIE_HTTPONLY = True
    REMEMBER_COOKIE_SECURE = APP_ENV == "production"
    WTF_CSRF_TIME_LIMIT = None  # token lives as long as the session

    # ---- admins ----
    ADMIN_EMAILS = frozenset(env_list("ADMIN_EMAILS"))

    # ---- mail / OTP ----
    MAIL_SERVER = env_str("MAIL_SERVER", "smtp.gmail.com")
    MAIL_PORT = env_int("MAIL_PORT", 587)
    MAIL_USERNAME = env_str("MAIL_USERNAME")
    MAIL_PASSWORD = env_str("MAIL_PASSWORD")
    MAIL_FROM_NAME = env_str("MAIL_FROM_NAME", APP_NAME)
    # smtp (default) | sendgrid | mailgun | brevo | resend. The last four use HTTPS, which is the
    # only kind of outgoing connection PythonAnywhere Free reliably allows (see docs/DEPLOY_PYTHONANYWHERE.md).
    MAIL_PROVIDER = env_str("MAIL_PROVIDER", "smtp").lower()
    MAIL_API_KEY = env_str("MAIL_API_KEY")
    MAIL_API_DOMAIN = env_str("MAIL_API_DOMAIN")          # Mailgun sending domain only
    MAIL_FROM_ADDRESS = env_str("MAIL_FROM_ADDRESS")      # defaults to MAIL_USERNAME
    MAIL_TIMEOUT_SECONDS = env_int("MAIL_TIMEOUT_SECONDS", 15)
    OTP_LENGTH = env_int("OTP_LENGTH", 6)
    OTP_EXPIRY_MINUTES = env_int("OTP_EXPIRY_MINUTES", 10)
    OTP_RESEND_COOLDOWN_SECONDS = env_int("OTP_RESEND_COOLDOWN_SECONDS", 60)
    OTP_MAX_ATTEMPTS = env_int("OTP_MAX_ATTEMPTS", 5)
    OTP_MAX_SENDS_PER_HOUR = env_int("OTP_MAX_SENDS_PER_HOUR", 5)
    # Local testing only: print emails to the console instead of sending.
    # Ignored unless APP_ENV=development.
    MAIL_DEV_CONSOLE = env_bool("MAIL_DEV_CONSOLE", False)
    # Unverified sign-ups older than this are removed so names/emails are not blocked forever.
    UNVERIFIED_ACCOUNT_TTL_MINUTES = env_int("UNVERIFIED_ACCOUNT_TTL_MINUTES", 60)

    # ---- cloudinary ----
    CLOUDINARY_CLOUD_NAME = env_str("CLOUDINARY_CLOUD_NAME")
    CLOUDINARY_API_KEY = env_str("CLOUDINARY_API_KEY")
    CLOUDINARY_API_SECRET = env_str("CLOUDINARY_API_SECRET")
    MESSAGE_MAX_CHARS = env_int("MESSAGE_MAX_CHARS", 4000)
    MAX_VOICE_SECONDS = env_int("MAX_VOICE_SECONDS", 300)
    CHAT_PAGE_SIZE = env_int("CHAT_PAGE_SIZE", 30)
    PASSWORD_HASH_METHOD = env_str("PASSWORD_HASH_METHOD", "") or None  # None = Werkzeug default
    CLOUDINARY_FOLDERS = {
        "avatar": env_str("CLOUDINARY_FOLDER_AVATARS", "goppo/avatars"),
        "cover": env_str("CLOUDINARY_FOLDER_COVERS", "goppo/covers"),
        "image": env_str("CLOUDINARY_FOLDER_CHAT_IMAGES", "goppo/chat/images"),
        "video": env_str("CLOUDINARY_FOLDER_CHAT_VIDEOS", "goppo/chat/videos"),
        "voice": env_str("CLOUDINARY_FOLDER_CHAT_VOICE", "goppo/chat/voice"),
        "document": env_str("CLOUDINARY_FOLDER_CHAT_FILES", "goppo/chat/files"),
        "file": env_str("CLOUDINARY_FOLDER_CHAT_OTHER", "goppo/chat/other"),
    }

    # ---- upload rules (size in bytes, extensions without dots) ----
    UPLOAD_MAX_BYTES = {
        "image": env_mb("MAX_IMAGE_MB", 5),
        "video": env_mb("MAX_VIDEO_MB", 25),
        "document": env_mb("MAX_DOCUMENT_MB", 10),
        "voice": env_mb("MAX_VOICE_MB", 5),
        "file": env_mb("MAX_FILE_MB", 10),
    }
    UPLOAD_ALLOWED_EXTENSIONS = {
        "image": env_list("ALLOWED_IMAGE_EXTENSIONS", "jpg,jpeg,png,webp,gif"),
        "video": env_list("ALLOWED_VIDEO_EXTENSIONS", "mp4,mov,webm"),
        "document": env_list(
            "ALLOWED_DOCUMENT_EXTENSIONS", "pdf,doc,docx,xls,xlsx,ppt,pptx,txt"
        ),
        "voice": env_list("ALLOWED_VOICE_EXTENSIONS", "webm,ogg,mp3,m4a,wav"),
        "file": env_list("ALLOWED_FILE_EXTENSIONS", "zip,rar,7z,csv"),
    }
    # Flask rejects bigger request bodies before our code even runs.
    MAX_CONTENT_LENGTH = max(UPLOAD_MAX_BYTES.values()) + 1024 * 1024

    # ---- real-time ----
    REALTIME_MODE = env_str("REALTIME_MODE", "polling")
    POLL_INTERVAL_ACTIVE_MS = env_int("POLL_INTERVAL_ACTIVE_MS", 2500)
    POLL_INTERVAL_IDLE_MS = env_int("POLL_INTERVAL_IDLE_MS", 12000)
    # A person counts as online if seen within PRESENCE_TIMEOUT_SECONDS. The database is written at most
    # once per PRESENCE_WRITE_INTERVAL_SECONDS, and the timeout is never allowed to be shorter than that.
    PRESENCE_TIMEOUT_SECONDS = env_int("PRESENCE_TIMEOUT_SECONDS", 75)
    PRESENCE_WRITE_INTERVAL_SECONDS = env_int("PRESENCE_WRITE_INTERVAL_SECONDS", 30)
    # Slowest the open chat / chat list polls when nothing is happening (the fast rate comes back
    # the moment anything changes).
    POLL_INTERVAL_CHAT_MAX_MS = env_int("POLL_INTERVAL_CHAT_MAX_MS", 5000)
    POLL_INTERVAL_LIST_MS = env_int("POLL_INTERVAL_LIST_MS", 5000)

    # ---- rate limiting ----
    RATELIMIT_STORAGE_URI = env_str("RATELIMIT_STORAGE_URI", "memory://")
    # Number of reverse proxies in front of the app (PythonAnywhere = 1). Makes the client IP real,
    # so one person's limit is not shared by everybody. Use 0 for local development.
    TRUSTED_PROXY_COUNT = env_int("TRUSTED_PROXY_COUNT", 1 if APP_ENV == "production" else 0)
    LOGIN_ACCOUNT_LIMIT = env_str("LOGIN_ACCOUNT_LIMIT", "8 per 15 minutes")

    # ---- Web Push (VAPID) ----
    # ALL THREE are required. Create the pair with:  flask generate-vapid-keys   then check with:  flask push-status
    VAPID_PRIVATE_KEY = env_str("VAPID_PRIVATE_KEY")
    VAPID_PUBLIC_KEY = env_str("VAPID_PUBLIC_KEY")
    VAPID_CONTACT = env_str("VAPID_CONTACT")          # mailto:you@gmail.com (a real address) or https://your-site
    PUSH_TTL_SECONDS = env_int("PUSH_TTL_SECONDS", 86400)              # how long a push service keeps it for an offline phone
    PUSH_SEND_TIMEOUT_SECONDS = env_int("PUSH_SEND_TIMEOUT_SECONDS", 6)
    # How long a device-receipt token stays valid. Must be >= PUSH_TTL_SECONDS (a phone that was off
    # gets the push late and still has to be able to confirm it).
    PUSH_ACK_MAX_AGE_SECONDS = env_int("PUSH_ACK_MAX_AGE_SECONDS", 90000)
    PUSH_MAX_DEVICES_PER_USER = env_int("PUSH_MAX_DEVICES_PER_USER", 5)
    # SSRF guard (services/push_endpoint.py): only known push-service hosts are accepted. Add more hosts here
    # (comma separated, no scheme) ONLY if a browser's push service is rejected; never put your own domain.
    PUSH_ENDPOINT_EXTRA_HOSTS = env_list("PUSH_ENDPOINT_EXTRA_HOSTS", "")
    PUSH_ENDPOINT_CHECK_DNS = env_bool("PUSH_ENDPOINT_CHECK_DNS", True)
    PUSH_ANNOUNCEMENT_INLINE_LIMIT = env_int("PUSH_ANNOUNCEMENT_INLINE_LIMIT", 40)

    # ---- Native Android app (Phase 1: registration only, nothing is sent yet) ----
    # NATIVE_DEVICES_ENABLED=0 closes the /api/devices registration API. NATIVE_PUSH_DELIVERY is reported to the app
    # (GET /api/devices/config) so it knows whether to expect native push; it stays 0 until Phase 3 adds FCM sending.
    NATIVE_DEVICES_ENABLED = env_bool("NATIVE_DEVICES_ENABLED", True)
    NATIVE_PUSH_DELIVERY = env_bool("NATIVE_PUSH_DELIVERY", False)
    NATIVE_MAX_DEVICES_PER_USER = env_int("NATIVE_MAX_DEVICES_PER_USER", 5)
    # ---- Native push through Firebase Cloud Messaging HTTP v1 (Phase 3). SERVER secret: never put it in the APK. ----
    FCM_SERVICE_ACCOUNT_B64 = env_str("FCM_SERVICE_ACCOUNT_B64")        # base64 of the service-account JSON (preferred)
    FCM_SERVICE_ACCOUNT_JSON = env_str("FCM_SERVICE_ACCOUNT_JSON")      # or the JSON text itself
    FCM_SERVICE_ACCOUNT_FILE = env_str("FCM_SERVICE_ACCOUNT_FILE")      # or a path to the JSON file (chmod 600)
    FCM_PROJECT_ID = env_str("FCM_PROJECT_ID")                          # optional: defaults to project_id in the JSON
    FCM_MESSAGE_PRIORITY = env_str("FCM_MESSAGE_PRIORITY", "high")      # high | normal (calls are always high)
    FCM_MAX_FAILURES = env_int("FCM_MAX_FAILURES", 10)                  # consecutive temporary failures before a token is dropped

    # ---- Voice / Video Calling (Render signaling server) ----
    CALLING_SERVER_URL = env_str("CALLING_SERVER_URL")  # e.g. https://goppo-calling.onrender.com
    CALLING_HMAC_SECRET = env_str("CALLING_HMAC_SECRET")  # shared with Render; long random string
    CALLING_WAKE_TIMEOUT_MS = env_int("CALLING_WAKE_TIMEOUT_MS", 90000)
    CALLING_HEALTH_POLL_MS = env_int("CALLING_HEALTH_POLL_MS", 2000)
    CALLING_TOKEN_TTL_SECONDS = env_int("CALLING_TOKEN_TTL_SECONDS", 120)   # life of one signed call token
    CALLING_RING_SECONDS = env_int("CALLING_RING_SECONDS", 60)              # unanswered call becomes "missed"
    CALLING_MAX_CALL_SECONDS = env_int("CALLING_MAX_CALL_SECONDS", 4 * 3600)  # a "connected" call nobody ended

    # ---- Math Class SSO ----
    SSO_SHARED_SECRET = env_str("SSO_SHARED_SECRET")
    SSO_ENABLED = env_bool("SSO_ENABLED", False)
    MATH_CLASS_URL = env_str("MATH_CLASS_URL")
    RATELIMIT_HEADERS_ENABLED = True


class DevelopmentConfig(Config):
    DEBUG = True


class ProductionConfig(Config):
    DEBUG = False


class TestingConfig(Config):
    TESTING = True
    SECRET_KEY = "test-secret-not-for-real-use"
    SQLALCHEMY_DATABASE_URI = "sqlite://"  # in-memory
    WTF_CSRF_ENABLED = False
    SESSION_COOKIE_SECURE = False
    RATELIMIT_ENABLED = False
    ADMIN_EMAILS = frozenset({"boss@example.com"})
    PASSWORD_HASH_METHOD = "pbkdf2:sha256:1000"  # fast hashing keeps the tests quick
    PUSH_ENDPOINT_CHECK_DNS = False              # tests have no network; test_push_endpoint.py checks the DNS rules itself


_CONFIGS = {
    "development": DevelopmentConfig,
    "production": ProductionConfig,
    "testing": TestingConfig,
}


def get_config(name: str | None = None):
    return _CONFIGS.get(name or Config.APP_ENV, DevelopmentConfig)
