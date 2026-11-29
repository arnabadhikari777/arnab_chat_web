# Android startup root-cause fix (2026-11-29)

## Symptom
After install the APK showed:

> অ্যাপ চালু হতে বেশি সময় লাগছে। WebView বা প্রয়োজনীয় JavaScript ফাইল পরীক্ষা করুন।

with a Retry button. Build and unit tests were green.

## Root cause
`android-app/www/static/js/bundle-index.js` (and the copy under `chat-web/app/static/js/`) started a 10 s watchdog, then:

1. waited up to 5 s for `Capacitor.Plugins.GoppoLocal`
2. called `sessionInfo()` (local, fast)
3. **awaited** `GoppoLocal.http({ method: "GET", path: "/api/auth/me" })`

`ApiClient` used `connectTimeout = 10_000` and `readTimeout = 25_000`. On offline, slow DNS, or a slow backend the native call stayed pending past the 10 s watchdog. The watchdog then painted the error screen even though the call would eventually return `code: 0` and the script would have routed to login/messages.

This is the opposite of offline-first behaviour: a cold start with no local session (or with a local session but no network) should never block on the network.

## Fix
1. **`bundle-index.js`** (both locations)
   - Prefer the local session: if `sessionInfo().userId > 0`, go to `messages` immediately.
   - Race every network call with a short timeout (`withTimeout(..., 4000, null)`).
   - Fire-and-forget an optional auth check when a local session already exists.
   - Clear the watchdog as soon as a destination page is chosen.
   - Raise the catastrophic watchdog only to 12 s and attach a short diagnostic detail.
   - Keep the same visible error UI and Retry button for real failures (missing assets, total bridge death).

2. **`ApiClient.kt`**
   - Reduce default JSON request timeouts to 6 s connect / 12 s read (still enough for normal API use; media uploads keep their longer timeouts).

3. **`build_native.sh` (repo root)**
   - Was empty; now a thin wrapper that calls `scripts/build_native.sh` so callers at the root do not fail silently.

## What was deliberately not changed
- No architecture rewrite, no removal of the native bridge, no lengthening of the watchdog as the primary “fix”.
- Authentication security, CSRF, cookie handling and the offline outbox remain intact.
- First-time login still requires the network (by design).

## Expected behaviour after the fix
| Condition                         | Result                                      |
|-----------------------------------|---------------------------------------------|
| Offline, no local session         | Login page within ~4 s                      |
| Offline, local session present    | Messages page immediately                   |
| Online, valid server session      | Messages (or login if server says 401)      |
| Missing JS / dead bridge          | Error panel with Retry (watchdog / onerror) |

## Validation performed here
- `node --check` on both copies of `bundle-index.js`
- Manual review of MainActivity, GoppoBridgeShim, GoppoLocalPlugin, ApiClient, UrlPolicy, index.html
- Previous CI diagnostics (76 Kotlin tests, 0 failures; Debug APK assemble successful)

Emulator / physical-device runtime logcat was not available in this environment; the next GitHub Actions build + install on a phone is the definitive confirmation.
