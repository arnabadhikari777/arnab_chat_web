/* Android bundled entry point. Offline-first: never hang on the network during cold start. */
(function () {
  "use strict";

  var splash = document.getElementById("s");
  var watchdog;
  var decided = false;

  function showError(message, detail) {
    if (watchdog) { clearTimeout(watchdog); watchdog = null; }
    if (!splash || decided) return;
    decided = true;
    splash.textContent = "Goppo খুলতে সমস্যা হচ্ছে";
    var old = document.getElementById("goppo-startup-error");
    if (old) old.remove();
    var panel = document.createElement("div");
    panel.id = "goppo-startup-error";
    panel.setAttribute("role", "alert");
    panel.style.cssText = "position:fixed;left:20px;right:20px;top:58%;max-width:460px;margin:auto;padding:16px;border-radius:12px;background:#fff;color:#263238;font:14px/1.5 system-ui;box-shadow:0 4px 24px #0003;z-index:9999";
    var p = document.createElement("p");
    p.textContent = message || "অ্যাপ চালু করা যায়নি। আবার চেষ্টা করুন।";
    panel.appendChild(p);
    if (detail) {
      var d = document.createElement("p");
      d.style.cssText = "font-size:12px;color:#546e7a;margin:8px 0 0;word-break:break-all";
      d.textContent = String(detail).slice(0, 240);
      panel.appendChild(d);
    }
    var b = document.createElement("button");
    b.type = "button";
    b.textContent = "আবার চেষ্টা করুন";
    b.style.cssText = "margin-top:12px;padding:10px 16px;border:0;border-radius:8px;background:#0b6e78;color:white;font-weight:600";
    b.addEventListener("click", function () { location.reload(); });
    panel.appendChild(b);
    document.body.appendChild(panel);
  }

  window.addEventListener("error", function (e) {
    if (e && e.target && (e.target.tagName === "SCRIPT" || e.target.tagName === "LINK")) {
      showError("অ্যাপের প্রয়োজনীয় ফাইল লোড হয়নি: " + (e.target.src || e.target.href || "unknown"));
    }
  }, true);
  window.addEventListener("unhandledrejection", function (e) {
    console.error("Goppo startup rejected:", e.reason);
  });

  function go(page) {
    if (decided) return;
    decided = true;
    if (watchdog) { clearTimeout(watchdog); watchdog = null; }
    var lang = window.GOPPO_LANG === "bn" ? ".bn" : "";
    location.replace("/" + page + lang + ".html");
  }

  function plugin() {
    var cap = window.Capacitor;
    return cap && cap.Plugins && cap.Plugins.GoppoLocal;
  }

  function waitForBridge(ms) {
    return new Promise(function (resolve) {
      var started = Date.now();
      (function tick() {
        var p = plugin();
        if (p && typeof p.sessionInfo === "function") return resolve(p);
        if (Date.now() - started >= ms) return resolve(null);
        setTimeout(tick, 40);
      })();
    });
  }

  /** Race a promise against a timeout; never lets network hang the cold start. */
  function withTimeout(promise, ms, fallback) {
    return new Promise(function (resolve) {
      var done = false;
      var t = setTimeout(function () {
        if (!done) { done = true; resolve(fallback); }
      }, ms);
      Promise.resolve(promise).then(
        function (v) { if (!done) { done = true; clearTimeout(t); resolve(v); } },
        function () { if (!done) { done = true; clearTimeout(t); resolve(fallback); } }
      );
    });
  }

  // 12s hard ceiling only for catastrophic failure (scripts never ran, bridge dead forever, etc.)
  watchdog = setTimeout(function () {
    showError(
      "অ্যাপ চালু হতে বেশি সময় লাগছে। WebView বা প্রয়োজনীয় JavaScript ফাইল পরীক্ষা করুন।",
      "startup-watchdog"
    );
  }, 12000);

  (async function start() {
    try {
      // Step 1: Capacitor + GoppoLocal plugin (local origin injection via GoppoBridgeShim)
      var L = await waitForBridge(3500);
      if (!L) {
        console.warn("GoppoLocal bridge unavailable after 3.5s; opening bundled login.");
        return go("login");
      }

      // Step 2: local session only (SQLite / SharedPreferences — must be fast, no network)
      var info = null;
      try {
        info = await withTimeout(L.sessionInfo(), 2000, null);
      } catch (e) {
        console.warn("sessionInfo failed:", e);
      }
      var localUserId = info && Number(info.userId) > 0 ? Number(info.userId) : 0;

      // Offline-first: if we already have a local account, go straight to messages.
      // Network auth check is best-effort and must not block the UI.
      if (localUserId > 0) {
        // Fire-and-forget optional server confirmation; do not await.
        withTimeout(L.http({ method: "GET", path: "/api/auth/me" }), 4000, null).then(function (res) {
          if (res && res.code === 401) {
            // Server says signed out; page will handle via local-first later.
            console.warn("Server session expired while local session present");
          }
        }).catch(function () {});
        return go("messages");
      }

      // Step 3: no local session — try a short network auth check, then login
      var res = null;
      try {
        res = await withTimeout(L.http({ method: "GET", path: "/api/auth/me" }), 4000, null);
      } catch (e) {
        console.warn("auth check failed:", e);
      }

      if (res && res.code === 200) {
        try {
          var payload = JSON.parse(res.body || "{}");
          var user = payload.user;
          if (user && Number(user.id) > 0) {
            await withTimeout(L.sessionBegin({ userId: Number(user.id) }), 2000, null);
            return go("messages");
          }
        } catch (e) {
          console.warn("Could not restore server session:", e);
        }
      }

      return go("login");
    } catch (e) {
      console.error("Goppo startup failed:", e);
      showError("অ্যাপ চালু করার সময় একটি সমস্যা হয়েছে। আবার চেষ্টা করুন।", e && (e.message || String(e)));
    }
  })();
})();
