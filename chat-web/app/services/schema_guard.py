"""Keeps a live database in step with the code, so a missed `flask db upgrade` cannot take the chat list down.

Why this exists (Goppo, Nov 2026): Task 2 added `messages.sync_rev` and the `sync_counter` table (migration
`e8a1c4b7d2f9`). Every query that loads a Message selects `sync_rev`. On a production database that was never upgraded,
`/api/chats`, `/api/summary`, the message history and sending all fail with "no such column: messages.sync_rev" (HTTP 500)
while login and the page shells still work. The website, the PWA and every old APK share that one backend, so all of
them showed the same generic "No internet connection" error.

What it does, and does not do:
  * It only looks for the two objects that migration adds. Nothing else is inspected or changed.
  * If one is missing, it runs the normal Alembic upgrade (the same code as `flask db upgrade`). That migration is
    additive and idempotent (each step is skipped when it already exists) and changes no message, user or attachment.
  * SQLite file databases (PythonAnywhere) are backed up first with SQLite's own backup API. Other databases are NOT
    upgraded automatically: a clear CRITICAL log line tells the owner to run `flask db upgrade`.
  * A lock file keeps several worker processes from upgrading at the same time.
  * It never raises: if anything fails the app still starts and the failure is logged with the exact fix.
  * Switch it off with AUTO_DB_UPGRADE=0 (then only the log line is written).
"""
from __future__ import annotations

import logging
from pathlib import Path

from sqlalchemy import inspect

from ..extensions import db

log = logging.getLogger(__name__)

SYNC_REVISION = "e8a1c4b7d2f9"


def missing_objects() -> list[str]:
    """Names of the objects the code needs but the database lacks. [] = nothing missing (or a fresh, empty database)."""
    insp = inspect(db.engine)
    tables = set(insp.get_table_names())
    if "messages" not in tables:            # brand-new database: create_all / the full migration chain handles it
        return []
    missing = []
    if "sync_rev" not in {c["name"] for c in insp.get_columns("messages")}:
        missing.append("messages.sync_rev")
    if "sync_counter" not in tables:
        missing.append("sync_counter")
    return missing


def _lock_path(app) -> Path:
    return Path(app.instance_path) / ".schema-upgrade.lock"


def ensure_current(app, *, even_in_tests: bool = False) -> str:
    """Returns one of: "ok", "upgraded", "needs_manual_upgrade", "failed", "skipped"."""
    if app.config.get("TESTING") and not even_in_tests:   # the test suite builds its own in-memory schema
        return "skipped"
    with app.app_context():
        try:
            missing = missing_objects()
        except Exception:  # noqa: BLE001 - e.g. database not reachable yet; the real error shows on the first request
            log.exception("schema check could not read the database")
            return "failed"
        if not missing:
            return "ok"

        how = "Run this once, then reload the web app:  flask db upgrade   (see deployment/03-database-backup-and-migration.md)"
        log.critical("DATABASE IS BEHIND THE CODE: missing %s (migration %s). %s", ", ".join(missing), SYNC_REVISION, how)

        from . import db_admin_service

        if not app.config.get("AUTO_DB_UPGRADE", True) or not db_admin_service.supported():
            return "needs_manual_upgrade"

        lock = None
        try:
            import fcntl

            Path(app.instance_path).mkdir(parents=True, exist_ok=True)
            lock = open(_lock_path(app), "w")
            fcntl.flock(lock, fcntl.LOCK_EX)              # other workers wait here, then find nothing left to do
            db.session.remove()
            if not missing_objects():
                return "ok"
            backup = db_admin_service.create_backup(suffix="-pre-upgrade")
            log.warning("Backed up the database to %s before upgrading", backup)
            from flask_migrate import upgrade

            upgrade(directory=str(Path(app.root_path).parent / "migrations"))
            db.session.remove()
            still = missing_objects()
            if still:
                log.critical("Automatic upgrade ran but %s is still missing. %s", ", ".join(still), how)
                return "failed"
            log.warning("Database upgraded to the current schema (%s). No messages, users or attachments were changed.",
                        SYNC_REVISION)
            return "upgraded"
        except ImportError:                                # no fcntl (Windows dev machine): do not guess, ask for the command
            return "needs_manual_upgrade"
        except Exception:  # noqa: BLE001
            log.exception("Automatic database upgrade failed. %s", how)
            return "failed"
        finally:
            if lock is not None:
                try:
                    lock.close()
                except OSError:
                    pass
