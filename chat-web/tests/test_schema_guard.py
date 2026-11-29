"""A database that missed migration e8a1c4b7d2f9 (messages.sync_rev, sync_counter) must not break the Messages page.

Production symptom this guards: login and page shells work, but /api/chats answered HTTP 500 ("no such column:
messages.sync_rev"), which the old website/PWA/APK scripts showed as "No internet connection".
"""
import sqlite3

import pytest
from flask_migrate import upgrade

from app import create_app
from app.config import TestingConfig
from app.extensions import db
from app.models import User
from app.services import schema_guard

PREVIOUS_HEAD = "d4f6a8c0e2b3"       # the migration head before Task 2


@pytest.fixture()
def old_app(tmp_path, monkeypatch):
    """A real SQLite FILE migrated only up to the pre-Task-2 head, with 2 users, 1 chat and 3 messages."""
    path = tmp_path / "instance-db" / "old.db"
    path.parent.mkdir()
    monkeypatch.setattr(TestingConfig, "SQLALCHEMY_DATABASE_URI", f"sqlite:///{path}")
    monkeypatch.setattr(TestingConfig, "WTF_CSRF_ENABLED", False)
    app = create_app("testing")
    with app.app_context():
        upgrade(directory=str(__import__("pathlib").Path(app.root_path).parent / "migrations"), revision=PREVIOUS_HEAD)
        for name in ("aaa", "bbb"):
            u = User(full_name=name.upper(), email=f"{name}@x.com", username=name, is_email_verified=True)
            u.set_password("secret123")
            db.session.add(u)
        db.session.commit()
        db.session.execute(db.text(
            "INSERT INTO conversations (user_low_id,user_high_id,created_at,last_message_at) "
            "VALUES (1,2,datetime('now'),datetime('now'))"))
        for n, body in enumerate(("hello", "how are you", "fine")):
            db.session.execute(db.text(
                "INSERT INTO messages (conversation_id,sender_id,type,body,client_uuid,status,deleted_for_all,created_at) "
                "VALUES (1,2,'text',:b,:u,'sent',0,datetime('now'))"), {"b": body, "u": f"uuid-old-{n}"})
        db.session.commit()
    yield app, path
    with app.app_context():
        db.session.remove()
        db.engine.dispose()


def _login(client):
    r = client.post("/api/auth/login", json={"identifier": "aaa", "password": "secret123"})
    assert r.status_code == 200, r.get_data(as_text=True)


def test_missing_objects_are_detected(old_app):
    app, _ = old_app
    with app.app_context():
        assert schema_guard.missing_objects() == ["messages.sync_rev", "sync_counter"]


def test_without_the_guard_the_message_list_is_a_500(old_app):
    """Documents the real failure (and that it is a server-side schema problem, not a network problem)."""
    app, _ = old_app
    app.config["PROPAGATE_EXCEPTIONS"] = False
    c = app.test_client()
    _login(c)
    res = c.get("/api/chats", headers={"Accept": "application/json"})
    assert res.status_code == 500
    assert res.get_json()["ok"] is False


def test_guard_backs_up_upgrades_and_keeps_every_message(old_app):
    app, path = old_app
    assert schema_guard.ensure_current(app, even_in_tests=True) == "upgraded"

    backups = list((path.parent / "backups").glob("goppo-*-pre-upgrade.db"))
    assert len(backups) == 1
    old = sqlite3.connect(backups[0])
    assert "sync_rev" not in [r[1] for r in old.execute("PRAGMA table_info(messages)")]   # backup = the OLD schema
    assert old.execute("SELECT COUNT(*) FROM messages").fetchone()[0] == 3
    old.close()

    live = sqlite3.connect(path)
    rows = live.execute("SELECT id, body, sync_rev FROM messages ORDER BY id").fetchall()
    assert [(r[1]) for r in rows] == ["hello", "how are you", "fine"]
    assert all(r[0] == r[2] for r in rows)                                   # back-filled sync_rev = id
    assert live.execute("SELECT value FROM sync_counter WHERE id = 1").fetchone()[0] == 3
    live.close()


def test_message_list_and_old_client_contract_work_after_the_guard(old_app):
    app, _ = old_app
    schema_guard.ensure_current(app, even_in_tests=True)
    c = app.test_client()
    _login(c)
    res = c.get("/api/chats", headers={"Accept": "application/json"})
    assert res.status_code == 200
    data = res.get_json()
    assert set(data) >= {"chats", "total_unread"}                            # shape old PWA/APK scripts read
    chat = data["chats"][0]
    assert {"id", "unread", "last", "user"} <= set(chat)
    assert chat["unread"] == 3 and chat["last"]["body"] == "fine"
    assert c.get("/api/summary").get_json()["messages"] == 3
    assert c.get("/api/conversations/1/messages").status_code == 200


def test_guard_is_idempotent(old_app):
    app, path = old_app
    assert schema_guard.ensure_current(app, even_in_tests=True) == "upgraded"
    assert schema_guard.ensure_current(app, even_in_tests=True) == "ok"
    assert len(list((path.parent / "backups").glob("*-pre-upgrade.db"))) == 1


def test_switch_off_changes_nothing(old_app):
    app, path = old_app
    app.config["AUTO_DB_UPGRADE"] = False
    assert schema_guard.ensure_current(app, even_in_tests=True) == "needs_manual_upgrade"
    with app.app_context():
        assert schema_guard.missing_objects() == ["messages.sync_rev", "sync_counter"]
    assert not (path.parent / "backups").exists()


def test_current_database_is_left_alone(app):
    """The normal in-memory test schema is already current: nothing to do, and TESTING skips the guard by default."""
    assert schema_guard.ensure_current(app) == "skipped"
    assert schema_guard.ensure_current(app, even_in_tests=True) == "ok"
