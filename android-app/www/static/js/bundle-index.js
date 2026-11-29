/* Android bundled entry point. Offline-first, hang-proof, with step diagnostics. */
(function () {
  "use strict";

  var splash = document.getElementById("s");
  var watchdog = null;
  var decided = false;
  var diag = {
    t0: Date.now(),
    steps: [],
    cap: false,
    plugins: false,
    goppoLocal: false,
    goppoNative: false,
    sessionInfoType: null,
    lastError: null
  };

  function step(name, detail) {
    var entry = { t: Date.now() - diag.t0, name: name };
    if (detail !== undefined) entry.detail = detail;
    diag.steps.push(entry);
    try { console.log("[GoppoStartup]", entry.t + "ms", name, detail !== undefined ? detail : ""); } catch (e) {}
  }

  function snapshotBridge() {
    try {
      var cap = window.Capacitor;
      diag.cap = !!cap;
      diag.plugins = !!(cap && cap.Plugins);
      diag.goppoLocal = !!(cap && cap.Plugins && cap.Plugins.GoppoLocal);
      diag.goppoNative = !!(cap && cap.Plugins && cap.Plugins.GoppoNative);
      var L = cap && cap.Plugins && cap.Plugins.GoppoLocal;
      diag.sessionInfoType = L ? typeof L.sessionInfo : "missing";
      diag.platform = cap && typeof cap.getPlatform === "function" ? cap.getPlatform() : null;
      diag.isNative = cap && typeof cap.isNativePlatform === "function" ? cap.isNativePlatform() : null;
      diag.headers = cap && cap.PluginHeaders ? cap.PluginHeaders.map(function (h) { return h && h.name; }) : [];
    } catch (e) {
      diag.lastError = "snapshot: " + (e && e.message ? e.message : String(e));
    }
  }

  function showError(message, code) {
    if (watchdog) { clearTimeout(watchdog); watchdog = null; }
    if (!splash || decided) return;
    decided = true;
    snapshotBridge();
    step("error", code || message);
    splash.textContent = "Goppo খুলতে সমস্যা হচ্ছে";
    var old = document.getElementById("goppo-startup-error");
    if (old) old.remove();
    var panel = document.createElement("div");
    panel.id = "goppo-startup-error";
    panel.setAttribute("role", "alert");
    panel.style.cssText = "position:fixed;left:16px;right:16px;top:52%;max-width:480px;margin:auto;padding:16px;border-radius:12px;background:#fff;color:#263238;font:14px/1.45 system-ui;box-shadow:0 4px 24px #0003;z-index:9999";
    var p = document.createElement("p");
    p.textContent = message || "অ্যাপ চালু করা যায়নি। আবার চেষ্টা করুন।";
    panel.appendChild(p);
    var d = document.createElement("pre");
    d.style.cssText = "font:11px/1.35 ui-monospace,monospace;color:#546e7a;margin:10px 0 0;white-space:pre-wrap;word-break:break-word;max-height:140px;overflow:auto;background:#f5f7f8;padding:8px;border-radius:8px";
    d.textContent = [
      "code=" + (code || "unknown"),
      "t=" + (Date.now() - diag.t0) + "ms",
      "cap=" + diag.cap + " plugins=" + diag.plugins,
      "GoppoLocal=" + diag.goppoLocal + " sessionInfo=" + diag.sessionInfoType,
      "GoppoNative=" + diag.goppoNative,
      "platform=" + diag.platform + " native=" + diag.isNative,
      "headers=" + JSON.stringify(diag.headers || []),
      "steps=" + diag.steps.map(function (s) { return s.t + ":" + s.name; }).join(","),
      diag.lastError ? "err=" + diag.lastError : ""
    ].filter(Boolean).join("\n");
    panel.appendChild(d);
    var b = document.createElement("button");
    b.type = "button";
    b.textContent = "আবার চেষ্টা করুন";
    b.style.cssText = "margin-top:12px;padding:10px 16px;border:0;border-radius:8px;background:#0b6e78;color:#fff;font-weight:600";
    b.addEventListener("click", function () { location.reload(); });
    panel.appendChild(b);
    document.body.appendChild(panel);
    try { console.error("[GoppoStartup] FAIL", code, diag); } catch (e) {}
  }

  window.addEventListener("error", function (e) {
    if (e && e.target && (e.target.tagName === "SCRIPT" || e.target.tagName === "LINK")) {
      showError("অ্যাপের প্রয়োজনীয় ফাইল লোড হয়নি: " + (e.target.src || e.target.href || "unknown"), "asset-load");
    } else if (e && e.message) {
      diag.lastError = e.message;
      step("window-error", e.message);
    }
  }, true);
  window.addEventListener("unhandledrejection", function (e) {
    var reason = e && e.reason;
    var msg = reason && (reason.message || String(reason));
    diag.lastError = msg || "rejection";
    step("unhandledrejection", msg);
    try { console.error("Goppo startup rejected:", reason); } catch (x) {}
  });

  function go(page) {
    if (decided) return;
    decided = true;
    if (watchdog) { clearTimeout(watchdog); watchdog = null; }
    step("navigate", page);
    var lang = window.GOPPO_LANG === "bn" ? ".bn" : "";
    try {
      location.replace("/" + page + lang + ".html");
    } catch (e) {
      decided = false;
      showError("পেজ খোলা যায়নি: " + page, "navigate-failed");
    }
  }

  function safePlugin() {
    try {
      var cap = window.Capacitor;
      if (!cap || !cap.Plugins) return null;
      var p = cap.Plugins.GoppoLocal;
      if (!p) return null;
      if (typeof p.sessionInfo !== "function") return null;
      return p;
    } catch (e) {
      diag.lastError = "plugin: " + (e && e.message ? e.message : String(e));
      return null;
    }
  }

  /** Never-hanging wait: try/catch in every tick + hard deadline. */
  function waitForBridge(ms) {
    return new Promise(function (resolve) {
      var started = Date.now();
      var finished = false;
      function done(v) {
        if (finished) return;
        finished = true;
        resolve(v);
      }
      // Absolute hard stop — even if setTimeout chain breaks
      setTimeout(function () { done(null); }, ms + 200);
      (function tick() {
        try {
          var p = safePlugin();
          if (p) return done(p);
          if (Date.now() - started >= ms) return done(null);
          setTimeout(tick, 40);
        } catch (e) {
          diag.lastError = "tick: " + (e && e.message ? e.message : String(e));
          // Keep polling; do not kill the promise
          if (Date.now() - started >= ms) return done(null);
          setTimeout(tick, 80);
        }
      })();
    });
  }

  function withTimeout(promise, ms, fallback) {
    return new Promise(function (resolve) {
      var done = false;
      var t = setTimeout(function () {
        if (!done) { done = true; resolve(fallback); }
      }, ms);
      Promise.resolve(promise).then(
        function (v) { if (!done) { done = true; clearTimeout(t); resolve(v); } },
        function (e) {
          if (!done) {
            done = true;
            clearTimeout(t);
            diag.lastError = "timeout-path: " + (e && e.message ? e.message : String(e));
            resolve(fallback);
          }
        }
      );
    });
  }

  // Catastrophic only — start() must finish well before this
  watchdog = setTimeout(function () {
    snapshotBridge();
    showError(
      "অ্যাপ চালু হতে বেশি সময় লাগছে। WebView বা প্রয়োজনীয় JavaScript ফাইল পরীক্ষা করুন।",
      "startup-watchdog"
    );
  }, 12000);

  step("boot");
  snapshotBridge();
  step("bridge-snapshot", { cap: diag.cap, local: diag.goppoLocal, sessionInfo: diag.sessionInfoType });

  (async function start() {
    try {
      // Overall hard deadline for the whole startup decision (before watchdog)
      var overall = withTimeout((async function () {
        step("wait-bridge-begin");
        var L = await waitForBridge(3000);
        snapshotBridge();
        step("wait-bridge-end", L ? "ready" : "missing");

        if (!L) {
          step("fallback-login", "no-bridge");
          return go("login");
        }

        // Local session only — must not touch network
        step("sessionInfo-begin");
        var info = await withTimeout(
          Promise.resolve().then(function () { return L.sessionInfo(); }),
          2000,
          null
        );
        step("sessionInfo-end", info && info.userId != null ? String(info.userId) : "null");
        var localUserId = info && Number(info.userId) > 0 ? Number(info.userId) : 0;

        if (localUserId > 0) {
          // Optional background auth; never block UI
          try {
            withTimeout(
              Promise.resolve().then(function () { return L.http({ method: "GET", path: "/api/auth/me" }); }),
              4000,
              null
            ).catch(function () {});
          } catch (e) {}
          return go("messages");
        }

        // No local session: short network probe, then login
        step("auth-me-begin");
        var res = await withTimeout(
          Promise.resolve().then(function () { return L.http({ method: "GET", path: "/api/auth/me" }); }),
          3500,
          null
        );
        step("auth-me-end", res ? ("code=" + res.code) : "timeout-or-fail");

        if (res && res.code === 200) {
          try {
            var payload = JSON.parse(res.body || "{}");
            var user = payload.user;
            if (user && Number(user.id) > 0) {
              await withTimeout(
                Promise.resolve().then(function () { return L.sessionBegin({ userId: Number(user.id) }); }),
                2000,
                null
              );
              return go("messages");
            }
          } catch (e) {
            step("session-restore-fail", e && e.message);
          }
        }
        return go("login");
      })(), 10000, "overall-timeout");

      if (overall === "overall-timeout") {
        step("overall-timeout");
        snapshotBridge();
        // Last resort: open login rather than sit on error if we can still navigate
        if (!decided) go("login");
      }
    } catch (e) {
      diag.lastError = e && (e.message || String(e));
      step("start-exception", diag.lastError);
      if (!decided) {
        try { go("login"); } catch (x) {
          showError("অ্যাপ চালু করার সময় একটি সমস্যা হয়েছে। আবার চেষ্টা করুন।", "start-exception");
        }
      }
    }
  })();
})();
