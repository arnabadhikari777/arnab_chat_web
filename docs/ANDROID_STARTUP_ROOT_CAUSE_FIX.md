# Android startup root-cause fix (2026-11-29, revision 2)

## Symptom
Error panel after ~10–12s:

> Goppo খুলতে সমস্যা হচ্ছে  
> … WebView বা প্রয়োজনীয় JavaScript ফাইল…  
> code=startup-watchdog

## Root causes (verified)

### A. Network hang past the watchdog (primary on devices with slow/offline network)
`bundle-index.js` **awaited** `GoppoLocal.http({ path: "/api/auth/me" })` with no client-side timeout.
`ApiClient` used 10s connect + 25s read → the JS 10s watchdog fired first.

### B. `waitForBridge` could hang forever
The `tick()` polling loop had **no try/catch**. Any exception inside the async callback left the outer Promise pending forever → `await waitForBridge(...)` never returned → watchdog.

### C. Broken `goppo-bridge.js` construction
`@capacitor/core`’s `capacitor.js` IIFE only assigns to a local `capacitorExports` object and **never** touches `window.Capacitor`. The trailing register IIFE required `cap.registerPlugin`, which was therefore never installed.  
Startup still has Capacitor’s **legacy** plugin proxies from `JSExport.getPluginJS()` (those are enough for `sessionInfo`), but the official registerPlugin path was dead.

### D. verify-bridge never tested GoppoLocal
Only GoppoNative was exercised. Startup’s actual dependency (`GoppoLocal.sessionInfo` / `http`) was untested.

### E. DocumentStartScript failure had no fallback
If `DOCUMENT_START_SCRIPT` was missing or origin registration failed, no secondary inject ran before page scripts.

## Fixes

| File | Change |
|------|--------|
| `android-app/www/static/js/bundle-index.js` | Hang-proof startup: try/catch in every tick, hard deadline on waitForBridge, `withTimeout` on every native call, overall 10s ceiling that forces `go("login")`, step diagnostics on the error panel |
| `chat-web/app/static/js/bundle-index.js` | Same (CI source of truth) |
| `android-app/scripts/build-bridge.mjs` | Merge `registerPlugin` from `capacitorExports` onto live `window.Capacitor`; register both GoppoNative and GoppoLocal |
| `android-app/.../GoppoBridgeShim.kt` | Track support/error; `injectNow()` fallback via `evaluateJavascript` |
| `android-app/.../GoppoWebViewClient.kt` | Call `injectNow` on page start/finish; log bridge probe to logcat |
| `android-app/.../MainActivity.kt` | Always restart first load after clients+shim; log install status |
| `android-app/.../ApiClient.kt` | Default JSON timeouts 6s/12s |
| `android-app/scripts/verify-bridge.mjs` | Tests GoppoLocal.sessionInfo / http registration and resolution |
| `build_native.sh` | Thin wrapper (was empty) |

## Runtime behaviour after fix

| Condition | Result |
|-----------|--------|
| No Capacitor / no GoppoLocal | Login within ~3s (no watchdog) |
| Bridge OK, no local session, offline/slow API | Login within ~3.5s after auth timeout |
| Bridge OK, local session present | Messages immediately |
| Catastrophic JS failure | Error panel with **step diagnostics** (cap/plugins/GoppoLocal/headers/steps) |

## Validation performed in this environment

- `node --check` on bundle-index.js
- `node scripts/verify-bridge.mjs` → **18/18 passed** (including GoppoLocal startup surface)
- Simulated no-bridge cold start → navigated to `/login.html` at 3013ms, no error panel
- Simulated hanging `http()` → navigated to `/login.html` at 3502ms, no error panel
- Emulator / physical device logcat: **not available here** — must be confirmed on the next CI APK install

## How to read the new error panel
If the watchdog still appears, the panel shows:

```
code=startup-watchdog
t=...ms
cap=true/false plugins=true/false
GoppoLocal=true/false sessionInfo=function|missing
headers=[...]
steps=0:boot,1:wait-bridge-begin,...
```

That identifies the exact step that never completed. Logcat lines tagged `Goppo:` / `[GoppoStartup]` give the native side of the same timeline.
