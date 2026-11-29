# Android startup fix notes

This patch addresses the bundled APK startup path and makes failures visible instead of leaving the app on the static Goppo splash.

## Changes

- The bundled startup script now waits for the actual `GoppoLocal.sessionInfo` plugin method, handles rejected startup calls, and logs diagnostic details.
- A 10-second watchdog displays a Bengali retry message if startup never reaches a destination page.
- Missing boot/startup JavaScript files now update the splash text with a specific asset-loading hint.
- MainActivity now installs the custom WebView clients before restarting the first page load, avoiding a race where a fast WebView could finish the initial page on Capacitor's default client.
- APK verification now checks that the offline HTML, JS, CSS, language bundles, backend configuration, and native bridge are actually packaged in the APK.
- The source frontend bundle builder now emits the improved startup page and includes the updated startup JavaScript in future builds.

## Scope / known limitations

The APK bundles the Login, Messages, Chat, Settings, Offline pages and their static assets. Registration, password-reset, public profile and other server-rendered pages are still hosted pages and require an internet connection; this patch does not convert those server workflows into offline pages.

Offline access requires a successful prior login and locally cached data. A first-time login still requires a network connection.

## Validation

- `node --check` passed for the modified startup scripts.
- `bash -n .github/scripts/verify_apk.sh` passed.
- `python -m py_compile chat-web/tools/build_android_web.py` passed.
- Full frontend generation and Android Gradle/APK build could not be run in this environment because Python Flask dependencies / npm dependencies were not available here. GitHub Actions remains the required end-to-end build validation.
