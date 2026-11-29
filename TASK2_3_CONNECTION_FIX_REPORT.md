# Goppo Chat - Task 2.3: Messages not loading (website, PWA, old APK)

## Cause (reproduced locally; confirm in the PythonAnywhere error log)
Migration `e8a1c4b7d2f9` (Task 2) adds `messages.sync_rev` and table `sync_counter`. Every query that loads a Message selects
`sync_rev`. On a database that was not upgraded, `/api/chats`, `/api/summary`, `/api/sync/head`, message history and sending
answer HTTP 500 (`no such column: messages.sync_rev`) while login and page shells still work. The old frontend showed every
non-401 failure as the fixed text "No internet connection" and left the loading skeletons on screen.

## Fix
- `chat-web/app/services/schema_guard.py` (new, called at the end of `create_app`): detects the missing column/table; on a SQLite
  file it makes a backup (`instance/backups/goppo-*-pre-upgrade.db`), runs the normal additive/idempotent Alembic upgrade under a
  file lock, never raises. Other databases: CRITICAL log line asking for `flask db upgrade`. `AUTO_DB_UPGRADE=0` disables it.
- `app.js`: `api()` gets an optional `timeout`; new `describeError(res)` (only status 0 / timeout = network problem).
- `chatlist.js`, `chat.js`: show the real reason (server error, maintenance text, 401 + Log in link, 403, 429), Try again button,
  skeletons removed on first-load failure, 20 s request timeout. API responses/contracts are unchanged.
- Android bundle regenerated (`python3 chat-web/tools/build_android_web.py`, `npx cap sync android`, `npm run prepare:bridge`).

## Deploy
Upload, reload the web app (the guard upgrades the database), or run `flask db upgrade` first. Check `flask db current` = `e8a1c4b7d2f9`.

## Tests actually run
Flask 828 passed (7 new: `tests/test_schema_guard.py`); JavaScript 82 passed (10 new: `tests/js/messages_list.test.js`, fails 9/10
on the old code); Android static checks 23/23 + 14/14.
NOT run: Gradle Kotlin unit tests, Debug APK (no Gradle/Android SDK/Maven access here), browser and integration tests.

## Android build (still open)
The CI log excerpt only shows the last lines ("BUILD FAILED in 55s"); the compiler error itself is not known, so the suggested
`play-services-base:18.7.2` was NOT added. Send the first `e:` / `FAILED` / `What went wrong` lines of the Kotlin unit tests step.
